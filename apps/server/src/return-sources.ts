import {isDeepStrictEqual} from 'node:util';
import {setTimeout as delay} from 'node:timers/promises';
import {z} from 'zod';
import type {PoolClient} from 'pg';
import type {RunRequest,RunEvent} from '@ofe/contracts';
import {returnSourcesSchema,returnSourceOptionsSchema,nativeWorkSourceSchema,type sourceAdmissionBatchSchema} from '@ofe/contracts/domain';
import {WorkspaceRepository} from './repository.js';
import type {JobService} from './jobs.js';
import {SourceAdmissionService} from './source-admission.js';
import {ScheduleService} from './reminders.js';
import {ReleaseService} from './releases.js';
import {OperationError,appError,logFailure} from './errors.js';

type Input=z.infer<typeof returnSourcesSchema>;
type Batch=z.infer<typeof sourceAdmissionBatchSchema>;
type Work=z.infer<typeof nativeWorkSourceSchema>;
type Failure={source:string;code:string;message:string};
export interface LiveReturnSources{
  batchId?:string;workSources:Work[];releases:{id:string;version:number}[];
  failures:Failure[];sections:{title:string;items:string[];coverage:string}[];
}
const active=(entry:Batch['entries'][number])=>['queued','running','waiting_approval'].includes(entry.status);
const staleCodes=new Set(['OFE_CHAT_STALE','OFE_CHAT_IDENTITY','OFE_MAILBOX_STALE','OFE_MAILBOX_IDENTITY','OFE_GITHUB_STALE','OFE_GITHUB_IDENTITY','OFE_SOURCE_TARGET','OFE_SOURCE_STALE','OFE_NOT_FOUND','OFE_API_AUTH','OFE_RETURN_SOURCE_STALE','OFE_FEED_STALE']);
export class ReturnSourceService{
  constructor(readonly repository:WorkspaceRepository,readonly jobs?:JobService){}
  private scope(){return[this.repository.principal.workspaceId,this.repository.principal.user.id];}
  private coordinator(){if(!this.jobs)throw new OperationError('OFE_RETURN_UNAVAILABLE','The durable live-source coordinator is unavailable.',503);return new SourceAdmissionService(this.repository,this.jobs);}
  async options(){
    return returnSourceOptionsSchema.parse({workSources:(await this.coordinator().catalog()).filter(choice=>choice.source.kind!=='profile'),releases:await new ReleaseService(this.repository).sources()});
  }
  async prepare(input:Input){
    const data=returnSourcesSchema.parse(input),options=await this.options(),releases:{id:string;version:number}[]=[],failures:Failure[]=[];
    for(const source of data.workSources){
      const current=options.workSources.find(option=>option.source.kind===source.kind&&option.source.id===source.id);
      if((!current||!current.ready||!isDeepStrictEqual(current.source,source))&&!data.continueOnError)throw new OperationError('OFE_RETURN_SOURCE_STALE','A selected native return source disconnected or changed policy/incarnation/authorization. Nothing was acquired.',409);
    }
    for(const source of data.releases){
      const current=options.releases.find(option=>option.id===source.id);
      if(!current?.enabled||current.version!==source.version){
        if(!data.continueOnError)throw new OperationError('OFE_RETURN_SOURCE_STALE','A selected live public release feed changed or is disabled. Nothing was acquired.',409);
        failures.push({source:`release:${source.id}`,code:'OFE_RETURN_SOURCE_STALE',message:'The selected public feed changed or is disabled; it was not substituted.'});continue;
      }
      releases.push(source);
    }
    return{data,options,releases,failures};
  }
  private async alive(id:string){
    return this.repository.transaction(async client=>{
      if(!(await client.query("SELECT 1 FROM jobs WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND kind='daily-brief' AND status='running' AND cancellation_requested=false AND lease_expires_at>now() FOR SHARE",[...this.scope(),id])).rowCount)throw new OperationError('OFE_CANCELLED','The live return review was cancelled or lost its lease.',409);
    });
  }
  private async batch(id:string){
    const batch=(await this.coordinator().list(id))[0];
    if(!batch)throw new OperationError('OFE_RETURN_SOURCE_BATCH','The exact owner-private live-source batch was removed.',409);
    return batch;
  }
  async collect(request:RunRequest,signal:AbortSignal,emit:(event:RunEvent)=>Promise<void>){
    if(!request.daily?.returnSources||request.daily.kind!=='return')throw new OperationError('OFE_RETURN_SCOPE','Live return sources require an explicit private return brief and source confirmation.',403);
    const plan=await this.prepare(request.daily.returnSources),result:LiveReturnSources={workSources:[],releases:[],failures:[...plan.failures],sections:[]};let batch:Batch|undefined;
    try{
      await this.alive(request.runId);signal.throwIfAborted();
      if(plan.data.workSources.length){
        await this.coordinator().enqueue({id:request.runId,sources:plan.data.workSources,lookbackDays:14,continueOnError:plan.data.continueOnError},request.runId);
        result.batchId=request.runId;batch=await this.batch(request.runId);
        await this.repository.transaction(client=>client.query("UPDATE jobs SET result=coalesce(result,'{}'::jsonb)||$4::jsonb WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND status='running' AND cancellation_requested=false",[...this.scope(),request.runId,JSON.stringify({sourceBatchId:request.runId})]));
        let progress='';
        while(true){
          signal.throwIfAborted();await this.alive(request.runId);batch=await this.batch(request.runId);
          if(batch.status==='cancelled')throw new OperationError('OFE_CANCELLED','The selected live-source batch was cancelled.',409);
          if(!plan.data.continueOnError&&batch.entries.some(entry=>entry.partial||['blocked','failed','cancelled'].includes(entry.status)))throw new OperationError(batch.entries.some(entry=>entry.error&&staleCodes.has(entry.error.code))?'OFE_RETURN_SOURCE_STALE':'OFE_RETURN_SOURCE_FAILED',`A selected native source failed or returned partial coverage. Review batch ${batch.id}; partial-source operation was not authorized.`,409);
          const current=batch.entries.map(entry=>`${entry.label}: ${entry.status}${entry.partial?' (partial)':''}`).join('; ');
          if(progress!==current){progress=current;await emit({runId:request.runId,type:'progress',message:`Live return acquisition: ${current}`});}
          if(!batch.entries.some(active))break;
          for(const entry of batch.entries)if(entry.status==='queued'&&entry.scheduleId){
            const count=await this.repository.transaction(async client=>(await client.query("SELECT count(*)::integer AS count FROM jobs WHERE workspace_id=$1 AND user_id=$2 AND status IN ('queued','running','waiting_approval')",this.scope())).rows[0]?.count);
            if(Number(count)>=3)break;
            try{await new ScheduleService(this.repository,this.jobs!).run(entry.scheduleId);}
            catch(error){logFailure('Live return queued source admission',error);if(error instanceof OperationError&&error.code==='OFE_JOB_LIMIT')break;if(!(error instanceof OperationError))throw error;}
          }
          await delay(500,undefined,{signal});
        }
        for(const entry of batch.entries){
          if(entry.status==='completed'){
            result.workSources.push(nativeWorkSourceSchema.parse(entry.source));
            if(entry.partial)result.failures.push(...entry.diagnostics.length?entry.diagnostics.map(problem=>({source:entry.label,...problem})):[{source:entry.label,code:'OFE_RETURN_SOURCE_PARTIAL',message:entry.coverage??'The native source reported bounded partial coverage without further diagnostics.'}]);
          }else result.failures.push({source:entry.label,code:entry.error?.code??'OFE_RETURN_SOURCE_FAILED',message:entry.error?.message??`Source finished as ${entry.status}, not successful evidence.`});
        }
        result.sections.push({title:'Live native return-source acquisition',items:batch.entries.map(entry=>`${entry.label}: ${entry.status}${entry.partial?' / explicitly partial':''}. ${entry.coverage??entry.error?.message??'No complete source coverage was reported.'}`),coverage:`Exact durable batch ${batch.id}, linked to this parent task. Source collectors retain their own read grants, identity/private-access/retention/page/message budgets and review requirements. Completing a scan is not accepting a follow-up, proving full requested-window history or granting general Chat/customer-drafting access.`});
      }
      for(const source of plan.releases){
        await this.alive(request.runId);signal.throwIfAborted();
        const label=plan.options.releases.find(option=>option.id===source.id)?.name??source.id;
        try{
          await emit({runId:request.runId,type:'progress',message:`Refreshing the explicitly selected public release feed: ${label}`});
          const refreshed=await new ReleaseService(this.repository).refresh(source.id,signal,undefined,source.version);
          result.releases.push(source);result.sections.push({title:`Live release source: ${label}`,items:[`${refreshed.releases.filter(release=>release.sourceId===source.id).length} source-cache entries after actual feed refresh; publication-window filtering is separate.`],coverage:'Actual current configured public JSON/RSS/Atom feed, exact selected version and no redirect/authentication fallback. A feed is a bounded published view, not all private releases or guaranteed shipment.'});
        }catch(error){signal.throwIfAborted();if(!plan.data.continueOnError||!(error instanceof OperationError)||error.code==='OFE_CANCELLED')throw error;logFailure('Live return public release acquisition',error);result.failures.push({source:label,...appError(error)});}
      }
      if(result.failures.length&&!result.workSources.length&&!result.releases.length)throw new OperationError(result.failures.every(failure=>staleCodes.has(failure.code))?'OFE_RETURN_SOURCE_STALE':'OFE_RETURN_SOURCE_EMPTY','Every selected live source failed or was blocked. No recorded-only success was substituted.',409);
      await this.repository.transaction(client=>this.verifyWith(client,result,request.runId));signal.throwIfAborted();return result;
    }catch(error){
      if(batch?.entries.some(active)){
        try{await this.coordinator().cancel(batch.id);}
        catch(cleanup){logFailure('Live return source cancellation cleanup',cleanup);logFailure('Live return acquisition stopped',error);throw new OperationError('OFE_RETURN_CLEANUP','Live return acquisition stopped, but child cleanup failed. Review the saved source batch before retrying.',503);}
      }
      throw error;
    }
  }
  async verifyWith(client:PoolClient,result:LiveReturnSources,jobId:string){
    if(!(await client.query("SELECT 1 FROM jobs WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND kind='daily-brief' AND status='running' AND cancellation_requested=false AND lease_expires_at>now() FOR SHARE",[...this.scope(),jobId])).rowCount)throw new OperationError('OFE_CANCELLED','Live return review was cancelled before snapshot publication.',409);
    if(result.batchId){
      const batch=(await client.query("SELECT parent_job_id,status FROM source_admission_batches WHERE workspace_id=$1 AND user_id=$2 AND id=$3 FOR SHARE",[...this.scope(),result.batchId])).rows[0];
      if(!batch||batch.parent_job_id!==jobId||batch.status!=='ready')throw new OperationError('OFE_RETURN_SOURCE_STALE','The original live-source batch was cancelled or changed before snapshot publication.',409);
    }
    for(const source of result.workSources){
      if(source.kind==='github'){
        if(!(await client.query('SELECT 1 FROM native_github_sources WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND version=$4 FOR SHARE',[...this.scope(),source.id,source.version])).rowCount)throw new OperationError('OFE_RETURN_SOURCE_STALE','The original native issue-work source changed after acquisition.',409);
      }else{
        const table=source.kind==='chat'?'chat_connections':'mailbox_connections';
        const row=(await client.query(`SELECT version,authorization_generation${source.kind==='chat'?',incarnation':''} FROM ${table} WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND is_connected FOR SHARE`,[...this.scope(),source.id])).rows[0];
        if(!row||row.version!==source.version||row.authorization_generation!==source.authorizationGeneration||source.kind==='chat'&&row.incarnation!==source.sourceGeneration)throw new OperationError('OFE_RETURN_SOURCE_STALE','The exact native message source changed policy/incarnation/authorization after acquisition.',409);
      }
    }
    for(const source of result.releases)if(!(await client.query('SELECT 1 FROM release_sources WHERE workspace_id=$1 AND id=$2 AND version=$3 AND is_enabled FOR SHARE',[this.repository.principal.workspaceId,source.id,source.version])).rowCount)throw new OperationError('OFE_RETURN_SOURCE_STALE','The selected public release feed changed before snapshot publication.',409);
  }
}
