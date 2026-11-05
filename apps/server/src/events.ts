import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {fieldEventInputSchema,fieldEventSchema,callTopicKey,topicFilterSchema,topicDataSchema} from '@ofe/contracts/domain';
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
      const id=data.id??randomUUID();const current=await client.query('SELECT version,body FROM field_events WHERE workspace_id=$1 AND id=$2 FOR UPDATE',[this.repository.principal.workspaceId,id]);
      if((current.rowCount&&current.rows[0]?.version!==data.expectedVersion)||(!current.rowCount&&data.expectedVersion))throw new OperationError('OFE_EVENT_STALE','The event changed. Reload before saving.',409);
      for(const account of data.accountIds)if(!(await client.query('SELECT 1 FROM accounts WHERE workspace_id=$1 AND id=$2',[this.repository.principal.workspaceId,account])).rowCount)throw new OperationError('OFE_EVENT_SCOPE','An event customer is unavailable in this workspace.',409);
      await client.query('INSERT INTO field_events(workspace_id,id,body,created_by) VALUES($1,$2,$3,$4) ON CONFLICT(workspace_id,id) DO UPDATE SET body=excluded.body,version=field_events.version+1,updated_at=now()',[this.repository.principal.workspaceId,id,{title:data.title,kind:data.kind,start:data.start,end:data.end,location:data.location,accountIds:data.accountIds,attendees:data.attendees,notes:data.notes,outcomes:data.outcomes,impact:data.impact??current.rows[0]?.body.impact??'unspecified',sentiment:data.sentiment??current.rows[0]?.body.sentiment??'unrecorded'},this.repository.principal.user.id]);
    },true);return this.list();
  }
  async remove(id:string,version:number){
    requireWrite(this.repository.principal);await this.repository.transaction(async(client)=>{
      const result=await client.query('DELETE FROM field_events WHERE workspace_id=$1 AND id=$2 AND version=$3',[this.repository.principal.workspaceId,id,version]);
      if(!result.rowCount)throw new OperationError('OFE_EVENT_STALE','The event changed or was removed.',409);
    },true);return this.list();
  }
  async analytics(input:unknown){
    const data=z.object({start:z.iso.date().optional(),end:z.iso.date().optional(),accountId:z.uuid().optional(),topic:z.string().max(200).optional(),topicKey:topicFilterSchema.optional(),territoryId:z.union([z.uuid(),z.literal('unassigned')]).optional(),competitorId:z.uuid().optional(),source:z.enum(['transcript','inbox','chat']).optional()}).parse(input);
    if(data.start&&data.end&&data.start>data.end)throw new OperationError('OFE_ANALYTICS_RANGE','The reporting end must not precede its start.');
    const workspace=await this.repository.snapshot();const events=await this.list();
    if(data.accountId&&!workspace.accounts.some((row)=>row.id===data.accountId))throw new OperationError('OFE_NOT_FOUND','Reporting customer not found.',404);
    const dateMatches=(date:string)=>(!data.start||date>=data.start)&&(!data.end||date<=data.end);
    const catalog=(await this.repository.state()).catalog;
    if(data.topicKey?.startsWith('configured:')&&!catalog.some(row=>row.kind==='topic'&&row.id===data.topicKey?.slice(11)))throw new OperationError('OFE_ANALYTICS_SCOPE','This topic is unavailable in this workspace.',404);
    const topicMatches=(call:{topic?:string;topicId?:string|null})=>data.topicKey?callTopicKey(call)===data.topicKey:!data.topic||(call.topic||'Unclassified')===data.topic;
    for(const[id,kind]of[[data.territoryId,'territory'],[data.competitorId,'competitor']]as const)if(id&&id!=='unassigned'&&!catalog.some(row=>row.id===id&&row.kind===kind))throw new OperationError('OFE_ANALYTICS_SCOPE','A chart filter references an unavailable catalog record.',404);
    let selected=workspace.accounts.filter(row=>(!data.accountId||row.id===data.accountId)&&(!data.territoryId||(data.territoryId==='unassigned'?!row.territoryId:row.territoryId===data.territoryId))&&(!data.competitorId||row.competitorIds?.includes(data.competitorId))&&(!data.topic&&!data.topicKey||!data.topicKey&&data.topic&&row.topics?.includes(data.topic)||workspace.engagements.some(call=>call.accountId===row.id&&topicMatches(call))));
    if(data.source){
      const accounts=await this.repository.transaction(async client=>(await client.query("SELECT DISTINCT account_id FROM customer_followups WHERE workspace_id=$1 AND (CASE WHEN transcript_id IS NOT NULL THEN 'transcript' WHEN body->>'channel'='email' THEN 'inbox' ELSE 'chat' END)=$2 AND ($3::date IS NULL OR (created_at AT TIME ZONE 'UTC')::date>=$3) AND ($4::date IS NULL OR (created_at AT TIME ZONE 'UTC')::date<=$4)",[this.repository.principal.workspaceId,data.source,data.start??null,data.end??null])).rows.map(row=>row.account_id));
      selected=selected.filter(account=>accounts.includes(account.id));
    }
    const ids=new Set(selected.map(row=>row.id));
    const calls=workspace.engagements.filter((row)=>isCompletedEngagement(row)&&ids.has(row.accountId)&&dateMatches(row.date)&&topicMatches(row));
    const pipeline=workspace.opportunities.filter((row)=>ids.has(row.accountId)&&dateMatches(row.closeDate??row.createdAt.slice(0,10)));
    const money=new Map<string,{currency:string;open:number;won:number;lost:number}>();
    for(const row of pipeline){
      const total=money.get(row.currency)??{currency:row.currency,open:0,won:0,lost:0};
      if(row.stage==='won')total.won+=row.amount;else if(row.stage==='lost')total.lost+=row.amount;else total.open+=row.amount;money.set(row.currency,total);
    }
    const counts=await this.repository.transaction(async(client)=>{
      const followups=await client.query("SELECT body->>'status' AS status,count(*)::integer AS count FROM customer_followups WHERE workspace_id=$1 AND account_id=ANY($2::uuid[]) AND ($3::date IS NULL OR (created_at AT TIME ZONE 'UTC')::date>=$3::date) AND ($4::date IS NULL OR (created_at AT TIME ZONE 'UTC')::date<=$4::date) AND ($5::text IS NULL OR (CASE WHEN transcript_id IS NOT NULL THEN 'transcript' WHEN body->>'channel'='email' THEN 'inbox' ELSE 'chat' END)=$5) GROUP BY body->>'status'",[this.repository.principal.workspaceId,[...ids],data.start??null,data.end??null,data.source??null]);
      const feedback=await client.query("SELECT body->>'type' AS type,count(*)::integer AS count FROM customer_feedback WHERE workspace_id=$1 AND account_id=ANY($2::uuid[]) AND ($3::date IS NULL OR (created_at AT TIME ZONE 'UTC')::date>=$3::date) AND ($4::date IS NULL OR (created_at AT TIME ZONE 'UTC')::date<=$4::date) GROUP BY body->>'type'",[this.repository.principal.workspaceId,[...ids],data.start??null,data.end??null]);
      return{followups:followups.rows.map((row)=>({status:z.string().parse(row.status),count:z.number().parse(row.count)})),feedback:feedback.rows.map((row)=>({type:z.string().parse(row.type),count:z.number().parse(row.count)}))};
    });
    const monthly=new Map<string,number>();for(const call of calls)monthly.set(call.date.slice(0,7),(monthly.get(call.date.slice(0,7))??0)+1);
    const group=(values:{key:string;label:string}[])=>{const result=new Map<string,{key:string;label:string;count:number}>();for(const value of values){const row=result.get(value.key)??{...value,count:0};row.count++;result.set(value.key,row);}return[...result.values()].sort((a,b)=>b.count-a.count||a.label.localeCompare(b.label));};
    const label=(id:string|null|undefined,fallback:string)=>id?String(catalog.find(row=>row.id===id)?.data.name??fallback):fallback;
    const sources=await this.repository.transaction(async client=>(await client.query("SELECT CASE WHEN transcript_id IS NOT NULL THEN 'transcript' WHEN body->>'channel'='email' THEN 'inbox' ELSE 'chat' END AS key,count(*)::integer AS count FROM customer_followups WHERE workspace_id=$1 AND account_id=ANY($2::uuid[]) AND ($3::date IS NULL OR (created_at AT TIME ZONE 'UTC')::date>=$3) AND ($4::date IS NULL OR (created_at AT TIME ZONE 'UTC')::date<=$4) GROUP BY 1",[this.repository.principal.workspaceId,[...ids],data.start??null,data.end??null])).rows.map(row=>({key:z.string().parse(row.key),label:z.string().parse(row.key),count:z.number().int().parse(row.count)})));
    const filtered=Boolean(data.accountId||data.topic||data.topicKey||data.territoryId||data.competitorId||data.source);
    const scopedEvents=events.filter(row=>dateMatches(row.start)&&(!filtered||row.accountIds.some(id=>ids.has(id))));
    const atRisk=selected.filter(row=>row.status==='at-risk'||row.redFlags?.length).length;
    let deltas:{previousStart:string;previousEnd:string;calls:number;callMinutes:number;events:number}|undefined;
    if(data.start&&data.end){
      const start=Date.parse(`${data.start}T00:00:00Z`),length=Date.parse(`${data.end}T00:00:00Z`)-start+86400_000;
      const previousStart=new Date(start-length).toISOString().slice(0,10),previousEnd=new Date(start-86400_000).toISOString().slice(0,10);
      const previous=workspace.engagements.filter(call=>isCompletedEngagement(call)&&ids.has(call.accountId)&&call.date>=previousStart&&call.date<=previousEnd&&topicMatches(call));
      const previousEvents=events.filter(event=>event.start>=previousStart&&event.start<=previousEnd&&(!filtered||event.accountIds.some(id=>ids.has(id))));
      deltas={previousStart,previousEnd,calls:calls.length-previous.length,callMinutes:calls.reduce((sum,call)=>sum+(call.durationMinutes??0),0)-previous.reduce((sum,call)=>sum+(call.durationMinutes??0),0),events:scopedEvents.length-previousEvents.length};
    }
    const rag=!selected.length?'unknown':atRisk/selected.length>=0.25?'red':atRisk?'amber':'green';
    const topicLabel=(call:{topicId?:string|null;topic?:string})=>{
      const record=call.topicId?catalog.find(row=>row.id===call.topicId&&row.kind==='topic'):undefined;
      if(!record)return call.topic||'Unclassified';
      const data=topicDataSchema.parse(record.data);return`${data.name}${data.retired?' (retired)':''}`;
    };
    const charts={topics:group(calls.map(call=>({key:callTopicKey(call),label:topicLabel(call)}))),territories:group(calls.map(call=>{const id=selected.find(account=>account.id===call.accountId)?.territoryId;return{key:id??'unassigned',label:label(id,'Unassigned')};})),competitors:group(selected.flatMap(account=>(account.competitorIds??[]).map(id=>({key:id,label:label(id,'Unavailable competitor')})))),sources};
    return{accounts:selected.length,atRisk,calls:calls.length,callMinutes:calls.reduce((sum,row)=>sum+(row.durationMinutes??0),0),events:scopedEvents.length,pipeline:[...money.values()],monthlyCalls:[...monthly].toSorted(([a],[b])=>a.localeCompare(b)).map(([month,count])=>({month,count})),...counts,charts,deltas,rag,insight:`Recorded scope: ${selected.length} customers, ${calls.length} completed calls and ${scopedEvents.length} field events. ${atRisk} customers have recorded risk flags.${deltas?` Against ${deltas.previousStart} to ${deltas.previousEnd}, call count changed by ${deltas.calls} and event count by ${deltas.events}.`:' No equal-length prior window was selected, so no historical change is inferred.'} RAG reflects recorded risk-flag ratio only, not verified customer health.`,coverage:'Recorded workspace data only. Call counts use call date; pipeline uses close date (creation date if unset); follow-ups/feedback use UTC creation date. Currencies are never combined.'};
  }
}
