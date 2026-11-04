import {randomUUID,createHash} from 'node:crypto';
import type {PoolClient} from 'pg';
import {z} from 'zod';
import {careerFields,memoryEntrySchema,memoryPurposeSchema,memorySourceTypes} from '@ofe/contracts/domain';
import {WorkspaceRepository} from './repository.js';
import {CustomizationService} from './customization.js';
import {OperationError} from './errors.js';

type Purpose=z.infer<typeof memoryPurposeSchema>;
interface Fact{sourceType:string;sourceId:string;content:string;accountId?:string;committedAt:string}
const hash=(value:string)=>createHash('sha256').update(value).digest('hex');
export class MemoryService{
  constructor(readonly repository:WorkspaceRepository){}
  private scope(){return[this.repository.principal.workspaceId,this.repository.principal.user.id];}
  private async expire(client:PoolClient,purpose:Purpose){
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`${this.scope().join(':')}:memory`]);
    await client.query(`
      INSERT INTO memory_suppressions(workspace_id,user_id,purpose,source_type,source_id,source_hash)
      SELECT workspace_id,user_id,purpose,source_type,source_id,source_hash FROM memory_entries
      WHERE workspace_id=$1 AND user_id=$2 AND purpose=$3 AND expires_at<=now() AND NOT is_pinned
      ON CONFLICT(workspace_id,user_id,purpose,source_type,source_id) DO UPDATE SET source_hash=excluded.source_hash
      WHERE memory_suppressions.source_hash IS NOT NULL
    `,[...this.scope(),purpose]);
    await client.query('DELETE FROM memory_entries WHERE workspace_id=$1 AND user_id=$2 AND purpose=$3 AND expires_at<=now() AND NOT is_pinned',[...this.scope(),purpose]);
  }
  async refresh(purpose:Purpose){
    const {settings}=await new CustomizationService(this.repository).get();
    if(!settings.memory.enabled)return;
    await this.repository.transaction(async(client)=>{
      await this.expire(client,purpose);
      const facts:Fact[]=[];
      if(purpose==='career'){
        const rows=await client.query("SELECT id,kind,body,updated_at FROM career_records WHERE workspace_id=$1 AND user_id=$2 AND kind IN ('answer','brag') ORDER BY updated_at DESC,id",this.scope());
        for(const row of rows.rows){
          const value=row.kind==='answer'?careerFields.answer.parse(row.body):careerFields.brag.parse(row.body);
          facts.push({sourceType:`career-${row.kind}`,sourceId:z.uuid().parse(row.id),content:JSON.stringify(value).slice(0,12_000),committedAt:new Date(row.updated_at).toISOString()});
        }
      }else{
        const workspace=await client.query('SELECT id,body,updated_at FROM accounts WHERE workspace_id=$1 ORDER BY updated_at DESC,id',[this.repository.principal.workspaceId]);
        for(const row of workspace.rows)facts.push({sourceType:'account',sourceId:z.uuid().parse(row.id),accountId:row.id,content:JSON.stringify(row.body).slice(0,12_000),committedAt:new Date(row.updated_at).toISOString()});
        const records=await client.query("SELECT id,kind,account_id,body,updated_at FROM entries WHERE workspace_id=$1 AND ((kind='engagement' AND COALESCE(body->>'status','completed')='completed') OR kind='opportunity' OR (kind='task' AND body->>'status'='done')) ORDER BY updated_at DESC,id",[this.repository.principal.workspaceId]);
        for(const row of records.rows)facts.push({sourceType:row.kind,sourceId:z.uuid().parse(row.id),accountId:row.account_id??undefined,content:JSON.stringify(row.body).slice(0,12_000),committedAt:new Date(row.updated_at).toISOString()});
        const followups=await client.query("SELECT id,account_id,source_quote,body,updated_at FROM customer_followups WHERE workspace_id=$1 AND body->>'status' IN ('sent','replied') ORDER BY updated_at DESC,id",[this.repository.principal.workspaceId]);
        for(const row of followups.rows)facts.push({sourceType:'followup',sourceId:z.uuid().parse(row.id),accountId:row.account_id,content:JSON.stringify({reviewedFollowup:row.body,sourceQuote:row.source_quote}).slice(0,12_000),committedAt:new Date(row.updated_at).toISOString()});
        const feedback=await client.query("SELECT id,account_id,source_quote,body,updated_at FROM customer_feedback WHERE workspace_id=$1 AND body->>'status' IN ('reviewed','linked','resolved') ORDER BY updated_at DESC,id",[this.repository.principal.workspaceId]);
        for(const row of feedback.rows)facts.push({sourceType:'feedback',sourceId:z.uuid().parse(row.id),accountId:row.account_id,content:JSON.stringify({reviewedFeedback:row.body,sourceQuote:row.source_quote}).slice(0,12_000),committedAt:new Date(row.updated_at).toISOString()});
        const answers=await client.query("SELECT q.id,d.account_id,q.body,q.updated_at FROM rfi_questions q JOIN rfi_documents d ON d.workspace_id=q.workspace_id AND d.id=q.document_id WHERE q.workspace_id=$1 AND q.body->>'status'='reviewed' ORDER BY q.updated_at DESC,q.id",[this.repository.principal.workspaceId]);
        for(const row of answers.rows)facts.push({sourceType:'rfi-answer',sourceId:z.uuid().parse(row.id),accountId:row.account_id??undefined,content:JSON.stringify(row.body).slice(0,12_000),committedAt:new Date(row.updated_at).toISOString()});
        const events=await client.query('SELECT id,body,updated_at FROM field_events WHERE workspace_id=$1 ORDER BY updated_at DESC,id',[this.repository.principal.workspaceId]);
        for(const row of events.rows){
          const body=z.object({title:z.string(),start:z.iso.date(),end:z.iso.date(),notes:z.string(),outcomes:z.string(),accountIds:z.array(z.uuid())}).parse(row.body);
          if(body.end>=new Date().toISOString().slice(0,10))continue;
          // Multi-customer evidence must not become unrestricted customer recall.
          if(body.accountIds.length>1)continue;
          facts.push({sourceType:'event',sourceId:z.uuid().parse(row.id),accountId:body.accountIds[0],content:JSON.stringify(body).slice(0,12_000),committedAt:new Date(row.updated_at).toISOString()});
        }
        const chats=await client.query("SELECT e.id,e.account_id,e.body,e.updated_at FROM entries e WHERE e.workspace_id=$1 AND e.owner_id=$2 AND e.kind='thread' AND COALESCE(e.body->>'purpose','work')='work' AND EXISTS(SELECT 1 FROM jobs j WHERE j.workspace_id=e.workspace_id AND j.user_id=$2 AND j.status='completed' AND j.request->>'threadId'=e.id::text) AND NOT EXISTS(SELECT 1 FROM jobs j WHERE j.workspace_id=e.workspace_id AND j.user_id=$2 AND j.status IN ('queued','running','waiting_approval') AND j.request->>'threadId'=e.id::text) ORDER BY e.updated_at DESC,e.id",this.scope());
        for(const row of chats.rows){
          const body=z.object({title:z.string(),messages:z.array(z.object({role:z.string(),content:z.string()}))}).parse(row.body);
          facts.push({sourceType:'chat',sourceId:z.uuid().parse(row.id),accountId:row.account_id??undefined,content:JSON.stringify({title:body.title,userAuthoredContext:body.messages.filter(message=>message.role==='user').slice(-3).map(message=>message.content)}).slice(0,12_000),committedAt:new Date(row.updated_at).toISOString()});
        }
      }
      const days=purpose==='work'?settings.memory.workRetentionDays:settings.memory.careerRetentionDays;
      for(let offset=0;offset<facts.length;offset+=200){
        const batch=facts.slice(offset,offset+200).map((fact)=>({id:randomUUID(),account_id:fact.accountId??null,source_type:fact.sourceType,source_id:fact.sourceId,content:fact.content,source_hash:hash(fact.content),expires_at:new Date(Date.parse(fact.committedAt)+(settings.memory.typePolicies[z.enum(memorySourceTypes).parse(fact.sourceType)]?.retentionDays??days)*86400_000).toISOString()}));
        await client.query(`
          INSERT INTO memory_entries(workspace_id,user_id,id,purpose,account_id,kind,source_type,source_id,content,source_hash,expires_at)
          SELECT $1,$2,f.id,$3,f.account_id,'fact',f.source_type,f.source_id,f.content,f.source_hash,f.expires_at
          FROM jsonb_to_recordset($4::jsonb) AS f(id uuid,account_id uuid,source_type text,source_id uuid,content text,source_hash text,expires_at timestamptz)
          WHERE NOT EXISTS(SELECT 1 FROM memory_suppressions s WHERE s.workspace_id=$1 AND s.user_id=$2 AND s.purpose=$3 AND s.source_type=f.source_type AND s.source_id=f.source_id AND (s.source_hash IS NULL OR s.source_hash=f.source_hash))
          ON CONFLICT(workspace_id,user_id,purpose,source_type,source_id) DO UPDATE SET account_id=excluded.account_id,content=excluded.content,source_hash=excluded.source_hash,expires_at=excluded.expires_at,version=memory_entries.version+1,updated_at=now()
          WHERE memory_entries.source_hash<>excluded.source_hash
        `,[...this.scope(),purpose,JSON.stringify(batch)]);
      }
      await client.query("DELETE FROM memory_entries WHERE workspace_id=$1 AND user_id=$2 AND purpose=$3 AND source_type<>'manual' AND NOT ((source_type||':'||source_id::text)=ANY($4::text[]))",[...this.scope(),purpose,facts.map((fact)=>`${fact.sourceType}:${fact.sourceId}`)]);
      for(const sourceType of memorySourceTypes){
        const cap=settings.memory.typePolicies[sourceType]?.cap??400;
        await client.query(`
          WITH excess AS MATERIALIZED(
            SELECT id,source_id,source_hash FROM memory_entries WHERE workspace_id=$1 AND user_id=$2 AND purpose=$3 AND source_type=$4 AND NOT is_pinned ORDER BY updated_at DESC,id OFFSET $5
          ), suppressed AS(
            INSERT INTO memory_suppressions(workspace_id,user_id,purpose,source_type,source_id,source_hash)
            SELECT $1,$2,$3,$4,source_id,source_hash FROM excess
            ON CONFLICT(workspace_id,user_id,purpose,source_type,source_id) DO UPDATE SET source_hash=excluded.source_hash WHERE memory_suppressions.source_hash IS NOT NULL
          )
          DELETE FROM memory_entries WHERE workspace_id=$1 AND user_id=$2 AND NOT is_pinned AND id IN (SELECT id FROM excess)
        `,[...this.scope(),purpose,sourceType,cap]);
      }
    });
  }
  async list(purpose:Purpose,query='',accountId?:string,workspaceWide=false,includeExcluded=false){
    await this.refresh(purpose);
    const terms=[...new Set((query.toLowerCase().match(/[\p{L}\p{N}]+/gu)??[]).filter((term)=>term.length>2).slice(0,30))].join(' | ');
    return this.repository.transaction(async(client)=>{
      await this.expire(client,purpose);
      const rows=await client.query(`
        SELECT *,EXISTS(SELECT 1 FROM writing_exclusions x WHERE x.workspace_id=memory_entries.workspace_id AND x.user_id=memory_entries.user_id AND x.memory_id=memory_entries.id AND x.account_id=$5::uuid) AS excluded_for_customer FROM memory_entries WHERE workspace_id=$1 AND user_id=$2 AND purpose=$3 AND
          ($4 OR account_id IS NULL OR account_id=$5::uuid) AND
          ($6='' OR kind='preference' OR to_tsvector('simple',content)@@to_tsquery('simple',$6)) AND
          (is_pinned OR expires_at IS NULL OR expires_at>now())
          AND ($7 OR NOT EXISTS(SELECT 1 FROM writing_exclusions x WHERE x.workspace_id=memory_entries.workspace_id AND x.user_id=memory_entries.user_id AND x.memory_id=memory_entries.id AND x.account_id=$5::uuid))
        ORDER BY is_pinned DESC,updated_at DESC,id LIMIT 200
      `,[...this.scope(),purpose,workspaceWide,accountId??null,terms,includeExcluded]);
      return rows.rows.map((row)=>memoryEntrySchema.parse({id:row.id,purpose:row.purpose,accountId:row.account_id??undefined,kind:row.kind,content:row.content,sourceType:row.source_type,sourceId:row.source_id,pinned:row.is_pinned,expiresAt:row.expires_at?new Date(row.expires_at).toISOString():undefined,version:row.version,updatedAt:new Date(row.updated_at).toISOString(),excludedForCustomer:row.excluded_for_customer}));
    });
  }
  async recall(purpose:Purpose,query:string,accountId?:string,workspaceWide=false){
    if(!(await new CustomizationService(this.repository).get()).settings.memory.enabled)return[];
    return(await this.list(purpose,query,accountId,workspaceWide)).slice(0,8).map((row)=>({id:row.id,source:`${row.sourceType}:${row.sourceId}`,content:row.content.slice(0,2400)}));
  }
  async save(input:unknown){
    const data=z.object({id:z.uuid().optional(),purpose:memoryPurposeSchema,accountId:z.uuid().optional(),kind:z.enum(['fact','preference']),content:z.string().trim().min(1).max(12_000),expectedVersion:z.number().int().positive().optional()}).strict().parse(input);
    if(data.purpose==='career'&&data.accountId)throw new OperationError('OFE_MEMORY_SCOPE','Private career memory cannot be assigned to a customer.');
    await this.repository.transaction(async(client)=>{
      if(data.accountId&&!(await client.query('SELECT 1 FROM accounts WHERE workspace_id=$1 AND id=$2',[this.repository.principal.workspaceId,data.accountId])).rowCount)throw new OperationError('OFE_NOT_FOUND','Account not found.',404);
      const id=data.id??randomUUID();const current=await client.query('SELECT source_type,version,purpose FROM memory_entries WHERE workspace_id=$1 AND user_id=$2 AND id=$3 FOR UPDATE',[...this.scope(),id]);
      if(current.rowCount&&(current.rows[0]?.source_type!=='manual'||current.rows[0]?.version!==data.expectedVersion||current.rows[0]?.purpose!==data.purpose))throw new OperationError('OFE_MEMORY_STALE','Source-backed facts must be edited at their source. Reload before editing a manual memory.',409);
      if(!current.rowCount&&data.expectedVersion)throw new OperationError('OFE_MEMORY_STALE','This memory was removed.',409);
      await client.query(`
        INSERT INTO memory_entries(workspace_id,user_id,id,purpose,account_id,kind,source_type,source_id,content,source_hash,is_pinned)
        VALUES($1,$2,$3,$4,$5,$6,'manual',$3,$7,$8,true)
        ON CONFLICT(workspace_id,user_id,id) DO UPDATE SET account_id=excluded.account_id,kind=excluded.kind,content=excluded.content,source_hash=excluded.source_hash,version=memory_entries.version+1,updated_at=now()
      `,[...this.scope(),id,data.purpose,data.accountId??null,data.kind,data.content,hash(data.content)]);
    });return this.list(data.purpose,'',undefined,true);
  }
  async pin(id:string,version:number,pinned:boolean){
    await this.repository.transaction(async(client)=>{
      const result=await client.query('UPDATE memory_entries SET is_pinned=$4,version=version+1,updated_at=now() WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND version=$5',[...this.scope(),id,pinned,version]);
      if(!result.rowCount)throw new OperationError('OFE_MEMORY_STALE','The memory changed. Reload before pinning.',409);
    });
  }
  async forget(id:string,version:number){
    await this.repository.transaction(async(client)=>{
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`${this.scope().join(':')}:memory`]);
      const result=await client.query('DELETE FROM memory_entries WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND version=$4 RETURNING purpose,source_type,source_id',[...this.scope(),id,version]);
      if(!result.rowCount)throw new OperationError('OFE_MEMORY_STALE','The memory changed. Reload before forgetting.',409);
      const row=result.rows[0];
      await client.query('INSERT INTO memory_suppressions(workspace_id,user_id,purpose,source_type,source_id) VALUES($1,$2,$3,$4,$5) ON CONFLICT(workspace_id,user_id,purpose,source_type,source_id) DO UPDATE SET source_hash=NULL',[...this.scope(),row.purpose,row.source_type,row.source_id]);
    });
  }
  async exclude(input:unknown){
    const data=z.object({memoryId:z.uuid(),accountId:z.uuid(),excluded:z.boolean()}).strict().parse(input);
    await this.repository.transaction(async client=>{
      const memory=await client.query("SELECT 1 FROM memory_entries WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND purpose='work' AND kind='preference' AND account_id IS NULL",[...this.scope(),data.memoryId]);
      if(!memory.rowCount)throw new OperationError('OFE_MEMORY_PREFERENCE','Only an inherited global work preference can be excluded for one customer.',409);
      if(!(await client.query('SELECT 1 FROM accounts WHERE workspace_id=$1 AND id=$2',[this.repository.principal.workspaceId,data.accountId])).rowCount)throw new OperationError('OFE_NOT_FOUND','The preference customer is unavailable.',404);
      if(data.excluded)await client.query('INSERT INTO writing_exclusions(workspace_id,user_id,memory_id,account_id) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING',[...this.scope(),data.memoryId,data.accountId]);
      else await client.query('DELETE FROM writing_exclusions WHERE workspace_id=$1 AND user_id=$2 AND memory_id=$3 AND account_id=$4',[...this.scope(),data.memoryId,data.accountId]);
    });return null;
  }
}
