import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {fieldEventInputSchema,fieldEventSchema} from '@ofe/contracts/domain';
import {WorkspaceRepository} from './repository.js';
import {requireWrite} from './database.js';
import {OperationError} from './errors.js';
import {isCompletedEngagement} from '@ofe/contracts';

export class EventService{
  constructor(readonly repository:WorkspaceRepository){}
  async list(){
    return this.repository.transaction(async(client)=>(await client.query('SELECT * FROM field_events WHERE workspace_id=$1 ORDER BY body->>\'start\' DESC,id',[this.repository.principal.workspaceId])).rows.map((row)=>fieldEventSchema.parse({...row.body,id:row.id,version:row.version,updatedAt:new Date(row.updated_at).toISOString()})));
  }
  async save(input:unknown){
    requireWrite(this.repository.principal);const data=fieldEventInputSchema.parse(input);
    await this.repository.transaction(async(client)=>{
      const id=data.id??randomUUID();const current=await client.query('SELECT version FROM field_events WHERE workspace_id=$1 AND id=$2 FOR UPDATE',[this.repository.principal.workspaceId,id]);
      if((current.rowCount&&current.rows[0]?.version!==data.expectedVersion)||(!current.rowCount&&data.expectedVersion))throw new OperationError('OFE_EVENT_STALE','The event changed. Reload before saving.',409);
      for(const account of data.accountIds)if(!(await client.query('SELECT 1 FROM accounts WHERE workspace_id=$1 AND id=$2',[this.repository.principal.workspaceId,account])).rowCount)throw new OperationError('OFE_EVENT_SCOPE','An event customer is unavailable in this workspace.',409);
      await client.query('INSERT INTO field_events(workspace_id,id,body,created_by) VALUES($1,$2,$3,$4) ON CONFLICT(workspace_id,id) DO UPDATE SET body=excluded.body,version=field_events.version+1,updated_at=now()',[this.repository.principal.workspaceId,id,{title:data.title,kind:data.kind,start:data.start,end:data.end,location:data.location,accountIds:data.accountIds,attendees:data.attendees,notes:data.notes,outcomes:data.outcomes},this.repository.principal.user.id]);
    },true);return this.list();
  }
  async remove(id:string,version:number){
    requireWrite(this.repository.principal);await this.repository.transaction(async(client)=>{
      const result=await client.query('DELETE FROM field_events WHERE workspace_id=$1 AND id=$2 AND version=$3',[this.repository.principal.workspaceId,id,version]);
      if(!result.rowCount)throw new OperationError('OFE_EVENT_STALE','The event changed or was removed.',409);
    },true);return this.list();
  }
  async analytics(input:unknown){
    const data=z.object({start:z.iso.date().optional(),end:z.iso.date().optional(),accountId:z.uuid().optional()}).parse(input);
    if(data.start&&data.end&&data.start>data.end)throw new OperationError('OFE_ANALYTICS_RANGE','The reporting end must not precede its start.');
    const workspace=await this.repository.snapshot();const events=await this.list();
    if(data.accountId&&!workspace.accounts.some((row)=>row.id===data.accountId))throw new OperationError('OFE_NOT_FOUND','Reporting customer not found.',404);
    const dateMatches=(date:string)=>(!data.start||date>=data.start)&&(!data.end||date<=data.end);
    const selected=workspace.accounts.filter((row)=>!data.accountId||row.id===data.accountId);const ids=new Set(selected.map((row)=>row.id));
    const calls=workspace.engagements.filter((row)=>isCompletedEngagement(row)&&ids.has(row.accountId)&&dateMatches(row.date));
    const pipeline=workspace.opportunities.filter((row)=>ids.has(row.accountId)&&dateMatches(row.closeDate??row.createdAt.slice(0,10)));
    const money=new Map<string,{currency:string;open:number;won:number;lost:number}>();
    for(const row of pipeline){
      const total=money.get(row.currency)??{currency:row.currency,open:0,won:0,lost:0};
      if(row.stage==='won')total.won+=row.amount;else if(row.stage==='lost')total.lost+=row.amount;else total.open+=row.amount;money.set(row.currency,total);
    }
    const counts=await this.repository.transaction(async(client)=>{
      const followups=await client.query("SELECT body->>'status' AS status,count(*)::integer AS count FROM customer_followups WHERE workspace_id=$1 AND account_id=ANY($2::uuid[]) AND ($3::date IS NULL OR (created_at AT TIME ZONE 'UTC')::date>=$3::date) AND ($4::date IS NULL OR (created_at AT TIME ZONE 'UTC')::date<=$4::date) GROUP BY body->>'status'",[this.repository.principal.workspaceId,[...ids],data.start??null,data.end??null]);
      const feedback=await client.query("SELECT body->>'type' AS type,count(*)::integer AS count FROM customer_feedback WHERE workspace_id=$1 AND account_id=ANY($2::uuid[]) AND ($3::date IS NULL OR (created_at AT TIME ZONE 'UTC')::date>=$3::date) AND ($4::date IS NULL OR (created_at AT TIME ZONE 'UTC')::date<=$4::date) GROUP BY body->>'type'",[this.repository.principal.workspaceId,[...ids],data.start??null,data.end??null]);
      return{followups:followups.rows.map((row)=>({status:z.string().parse(row.status),count:z.number().parse(row.count)})),feedback:feedback.rows.map((row)=>({type:z.string().parse(row.type),count:z.number().parse(row.count)}))};
    });
    const monthly=new Map<string,number>();for(const call of calls)monthly.set(call.date.slice(0,7),(monthly.get(call.date.slice(0,7))??0)+1);
    return{accounts:selected.length,atRisk:selected.filter((row)=>row.status==='at-risk'||row.redFlags?.length).length,calls:calls.length,callMinutes:calls.reduce((sum,row)=>sum+(row.durationMinutes??0),0),events:events.filter((row)=>dateMatches(row.start)&&(!data.accountId||row.accountIds.includes(data.accountId))).length,pipeline:[...money.values()],monthlyCalls:[...monthly].toSorted(([a],[b])=>a.localeCompare(b)).map(([month,count])=>({month,count})),...counts,coverage:'Recorded workspace data only. Call counts use call date; pipeline uses close date (creation date if unset); follow-ups/feedback use UTC creation date. Currencies are never combined.'};
  }
}
