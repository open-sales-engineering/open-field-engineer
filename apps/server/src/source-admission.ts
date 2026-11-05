import {createHash,randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {z} from 'zod';
import {runRequestSchema,type RunRequest} from '@ofe/contracts';
import {sourceAdmissionInputSchema,sourceAdmissionBatchSchema,sourceAdmissionEntrySchema,sourceAdmissionChoiceSchema,reminderSourceSchema} from '@ofe/contracts/domain';
import {WorkspaceRepository} from './repository.js';
import {requireWrite} from './database.js';
import {OperationError,appError,logFailure} from './errors.js';
import type {JobService} from './jobs.js';
import {ScheduleService} from './reminders.js';
import {MailboxService} from './mailboxes.js';
import {ChatSourceService} from './chats.js';
import {GitHubWorkService} from './github-work.js';
import {DiscoveryService} from './discovery.js';
import {NotificationService} from './experience.js';
import type {PoolClient} from 'pg';

type Source=z.infer<typeof reminderSourceSchema>;
type Entry=z.infer<typeof sourceAdmissionEntrySchema>;
const sourceKey=(source:Source,days:number)=>createHash('sha256').update(JSON.stringify({source:{...source,...source.kind==='chat'||source.kind==='mailbox'?{authorizationGeneration:undefined}:{}},...source.kind==='profile'?{days}:{}})).digest('hex');
export class SourceAdmissionService{
  constructor(readonly repository:WorkspaceRepository,readonly jobs:JobService){}
  private scope(){return[this.repository.principal.workspaceId,this.repository.principal.user.id];}
  async catalog(){
    const [chat,mail,github,profiles]=await Promise.all([new ChatSourceService(this.repository).list(),new MailboxService(this.repository).list(),new GitHubWorkService(this.repository).sources(),new DiscoveryService(this.repository).profiles()]);
    return z.array(sourceAdmissionChoiceSchema).parse([
      ...chat.connections.map(source=>({source:{kind:'chat',id:source.id,version:source.version,sourceGeneration:source.incarnation,authorizationGeneration:source.authorizationGeneration},label:source.label,ready:source.connected,detail:`Native ${source.provider}; original requests remain private review suggestions. ${source.connected?'Read grant active.':'Connect or renew this source first.'}`})),
      ...mail.connections.map(source=>({source:{kind:'mailbox',id:source.id,version:source.version,authorizationGeneration:source.authorizationGeneration},label:source.label,ready:source.connected,detail:`Native ${source.provider} self-inbox; source review remains separate. ${source.connected?'Connected.':'Native sign-in required.'}`})),
      ...github.map(source=>({source:{kind:'github',id:source.id,version:source.version},label:source.repository,ready:true,detail:'Native actor/role/commit-bound work queue; only the saved source policy may import private reminders.'})),
      ...profiles.filter(source=>['reminder','issue-work'].includes(source.purpose)).map(source=>({source:{kind:'profile',id:source.id,version:source.version},label:source.name,ready:true,detail:`Reviewed ${source.purpose} profile. Exact API/MCP approvals remain mandatory per source job.`})),
    ]);
  }
  private async build(source:Source,start:string,end:string){
    const id=randomUUID();let request:RunRequest={runId:id,threadId:id,prompt:'Collect the explicitly selected bounded source into its existing review/work queue. Never send or publish anything.',connectorIds:[]},label:string;
    if(source.kind==='chat'){const current=await new ChatSourceService(this.repository).connection(source.id);label=current.label;request={...request,workflow:'chat-scan',chatSource:{connectionId:source.id,expectedVersion:source.version,sourceGeneration:source.sourceGeneration,expectedAuthorizationGeneration:source.authorizationGeneration}};}
    else if(source.kind==='mailbox'){const current=await new MailboxService(this.repository).connection(source.id);label=current.label;request={...request,workflow:'mailbox-scan',mailbox:{connectionId:source.id,expectedVersion:source.version,expectedAuthorizationGeneration:source.authorizationGeneration}};}
    else if(source.kind==='github'){const current=(await new GitHubWorkService(this.repository).sources()).find(current=>current.id===source.id);if(!current)throw new OperationError('OFE_NOT_FOUND','Private native issue-work source not found.',404);label=current.repository;request={...request,workflow:'github-work',githubWork:{sourceId:source.id,expectedVersion:source.version}};}
    else{
      const current=(await new DiscoveryService(this.repository).list()).profiles.find(profile=>profile.id===source.id);
      if(!current||!['reminder','issue-work'].includes(current.purpose))throw new OperationError('OFE_SOURCE_PURPOSE','Batch admission accepts only explicitly reviewed reminder/issue-work profiles, not another private/customer generator purpose.',403);
      label=current.name;request={...request,workflow:'source-discover',discovery:{profileId:source.id,expectedVersion:source.version,start,end}};
    }
    return{label,request:await this.jobs.validate(this.repository,request)};
  }
  async list(id?:string){
    return this.repository.transaction(async client=>{
      const batches=(await client.query('SELECT * FROM source_admission_batches WHERE workspace_id=$1 AND user_id=$2 AND ($3::uuid IS NULL OR id=$3) ORDER BY created_at DESC LIMIT 50',[...this.scope(),id??null])).rows;
      const rows=(await client.query("SELECT e.*,s.is_enabled,s.pending_request,s.last_job_id,s.last_error,s.id AS live_schedule,j.status AS job_status,j.error AS job_error,j.result AS job_result FROM source_admission_entries e JOIN source_admission_batches b ON b.workspace_id=e.workspace_id AND b.user_id=e.user_id AND b.id=e.batch_id LEFT JOIN task_schedules s ON s.workspace_id=e.workspace_id AND s.user_id=e.user_id AND s.id=e.schedule_id LEFT JOIN jobs j ON j.workspace_id=s.workspace_id AND j.user_id=s.user_id AND j.id=s.last_job_id WHERE e.workspace_id=$1 AND e.user_id=$2 AND b.id=ANY($3::uuid[]) ORDER BY e.position",[...this.scope(),batches.map(batch=>batch.id)])).rows;
      return batches.map(batch=>{
        const entries:Entry[]=rows.filter(row=>row.batch_id===batch.id).map(row=>{
          const body=z.object({source:reminderSourceSchema,label:z.string(),request:runRequestSchema.optional()}).parse(row.body);
          let status:Entry['status']=row.error?'blocked':row.job_status==='waiting_approval'?'waiting_approval':row.job_status==='running'||row.job_status==='queued'?'running':row.is_enabled||row.pending_request?'queued':row.job_status==='completed'?'completed':row.job_status==='failed'?'failed':row.job_status==='cancelled'?'cancelled':'blocked';
          if(batch.status==='cancelled'&&status!=='completed'&&status!=='failed')status='cancelled';
          const error=row.error??row.job_error??(row.last_error?{code:'OFE_SOURCE_ADMISSION',message:row.last_error}:!row.live_schedule&&!row.error?{code:'OFE_SOURCE_SCHEDULE_REMOVED',message:'The private source schedule was removed; no live outcome is known.'}:undefined);
          const warnings=z.array(z.string()).safeParse(row.job_result?.warnings),failures=z.array(z.object({code:z.string().optional(),message:z.string().optional(),error:z.object({code:z.string(),message:z.string()}).optional()})).safeParse(row.job_result?.failures);
          const diagnostics=[...warnings.success?warnings.data.map(message=>({code:'OFE_SOURCE_PARTIAL',message})):[],...failures.success?failures.data.flatMap(failure=>failure.error?[failure.error]:failure.code&&failure.message?[{code:failure.code,message:failure.message}]:[]):[]].slice(0,20);
          return sourceAdmissionEntrySchema.parse({id:row.id,source:body.source,label:body.label,scheduleId:row.schedule_id??undefined,jobId:row.last_job_id??undefined,status,error,partial:Boolean(row.job_result?.partial),diagnostics,coverage:typeof row.job_result?.coverage==='string'?row.job_result.coverage:undefined});
        });
        const active=entries.some(entry=>['queued','running','waiting_approval'].includes(entry.status)),failed=entries.some(entry=>entry.partial||['failed','blocked','cancelled'].includes(entry.status)),completed=entries.filter(entry=>entry.status==='completed').length;
        const status=batch.status==='cancelled'?'cancelled':batch.status==='blocked'?'blocked':active?entries.some(entry=>entry.status==='running'||entry.status==='waiting_approval')?'running':'queued':failed?completed?'partial':'blocked':'completed';
        return sourceAdmissionBatchSchema.parse({id:batch.id,parentJobId:batch.parent_job_id??undefined,createdAt:new Date(batch.created_at).toISOString(),status,entries,coverage:`${completed}/${entries.length} source jobs completed. Per-source native budgets, exact generic tool approvals, review requirements and unknown/partial coverage remain unchanged. Completing a source does not mean every upstream item was acquired or that suggestions were accepted.`});
      });
    });
  }
  private async parentWith(client:PoolClient,id:string,data:z.infer<typeof sourceAdmissionInputSchema>){
    const row=(await client.query("SELECT request FROM jobs WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND kind='daily-brief' AND status='running' AND cancellation_requested=false AND lease_expires_at>now() FOR SHARE",[...this.scope(),id])).rows[0];
    const plan=row?runRequestSchema.parse(row.request).daily?.returnSources:undefined;
    if(!row||!plan||!isDeepStrictEqual(plan.workSources,data.sources)||plan.continueOnError!==data.continueOnError)throw new OperationError('OFE_DAILY_SOURCE_PARENT','The exact live return-source parent is cancelled, expired or has different source grants.',409);
  }
  async enqueue(input:unknown,parentJobId?:string){
    requireWrite(this.repository.principal);const data=sourceAdmissionInputSchema.parse(input);
    const previous=await this.repository.transaction(async client=>(await client.query('SELECT request,parent_job_id FROM source_admission_batches WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[...this.scope(),data.id])).rows[0]);
    if(previous){if(!isDeepStrictEqual(previous.request,JSON.parse(JSON.stringify(data)))||previous.parent_job_id!==(parentJobId??null))throw new OperationError('OFE_SOURCE_BATCH_CONFLICT','This batch identity already belongs to a different source selection or parent.',409);return this.list(parentJobId?data.id:undefined);}
    const end=new Date().toISOString(),start=new Date(Date.parse(end)-data.lookbackDays*86400_000).toISOString(),plans:{source:Source;label:string;request?:RunRequest;error?:ReturnType<typeof appError>}[]=[];
    for(const source of data.sources){
      try{plans.push({source,...await this.build(source,start,end)});}
      catch(error){logFailure('Reminder source admission',error);plans.push({source,label:`${source.kind} / ${source.id}`,error:appError(error)});}
    }
    await this.repository.transaction(async client=>{
      if(parentJobId)await this.parentWith(client,parentJobId,data);
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`${this.scope().join(':')}:source-batches`]);
      const existing=(await client.query('SELECT request,parent_job_id FROM source_admission_batches WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[...this.scope(),data.id])).rows[0];
      if(existing){if(!isDeepStrictEqual(existing.request,JSON.parse(JSON.stringify(data)))||existing.parent_job_id!==(parentJobId??null))throw new OperationError('OFE_SOURCE_BATCH_CONFLICT','The batch selection/parent changed concurrently.',409);return;}
      for(const plan of plans)if(!plan.error){
        const busy=await client.query("SELECT 1 FROM source_admission_entries e JOIN source_admission_batches b ON b.workspace_id=e.workspace_id AND b.user_id=e.user_id AND b.id=e.batch_id JOIN task_schedules s ON s.workspace_id=e.workspace_id AND s.user_id=e.user_id AND s.id=e.schedule_id LEFT JOIN jobs j ON j.workspace_id=s.workspace_id AND j.user_id=s.user_id AND j.id=s.last_job_id WHERE e.workspace_id=$1 AND e.user_id=$2 AND e.source_key=$3 AND b.status='ready' AND (s.is_enabled OR s.pending_request IS NOT NULL OR j.status IN ('queued','running','waiting_approval')) LIMIT 1",[...this.scope(),sourceKey(plan.source,data.lookbackDays)]);
        if(busy.rowCount)plan.error={code:'OFE_SOURCE_BUSY',message:'This exact source/version already has an active batch admission. Its existing work was not duplicated or cancelled.'};
      }
      const atomicBlocked=!data.continueOnError&&plans.some(plan=>plan.error);
      await client.query('INSERT INTO source_admission_batches(workspace_id,user_id,id,request,status,parent_job_id) VALUES($1,$2,$3,$4,$5,$6)',[...this.scope(),data.id,data,atomicBlocked?'blocked':'ready',parentJobId??null]);
      let queued=0;
      for(const[index,plan]of plans.entries()){
        const id=randomUUID(),key=sourceKey(plan.source,data.lookbackDays);let error=plan.error,scheduleId:string|undefined,request=plan.request;
        if(atomicBlocked&&!error)error={code:'OFE_SOURCE_BATCH_BLOCKED',message:'Nothing was scheduled because another selected source failed validation and partial admission was not authorized.'};
        if(!error&&request){scheduleId=randomUUID();request=runRequestSchema.parse({...request,sourceBatch:{id:data.id,entryId:id}});await new ScheduleService(this.repository,this.jobs).saveWith(client,{id:scheduleId,name:`${parentJobId?'Return review sources':'Reminder sources'} / ${plan.label}`.slice(0,200),intervalMinutes:15,startDelayMinutes:0,runOnce:true,enabled:true,request},request);queued++;}
        await client.query('INSERT INTO source_admission_entries(workspace_id,user_id,id,batch_id,position,source_key,body,schedule_id,error) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',[...this.scope(),id,data.id,index,key,{source:plan.source,label:plan.label,request},scheduleId??null,error??null]);
      }
      if(!queued)await client.query("UPDATE source_admission_batches SET status='blocked' WHERE workspace_id=$1 AND user_id=$2 AND id=$3",[...this.scope(),data.id]);
      if(plans.some(plan=>plan.error)||atomicBlocked||!queued)await new NotificationService(this.repository).addWith(client,{level:'warning',code:'OFE_SOURCE_ADMISSION_PARTIAL',message:'The reminder source batch has blocked or unavailable sources. Inspect its per-source outcomes; no missing data was converted into successful empty evidence.',view:'discovery',groupKey:data.id});
    });
    const schedules=await this.repository.transaction(async client=>(await client.query("SELECT e.schedule_id FROM source_admission_entries e JOIN source_admission_batches b ON b.workspace_id=e.workspace_id AND b.user_id=e.user_id AND b.id=e.batch_id WHERE e.workspace_id=$1 AND e.user_id=$2 AND e.batch_id=$3 AND b.status='ready' AND e.schedule_id IS NOT NULL ORDER BY e.position",[...this.scope(),data.id])).rows);
    for(const schedule of schedules){
      const active=await this.repository.transaction(async client=>(await client.query("SELECT count(*)::integer AS count FROM jobs WHERE workspace_id=$1 AND user_id=$2 AND status IN ('queued','running','waiting_approval')",this.scope())).rows[0]?.count);
      if(Number(active)>=3)break;
      try{await new ScheduleService(this.repository,this.jobs).run(z.uuid().parse(schedule.schedule_id));}
      catch(error){logFailure('Queued reminder source start',error);if(error instanceof OperationError&&error.code==='OFE_JOB_LIMIT')break;}
    }
    return this.list(parentJobId?data.id:undefined);
  }
  async cancelWith(client:PoolClient,id:string){
    requireWrite(this.repository.principal);
      const changed=await client.query("UPDATE source_admission_batches SET status='cancelled' WHERE workspace_id=$1 AND user_id=$2 AND id=$3 RETURNING id",[...this.scope(),id]);
      if(!changed.rowCount)throw new OperationError('OFE_NOT_FOUND','Private source batch not found.',404);
      const schedules=(await client.query('SELECT s.id,s.last_job_id,s.pending_request FROM task_schedules s JOIN source_admission_entries e ON e.workspace_id=s.workspace_id AND e.user_id=s.user_id AND e.schedule_id=s.id WHERE e.workspace_id=$1 AND e.user_id=$2 AND e.batch_id=$3 FOR UPDATE OF s',[...this.scope(),id])).rows;
      const jobs=[...new Set(schedules.flatMap(row=>[row.last_job_id,row.pending_request?.runId].filter((value):value is string=>typeof value==='string')))];
      await client.query('UPDATE task_schedules SET is_enabled=false,pending_request=NULL WHERE workspace_id=$1 AND user_id=$2 AND id=ANY($3::uuid[])',[...this.scope(),schedules.map(row=>row.id)]);
      const current=(await client.query("UPDATE jobs SET cancellation_requested=true,status=CASE WHEN status='queued' THEN 'cancelled' ELSE status END,updated_at=now() WHERE workspace_id=$1 AND user_id=$2 AND id=ANY($3::uuid[]) AND status IN ('queued','running','waiting_approval') RETURNING id",[...this.scope(),jobs])).rows;
      return current.map(row=>z.uuid().parse(row.id));
  }
  async cancelForParentWith(client:PoolClient,id:string){
    const batches=(await client.query("SELECT b.id FROM source_admission_batches b WHERE b.workspace_id=$1 AND b.user_id=$2 AND b.parent_job_id=$3 AND b.status<>'cancelled' AND EXISTS(SELECT 1 FROM source_admission_entries e JOIN task_schedules s ON s.workspace_id=e.workspace_id AND s.user_id=e.user_id AND s.id=e.schedule_id LEFT JOIN jobs j ON j.workspace_id=s.workspace_id AND j.user_id=s.user_id AND j.id=s.last_job_id WHERE e.workspace_id=b.workspace_id AND e.user_id=b.user_id AND e.batch_id=b.id AND (s.is_enabled OR s.pending_request IS NOT NULL OR j.status IN ('queued','running','waiting_approval'))) FOR UPDATE OF b",[...this.scope(),id])).rows,active:string[]=[];
    for(const batch of batches)active.push(...await this.cancelWith(client,z.uuid().parse(batch.id)));
    return active;
  }
  async cancel(id:string){
    const active=await this.repository.transaction(client=>this.cancelWith(client,id));
    for(const job of active)this.jobs.notifyCancellation(this.repository,job);
    return this.list();
  }
}
