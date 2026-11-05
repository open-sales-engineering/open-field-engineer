import {createHash,randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {Temporal} from '@js-temporal/polyfill';
import {z} from 'zod';
import type {PoolClient} from 'pg';
import {accountSchema,engagementSchema,providerConfigSchema,runRequestSchema,type RunRequest,type RunEvent,type Engagement} from '@ofe/contracts';
import {preparationSettingsSchema,preparationPolicySchema,preparationScoutSchema,preparationWorkspaceSchema} from '@ofe/contracts/domain';
import {WorkspaceRepository} from './repository.js';
import {CalendarService,calendarMeetingKey} from './calendars.js';
import {GenerationService} from './generation.js';
import {CredentialResolver} from './credentials.js';
import {ScheduleService} from './reminders.js';
import type {JobService} from './jobs.js';
import {requireWrite} from './database.js';
import {OperationError,appError,logFailure} from './errors.js';
import {NotificationService} from './experience.js';
import {matchCustomers} from './discovery.js';

const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const sameRequest=(first:RunRequest,second:RunRequest)=>isDeepStrictEqual(JSON.parse(JSON.stringify({...first,runId:undefined,threadId:undefined})),JSON.parse(JSON.stringify({...second,runId:undefined,threadId:undefined})));
const policyBody=z.object({settings:preparationSettingsSchema,providerHash:z.string(),credentialHash:z.string(),calendars:z.array(z.object({id:z.uuid(),authorizationGeneration:z.number().int().nonnegative()}))});
const proofSchema=z.object({calendarId:z.uuid(),authorizationGeneration:z.number().int().nonnegative(),ownerEmail:z.email(),eventHash:z.string(),sourceKey:z.string(),start:z.iso.datetime({offset:true}),end:z.iso.datetime({offset:true}),accountHash:z.string(),callHash:z.string(),title:z.string()});
type Ref=z.infer<typeof preparationScoutSchema>;
export class PreparationService{
  constructor(readonly repository:WorkspaceRepository,readonly jobs?:JobService){}
  private scope(){return[this.repository.principal.workspaceId,this.repository.principal.user.id];}
  private dto(row:Record<string,unknown>){return preparationPolicySchema.parse({id:row.id,incarnation:row.incarnation,version:row.version,label:row.label,settings:policyBody.parse(row.body).settings});}
  async list(){
    const calendars=(await new CalendarService(this.repository).list()).map(calendar=>({id:calendar.id,label:calendar.label,connected:calendar.connected}));
    return this.repository.transaction(async client=>{
      const policies=(await client.query('SELECT * FROM preparation_policies WHERE workspace_id=$1 AND user_id=$2 ORDER BY label,id',this.scope())).rows.map(row=>this.dto(row));
      const rows=(await client.query("SELECT a.*,s.is_enabled,s.pending_request,s.last_job_id,s.last_error,j.status,j.error AS job_error FROM preparation_admissions a LEFT JOIN task_schedules s ON s.workspace_id=a.workspace_id AND s.user_id=a.user_id AND s.id=a.schedule_id LEFT JOIN jobs j ON j.workspace_id=a.workspace_id AND j.user_id=a.user_id AND j.id=coalesce(a.job_id,s.last_job_id) WHERE a.workspace_id=$1 AND a.user_id=$2 ORDER BY a.created_at DESC LIMIT 100",this.scope())).rows;
      const admissions=rows.map(row=>({id:row.id,policyId:row.policy_id,callId:row.call_id,title:proofSchema.parse(row.proof).title,createdAt:new Date(row.created_at).toISOString(),scheduleId:row.schedule_id??undefined,jobId:row.job_id??row.last_job_id??undefined,status:row.status??(row.is_enabled||row.pending_request?'queued':'blocked'),error:row.job_error?.message??row.last_error??undefined}));
      return preparationWorkspaceSchema.parse({policies,calendars,admissions});
    });
  }
  private async providerWith(client:PoolClient,id:string){
    const row=(await client.query("SELECT body FROM configurations WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND kind='provider' FOR SHARE",[...this.scope(),id])).rows[0];
    if(!row)throw new OperationError('OFE_NOT_FOUND','The selected private preparation provider is unavailable.',404);
    const provider=providerConfigSchema.parse(row.body),credential=(await client.query("SELECT ciphertext FROM credentials WHERE workspace_id=$1 AND user_id=$2 AND owner_id=$3 AND slot='api-key' FOR SHARE",[...this.scope(),id])).rows[0];
    return{provider,providerHash:hash(provider),credentialHash:hash(credential?.ciphertext??provider.keyMode)};
  }
  async policyWith(client:PoolClient,ref:Ref){
    requireWrite(this.repository.principal);
    const row=(await client.query('SELECT * FROM preparation_policies WHERE workspace_id=$1 AND user_id=$2 AND id=$3 FOR SHARE',[...this.scope(),ref.policyId])).rows[0];
    if(!row||row.incarnation!==ref.incarnation||row.version!==ref.version)throw new OperationError('OFE_PREP_POLICY_STALE','The original proactive-preparation policy changed or was removed.',409);
    const body=policyBody.parse(row.body);
    if(!body.settings.enabled)throw new OperationError('OFE_PREP_PAUSED','This proactive preparation policy is paused.',409);
    const binding=await this.providerWith(client,body.settings.providerId);
    if(binding.providerHash!==body.providerHash||binding.credentialHash!==body.credentialHash)throw new OperationError('OFE_PREP_PROVIDER_STALE','The automatic preparation model/endpoint/credential changed. Explicitly renew the policy.',409);
    for(const calendar of body.calendars)if(!(await client.query('SELECT 1 FROM calendar_connections WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND is_connected AND authorization_generation=$4 FOR SHARE',[...this.scope(),calendar.id,calendar.authorizationGeneration])).rowCount)throw new OperationError('OFE_PREP_CALENDAR_STALE','A selected native calendar disconnected or changed authorization. Renew the preparation policy.',409);
    return{row,body,...binding};
  }
  async prepare(request:RunRequest){
    if(!request.prepScout||request.connectorIds.length||request.generationSources||request.accountId||request.providerId)throw new OperationError('OFE_PREP_SCOPE','A lead-window scout uses its exact saved owner-private policy, not source/customer/model overrides.',403);
    return this.repository.transaction(client=>this.policyWith(client,request.prepScout!));
  }
  async save(input:unknown){
    requireWrite(this.repository.principal);const data=z.object({id:z.uuid().optional(),expectedVersion:z.number().int().nonnegative(),label:z.string().trim().min(1).max(200),settings:preparationSettingsSchema,confirmed:z.literal(true)}).strict().parse(input);
    try{Temporal.Now.zonedDateTimeISO(data.settings.timezone);}catch{throw new OperationError('OFE_TIMEZONE','Choose a valid proactive preparation timezone.');}
    if(!this.jobs)throw new OperationError('OFE_PREP_UNAVAILABLE','The durable preparation coordinator is unavailable.',503);
    const account=(await this.repository.snapshot()).accounts.find(account=>account.id===data.settings.accountId);if(!account)throw new OperationError('OFE_NOT_FOUND','Choose a current saved preparation customer.',404);
    const calendars=(await new CalendarService(this.repository).list()).filter(calendar=>data.settings.calendarIds.includes(calendar.id));
    if(calendars.length!==data.settings.calendarIds.length||calendars.some(calendar=>!calendar.connected))throw new OperationError('OFE_PREP_CALENDAR','Explicitly select connected native calendars. No other owner/calendar is guessed.',409);
    await new GenerationService(this.repository).prepare({runId:randomUUID(),threadId:randomUUID(),accountId:account.id,prompt:'Validate automatic customer-scoped preparation evidence.',connectorIds:[],workflow:'call-prep',generationSources:data.settings.generationSources},account);
    await this.repository.transaction(async client=>{
      const id=data.id??randomUUID();
      await client.query("UPDATE jobs SET cancellation_requested=true,status=CASE WHEN status='queued' THEN 'cancelled' ELSE status END WHERE workspace_id=$1 AND user_id=$2 AND (request->'prepScout'->>'policyId'=$3 OR request->'prepAdmission'->>'policyId'=$3) AND status IN ('queued','running','waiting_approval')",[...this.scope(),id]);
      const current=(await client.query('SELECT * FROM preparation_policies WHERE workspace_id=$1 AND user_id=$2 AND id=$3 FOR UPDATE',[...this.scope(),id])).rows[0];
      if((current?.version??0)!==data.expectedVersion)throw new OperationError('OFE_PREP_POLICY_STALE','The preparation policy changed. Reload before saving.',409);
      if(current&&current.account_id!==account.id)throw new OperationError('OFE_PREP_SCOPE','A preparation policy cannot move its historical admissions to another customer. Create a separate policy.',409);
      const schedule=(await client.query('SELECT request FROM task_schedules WHERE workspace_id=$1 AND user_id=$2 AND id=$3 FOR UPDATE',[...this.scope(),id])).rows[0];
      if(schedule&&(schedule.request.workflow!=='prep-scout'||schedule.request.prepScout?.policyId!==id))throw new OperationError('OFE_PREP_SCHEDULE','This managed schedule ID belongs to another workflow.',409);
      const binding=await this.providerWith(client,data.settings.providerId),body={settings:data.settings,providerHash:binding.providerHash,credentialHash:binding.credentialHash,calendars:calendars.map(calendar=>({id:calendar.id,authorizationGeneration:calendar.authorizationGeneration}))},incarnation=current?.incarnation??randomUUID(),version=(current?.version??0)+1;
      for(const calendar of body.calendars)if(!(await client.query('SELECT 1 FROM calendar_connections WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND is_connected AND authorization_generation=$4 FOR SHARE',[...this.scope(),calendar.id,calendar.authorizationGeneration])).rowCount)throw new OperationError('OFE_PREP_CALENDAR_STALE','A calendar changed while the policy was being saved.',409);
      await client.query('INSERT INTO preparation_policies(workspace_id,user_id,id,incarnation,account_id,provider_id,label,body) VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(workspace_id,user_id,id) DO UPDATE SET provider_id=excluded.provider_id,label=excluded.label,body=excluded.body,version=preparation_policies.version+1',[...this.scope(),id,incarnation,account.id,data.settings.providerId,data.label,body]);
      await client.query("UPDATE task_schedules SET is_enabled=false,pending_request=NULL WHERE workspace_id=$1 AND user_id=$2 AND request->'prepAdmission'->>'policyId'=$3",[...this.scope(),id]);
      const request=runRequestSchema.parse({runId:randomUUID(),threadId:randomUUID(),prompt:'Prepare only exactly proved, previously reviewed upcoming native meetings under the saved policy.',connectorIds:[],workflow:'prep-scout',prepScout:{policyId:id,incarnation,version}});
      await new ScheduleService(this.repository,this.jobs!).saveWith(client,{id,name:`Upcoming preparation: ${data.label}`.slice(0,200),intervalMinutes:data.settings.intervalMinutes,startDelayMinutes:0,enabled:data.settings.enabled,request},request);
    });return this.list();
  }
  private async runningWith(client:PoolClient,id:string){
    if(!(await client.query("SELECT 1 FROM jobs WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND status='running' AND cancellation_requested=false AND lease_expires_at>now() FOR SHARE",[...this.scope(),id])).rowCount)throw new OperationError('OFE_CANCELLED','Proactive preparation was cancelled or lost its lease.',409);
  }
  private eligible(event:Awaited<ReturnType<CalendarService['remoteEvents']>>[number],owner:string,now:number,end:number){
    return !event.allDay&&!event.dayOff&&event.status!=='cancelled'&&event.responseStatus!=='declined'&&Date.parse(event.start)>now&&Date.parse(event.start)<end&&(event.organizerEmail?.toLowerCase()===owner.toLowerCase()||event.participants.some(email=>email.toLowerCase()===owner.toLowerCase()));
  }
  async scout(request:RunRequest,signal:AbortSignal,emit:(event:RunEvent)=>Promise<void>){
    if(!this.jobs)throw new OperationError('OFE_PREP_UNAVAILABLE','The durable preparation coordinator is unavailable.',503);
    const policy=await this.prepare(request),settings=policy.body.settings,calendarService=new CalendarService(this.repository),connections=(await calendarService.list()).filter(calendar=>settings.calendarIds.includes(calendar.id));
    const workspace=await this.repository.snapshot(),account=workspace.accounts.find(account=>account.id===settings.accountId);if(!account)throw new OperationError('OFE_NOT_FOUND','The preparation customer was removed.',404);
    const owned=await this.repository.transaction(async client=>(await client.query("SELECT e.body FROM entries e JOIN call_source_links l ON l.workspace_id=e.workspace_id AND l.call_id=e.id WHERE e.workspace_id=$1 AND e.created_by=$2 AND l.created_by=$2 AND e.account_id=$3 AND e.kind='engagement' AND e.body->>'status'='scheduled' AND e.body->>'prepDocumentId' IS NULL ORDER BY e.id",[...this.scope(),account.id])).rows.map(row=>engagementSchema.parse(row.body)));
    const now=Date.now(),end=now+settings.leadHours*3600_000,failures:{source:string;code:string;message:string}[]=[],skipped:{callId?:string;reason:string}[]=[],candidates:{call:Engagement;proof:z.infer<typeof proofSchema>}[]=[];
    await emit({runId:request.runId,type:'progress',message:'Checking fresh native calendar/self and exact reviewed upcoming-meeting identities...'});
    for(const connection of connections){
      try{
        signal.throwIfAborted();await this.repository.transaction(async client=>{await this.runningWith(client,request.runId);await this.policyWith(client,request.prepScout!);});
        const owner=await calendarService.ownerEmail(connection.id,signal),events=await calendarService.remoteEvents(connection.id,new Date(now).toISOString(),new Date(end).toISOString(),settings.timezone,signal);
        for(const event of events){
          if(!this.eligible(event,owner,now,end))continue;
          const key=calendarMeetingKey(event,connection.provider),call=owned.find(call=>call.calendarSource?.key===key);
          if(!call||candidates.some(candidate=>candidate.call.id===call.id))continue;
          const external=event.participants.filter(email=>email.toLowerCase().split('@')[1]!==owner.toLowerCase().split('@')[1]),matches=matchCustomers(workspace.accounts,{title:event.title,participants:external});
          if(matches.length!==1||matches[0]!==account.id||!external.some(email=>account.emailDomains?.includes(email.toLowerCase().split('@')[1]!))||event.title!==call.title||Temporal.Instant.compare(Temporal.Instant.from(event.start),Temporal.Instant.from(call.calendarSource!.start))!==0||Temporal.Instant.compare(Temporal.Instant.from(event.end),Temporal.Instant.from(call.calendarSource!.end))!==0){skipped.push({callId:call.id,reason:'Current native title/time/customer/participant proof differs from the reviewed imported call. Review its source instead of guessing.'});continue;}
          candidates.push({call,proof:{calendarId:connection.id,authorizationGeneration:connection.authorizationGeneration,ownerEmail:owner,eventHash:hash(event),sourceKey:key,start:event.start,end:event.end,accountHash:hash(account),callHash:hash(call),title:call.title}});
        }
      }catch(error){signal.throwIfAborted();if(!settings.continueOnError||!(error instanceof OperationError)||['OFE_CANCELLED','OFE_PREP_POLICY_STALE','OFE_PREP_PAUSED','OFE_FORBIDDEN'].includes(error.code))throw error;logFailure('Proactive calendar acquisition',error);failures.push({source:connection.label,...appError(error)});}
    }
    if(connections.length&&failures.length===connections.length)throw new OperationError('OFE_PREP_SOURCE_EMPTY','Every selected native calendar failed. No automatic preparation admission was created.',409);
    candidates.sort((a,b)=>Date.parse(a.proof.start)-Date.parse(b.proof.start)||a.call.id.localeCompare(b.call.id));
    const plans:{id:string;scheduleId:string;call:Engagement;proof:z.infer<typeof proofSchema>;request:RunRequest}[]=[];
    for(const candidate of candidates){
      const exists=await this.repository.transaction(async client=>(await client.query('SELECT 1 FROM preparation_admissions WHERE workspace_id=$1 AND user_id=$2 AND policy_id=$3 AND policy_version=$4 AND source_key=$5',[...this.scope(),request.prepScout!.policyId,request.prepScout!.version,candidate.proof.sourceKey])).rowCount);
      if(exists){skipped.push({callId:candidate.call.id,reason:'This exact policy/meeting already has a durable preparation admission.'});continue;}
      if(plans.length>=settings.maxCalls){skipped.push({callId:candidate.call.id,reason:'Outside this explicit preparation batch budget; earlier admissions are filtered before the next batch.'});continue;}
      const id=randomUUID(),scheduleId=randomUUID(),runId=randomUUID(),child=await this.jobs.validate(this.repository,{runId,threadId:runId,prompt:'Prepare this exact reviewed upcoming customer meeting. Separate observed facts, external history and open questions; do not invent customer requests or commitments.',accountId:account.id,providerId:settings.providerId,connectorIds:[],workflow:'call-prep',call:{callId:candidate.call.id},generationSources:settings.generationSources});
      plans.push({...candidate,id,scheduleId,request:runRequestSchema.parse({...child,prepAdmission:{...request.prepScout!,id}})});
    }
    const admitted=await this.repository.transaction(async client=>{
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`${this.scope().join(':')}:preparation:${request.prepScout!.policyId}`]);
      await this.runningWith(client,request.runId);await this.policyWith(client,request.prepScout!);signal.throwIfAborted();
      const admitted:string[]=[];
      for(const plan of plans){
        if((await client.query('SELECT 1 FROM preparation_admissions WHERE workspace_id=$1 AND user_id=$2 AND policy_id=$3 AND policy_version=$4 AND source_key=$5',[...this.scope(),request.prepScout!.policyId,request.prepScout!.version,plan.proof.sourceKey])).rowCount)continue;
        const current=(await client.query('SELECT body FROM entries WHERE workspace_id=$1 AND id=$2 FOR SHARE',[this.repository.principal.workspaceId,plan.call.id])).rows[0],customer=(await client.query('SELECT body FROM accounts WHERE workspace_id=$1 AND id=$2 FOR SHARE',[this.repository.principal.workspaceId,account.id])).rows[0];
        if(!current||!customer||hash(engagementSchema.parse(current.body))!==plan.proof.callHash||hash(accountSchema.parse(customer.body))!==plan.proof.accountHash)throw new OperationError('OFE_PREP_CALL_STALE','The reviewed call/customer changed during lead-window admission. Nothing new was queued.',409);
        await new ScheduleService(this.repository,this.jobs!).saveWith(client,{id:plan.scheduleId,name:`Prepare upcoming: ${plan.call.title}`.slice(0,200),intervalMinutes:15,startDelayMinutes:0,runOnce:true,enabled:true,request:plan.request},plan.request);
        await client.query('INSERT INTO preparation_admissions(workspace_id,user_id,id,policy_id,policy_version,call_id,source_key,request,proof,schedule_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',[...this.scope(),plan.id,request.prepScout!.policyId,request.prepScout!.version,plan.call.id,plan.proof.sourceKey,plan.request,plan.proof,plan.scheduleId]);admitted.push(plan.id);
      }
      if(failures.length)await new NotificationService(this.repository).addWith(client,{level:'warning',code:'OFE_PREP_PARTIAL',message:`Automatic preparation retained explicit partial calendar acquisition: ${failures.map(failure=>`${failure.source}: ${failure.message}`).join('; ')}`,view:'engagements'});
      await client.query("UPDATE jobs SET status='completed',result=$4,progress='Upcoming meeting preparation admissions saved' WHERE workspace_id=$1 AND user_id=$2 AND id=$3",[...this.scope(),request.runId,{admissionIds:admitted,failures,skipped,coverage:`${admitted.length} durable one-shot preparation admissions from fresh native calendars. At most ${settings.maxCalls} existing owned reviewed meetings within ${settings.leadHours} hours. No new customer/call, invitation, meeting attendance claim or existing-brief overwrite. Child tasks still need their own model/source validation and exact generic approvals; admission is not a completed briefing.`}]);return admitted;
    });
    for(const plan of plans)if(admitted.includes(plan.id)){
      const active=await this.repository.transaction(async client=>(await client.query("SELECT count(*)::integer AS count FROM jobs WHERE workspace_id=$1 AND user_id=$2 AND status IN ('queued','running','waiting_approval')",this.scope())).rows[0]?.count);
      if(Number(active)>=3)break;
      try{await new ScheduleService(this.repository,this.jobs).run(plan.scheduleId);}catch(error){logFailure('Upcoming preparation start',error);if(error instanceof OperationError&&error.code==='OFE_JOB_LIMIT')break;}
    }
  }
  async admissionWith(client:PoolClient,request:RunRequest,running=true){
    const ref=request.prepAdmission;if(!ref||request.workflow!=='call-prep')throw new OperationError('OFE_PREP_SCOPE','Preparation admission is valid only for its immutable call-preparation task.',403);
    if(running)await this.runningWith(client,request.runId);
    const policy=await this.policyWith(client,ref),row=(await client.query('SELECT * FROM preparation_admissions WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND policy_id=$4 AND policy_version=$5 FOR UPDATE',[...this.scope(),ref.id,ref.policyId,ref.version])).rows[0];
    if(!row||!sameRequest(runRequestSchema.parse(row.request),request))throw new OperationError('OFE_PREP_SCOPE','The preparation admission was removed or its immutable task was substituted.',403);
    if(row.job_id&&row.job_id!==request.runId)throw new OperationError('OFE_PREP_ALREADY_ADMITTED','This meeting admission already belongs to one durable task. Renew the policy to retry current evidence; no duplicate model task was created.',409);
    if(running&&!row.job_id)throw new OperationError('OFE_PREP_SCOPE','This preparation task never claimed its durable admission.',403);
    const proof=proofSchema.parse(row.proof),call=(await client.query('SELECT body FROM entries WHERE workspace_id=$1 AND id=$2 FOR SHARE',[this.repository.principal.workspaceId,row.call_id])).rows[0],account=(await client.query('SELECT body FROM accounts WHERE workspace_id=$1 AND id=$2 FOR SHARE',[this.repository.principal.workspaceId,policy.body.settings.accountId])).rows[0];
    if(!call||!account||hash(engagementSchema.parse(call.body))!==proof.callHash||hash(accountSchema.parse(account.body))!==proof.accountHash||Date.parse(proof.start)<=Date.now())throw new OperationError('OFE_PREP_CALL_STALE','This preparation meeting/customer changed, was already prepared or has started. No stale briefing was published.',409);
    if(!row.job_id)await client.query('UPDATE preparation_admissions SET job_id=$4 WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[...this.scope(),ref.id,request.runId]);
    return{policy,proof,key:await new CredentialResolver(this.repository).providerKeyWith(client,policy.provider)};
  }
  async refreshAdmission(request:RunRequest,signal:AbortSignal){
    const context=await this.repository.transaction(client=>this.admissionWith(client,request)),calendar=new CalendarService(this.repository),owner=await calendar.ownerEmail(context.proof.calendarId,signal);
    const events=await calendar.remoteEvents(context.proof.calendarId,context.proof.start,context.proof.end,context.policy.body.settings.timezone,signal);
    if(owner.toLowerCase()!==context.proof.ownerEmail.toLowerCase()||!events.some(event=>hash(event)===context.proof.eventHash))throw new OperationError('OFE_PREP_MEETING_STALE','The exact native meeting/owner changed, was cancelled or disappeared. No stale automatic briefing was published.',409);
    signal.throwIfAborted();await this.repository.transaction(client=>this.admissionWith(client,request));return context;
  }
  async remove(id:string,input:unknown){
    requireWrite(this.repository.principal);const data=preparationScoutSchema.extend({confirmed:z.literal(true)}).parse({...z.record(z.string(),z.unknown()).parse(input),policyId:id});
    await this.repository.transaction(async client=>{
      await client.query("UPDATE jobs SET cancellation_requested=true,status=CASE WHEN status='queued' THEN 'cancelled' ELSE status END WHERE workspace_id=$1 AND user_id=$2 AND (request->'prepScout'->>'policyId'=$3 OR request->'prepAdmission'->>'policyId'=$3) AND status IN ('queued','running','waiting_approval')",[...this.scope(),id]);
      const row=(await client.query('SELECT incarnation,version FROM preparation_policies WHERE workspace_id=$1 AND user_id=$2 AND id=$3 FOR UPDATE',[...this.scope(),id])).rows[0];
      if(!row||row.incarnation!==data.incarnation||row.version!==data.version)throw new OperationError('OFE_PREP_POLICY_STALE','The preparation policy changed or was removed.',409);
      await client.query("UPDATE task_schedules SET is_enabled=false,pending_request=NULL WHERE workspace_id=$1 AND user_id=$2 AND (request->'prepScout'->>'policyId'=$3 OR request->'prepAdmission'->>'policyId'=$3)",[...this.scope(),id]);
      await client.query('DELETE FROM preparation_policies WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[...this.scope(),id]);
    });return this.list();
  }
}
export class PreparationRunner{
  private readonly controller=new AbortController();
  constructor(readonly service:PreparationService,readonly emit:(event:RunEvent)=>Promise<void>){}
  cancelAll(){this.controller.abort();}
  invalidateRecord(){this.cancelAll();}
  invalidateProvider(){this.cancelAll();}
  invalidateConnector(){this.cancelAll();}
  run(request:RunRequest){return this.service.scout(request,AbortSignal.any([this.controller.signal,AbortSignal.timeout(240_000)]),this.emit);}
}
