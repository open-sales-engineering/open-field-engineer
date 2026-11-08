import { randomUUID } from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import { z } from 'zod';
import { jobStatusSchema, runRequestSchema, type AppError, type JobSummary, type RunEvent, type RunRequest } from '@ofe/contracts';
import { WorkspaceRepository } from './repository.js';
import { FieldHarness } from './harness.js';
import { CredentialResolver } from './credentials.js';
import { appError, logFailure, OperationError } from './errors.js';
import { requireWrite,requireLiveWorkspace } from './database.js';
import { CareerService, CareerRunner } from './career.js';
import {IntegrationWorkflowService,IntegrationRunner} from './integration-workflows.js';
import type {ExposedTool} from './context.js';
import {setTimeout as delay} from 'node:timers/promises';
import {CallService,CallRunner} from './calls.js';
import {RfiService,RfiRunner} from './rfi.js';
import {CustomizationService} from './customization.js';
import {validateCfpRequest} from './cfp.js';
import {DiscoveryService,DiscoveryRunner} from './discovery.js';
import {MeetingService,MeetingRunner} from './meetings.js';
import {NotificationService} from './experience.js';
import {WritingService,WritingRunner} from './writing.js';
import {careerIntent} from '@ofe/contracts/domain';
import {ReleaseService,ReleaseRunner} from './releases.js';
import {VaultService,VaultRunner} from './vault.js';
import {DailyService,DailyRunner} from './daily.js';
import {NativeWorkflowService,NativeWorkflowRunner} from './native-workflows.js';
import {MailboxService,MailboxRunner} from './mailboxes.js';
import {CalendarAnalysisService,CalendarAnalysisRunner} from './calendar-analysis.js';
import {AlternateCalendarService,AlternateCalendarRunner} from './alternate-calendars.js';
import {CareerEvidenceService,CareerEvidenceRunner} from './career-evidence.js';
import {NoteIngestionService,NoteIngestionRunner} from './note-ingestion.js';
import {GitHubWorkService,GitHubWorkRunner} from './github-work.js';
import {ChatSourceService,ChatSourceRunner} from './chats.js';
import {GongService,GongRunner} from './gong.js';
import {GenerationService} from './generation.js';
import {PreparationService,PreparationRunner} from './preparation.js';
import {CommercialHistoryService,CommercialHistoryRunner} from './commercial-history.js';
import {SourceAdmissionService} from './source-admission.js';
import {SourcePlanningService} from './source-planning.js';
import {ModelCapabilityService,ModelCapabilityRunner} from './model-capabilities.js';
import {withOperationalContext} from '../../../packages/platform/src/operational-log.js';

const jobRowSchema = z.object({
  id: z.uuid(), kind: z.string(), status: jobStatusSchema,
  request: runRequestSchema, progress: z.string(),
  created_at: z.coerce.date(), updated_at: z.coerce.date(),
  error: z.object({ code: z.string(), message: z.string() }).nullable(),
  approval: z.object({
    runId: z.uuid(), type: z.literal('approval'), callId: z.uuid(), tool: z.string(), connector: z.string(), arguments: z.string(),
  }).nullable(),
  approval_decision:z.boolean().nullable().optional(),
  result:z.record(z.string(),z.unknown()).nullable(),
});
function summary(row: unknown): JobSummary {
  const value = jobRowSchema.parse(row);
  return {
    id: value.id, kind: value.kind, status: value.status, request: value.request,
    progress: value.progress, createdAt: value.created_at.toISOString(), updatedAt: value.updated_at.toISOString(),
    error: value.error ?? undefined, approval: value.approval_decision==null?value.approval??undefined:undefined,result:value.result??undefined,
  };
}
function admissionBody(request:RunRequest):unknown{return JSON.parse(JSON.stringify({...request,runId:undefined,threadId:undefined}));}
interface WorkflowRunner{
  run(request:RunRequest):Promise<unknown>;
  cancelAll():void;
  invalidateRecord(id:string):void;
  invalidateProvider(id:string):void;
  invalidateConnector(id:string):void;
}
interface Running {
  repository: WorkspaceRepository;
  harness:WorkflowRunner;
}

export class JobService {
  private readonly running = new Map<string, Running>();
  private readonly executions=new Set<Promise<void>>();
  private shuttingDown = false;
  private key(repository: WorkspaceRepository, id: string) { return `${repository.principal.workspaceId}:${repository.principal.user.id}:${id}`; }

  async list(repository: WorkspaceRepository): Promise<JobSummary[]> {
    return repository.transaction(async (client) => {
      const rows = await client.query('SELECT * FROM jobs WHERE workspace_id=$1 AND user_id=$2 ORDER BY created_at DESC,id LIMIT 100', [repository.principal.workspaceId, repository.principal.user.id]);
      return rows.rows.map(summary);
    });
  }
  async get(repository: WorkspaceRepository, id: string): Promise<JobSummary> {
    return repository.transaction(async (client) => {
      const rows = await client.query('SELECT * FROM jobs WHERE workspace_id=$1 AND user_id=$2 AND id=$3', [repository.principal.workspaceId, repository.principal.user.id, id]);
      if (!rows.rowCount) throw new OperationError('OFE_NOT_FOUND', 'Task not found.', 404);
      return summary(rows.rows[0]);
    });
  }
  async validate(repository:WorkspaceRepository,input:unknown):Promise<RunRequest>{
    requireLiveWorkspace(repository.principal);
    const request = runRequestSchema.parse(input);
    if(request.capabilityRequest&&request.workflow!=='model-capabilities')throw new OperationError('OFE_MODEL_CAPABILITY_SCOPE','A native model probe is not general Chat, source or tool authority.',403);
    if(request.modelCapability&&!['chat','research','career-chat'].includes(request.workflow??'chat'))throw new OperationError('OFE_MODEL_CAPABILITY_SCOPE','Observed per-turn reasoning belongs to the Chat composer.',403);
    if(request.commercialRead&&request.workflow!=='commercial-read')throw new OperationError('OFE_COMMERCIAL_SCOPE','A native commercial source reference is not generic Chat/tool authority.',403);
    if(request.prepScout&&request.workflow!=='prep-scout'||request.prepAdmission&&request.workflow!=='call-prep')throw new OperationError('OFE_PREP_SCOPE','A preparation policy/admission cannot be reused for another task purpose.',403);
    if(request.generationSources&&!['call-prep','followup-refine'].includes(request.workflow??''))throw new OperationError('OFE_GENERATION_SCOPE','External drafting evidence is not general Chat, extraction or style-analysis authority.',403);
    if((request.workflow==='chat'||request.workflow==='research')&&!request.accountId&&!request.playbookId){
      const existing=await repository.getThread(request.threadId);
      if(careerIntent(request.prompt)||existing?.purpose==='career'){
        request.workflow='career-chat';request.connectorIds=[];
        if(existing?.purpose==='work')request.threadId=request.runId;
      }
    }
    if(request.workflow==='career-chat'&&request.sourceSelection){request.sourceSelection='none';request.connectorIds=[];}
    if(request.sourceSelection&&!['chat','research','career-chat'].includes(request.workflow??'chat'))throw new OperationError('OFE_SOURCE_SELECTION','Source planning is a dedicated Chat/research control, not authority for another workflow.',403);
    if(request.sourceSelection==='none'&&request.connectorIds.length)throw new OperationError('OFE_SOURCE_SELECTION','Source-free mode cannot carry selected integrations.',403);
    const direct=request.workflow==='model-capabilities'||request.workflow==='crm-enrich'||request.workflow==='mcp-tool'||request.workflow==='zendesk-tickets'||request.workflow==='source-discover'||request.workflow==='meeting-inventory'||request.workflow==='release-refresh'||request.workflow==='vault-sync'||request.workflow==='daily-brief'||request.workflow==='native-source'||request.workflow==='native-action'||request.workflow==='mailbox-scan'||request.workflow==='week-analysis'||request.workflow==='calendar-alternate'||request.workflow==='career-gather'||request.workflow==='github-work'||request.workflow==='chat-scan'||request.workflow==='gong-read'||request.workflow==='prep-scout'||request.workflow==='commercial-read';
    if(request.playbookId==='cfp-suggestions'&&request.workflow!=='cfp-research')throw new OperationError('OFE_CFP_SCOPE','Start CFP research from the CFP suggestions workspace.',403);
    if(request.workflow==='cfp-research'){validateCfpRequest(request);request.playbookId='cfp-suggestions';}
    if(request.workflow==='career-chat'&&(request.accountId||request.connectorIds.length||request.playbookId))throw new OperationError('OFE_CAREER_SCOPE','Private Career chat must use a separate purpose, without customer scope, playbooks or external tools.',403);
    if(!request.providerId&&!direct)request.providerId=(await new CustomizationService(repository).get()).settings.modelTiers[request.modelTier??'balanced'];
    if(request.workflow==='model-capabilities')await new ModelCapabilityService(repository).validate(request);
    else if(request.workflow==='career-draft')await new CareerService(repository).draftContext(request);
    else if(request.workflow==='career-gather'){const context=await new CareerEvidenceService(repository).prepare(request);request.connectorIds=[...new Set(context.profiles.map(profile=>profile.context.config.id))];}
    else if(request.workflow==='weekly-impact')await new CareerService(repository).weeklyContext(request);
    else if(request.workflow==='rfi-answer'){requireWrite(repository.principal);await new RfiService(repository).context(request);}
    else if(request.workflow==='followup-refine'||request.workflow==='style-analyze'){
      const context=await new WritingService(repository).context(request);
      if(request.generationSources&&context.account)request.connectorIds=(await new GenerationService(repository).prepare(request,context.account,context.callId)).connectorIds;
    }
    else if(request.workflow==='release-summarize'||request.workflow==='release-refresh')await new ReleaseService(repository).validate(request);
    else if(request.workflow==='vault-sync'){requireWrite(repository.principal);if(request.accountId||request.connectorIds.length)throw new OperationError('OFE_VAULT_SCOPE','Vault synchronization uses only the authorized shared workspace folder.');}
    else if(request.workflow==='note-scan')await new NoteIngestionService(repository).validate(request);
    else if(request.workflow==='github-work'){const context=await new GitHubWorkService(repository).prepare(request);request.connectorIds=[context.config.id];}
    else if(request.workflow==='daily-brief')await new DailyService(repository,this).validate(request);
    else if(request.workflow==='mailbox-scan'){const connection=await new MailboxService(repository).validate(request);request.mailbox={...request.mailbox!,expectedAuthorizationGeneration:connection.authorizationGeneration};}
    else if(request.workflow==='chat-scan'){const connection=await new ChatSourceService(repository).validate(request);request.chatSource={...request.chatSource!,expectedAuthorizationGeneration:connection.authorizationGeneration};}
    else if(request.workflow==='gong-read'){const context=await new GongService(repository).prepare(request);request.connectorIds=[context.config.id];}
    else if(request.workflow==='prep-scout')await new PreparationService(repository,this).prepare(request);
    else if(request.workflow==='commercial-read'){
      if(!request.commercialRead||request.accountId||request.providerId)throw new OperationError('OFE_COMMERCIAL_SCOPE','Native baseline acquisition derives its own exact saved source/customer scope, without a model or customer override.',403);
      const context=await new CommercialHistoryService(repository).prepare(request.commercialRead);
      if(request.connectorIds.length&&(request.connectorIds.length!==1||request.connectorIds[0]!==context.config.id))throw new OperationError('OFE_COMMERCIAL_SCOPE','The native baseline cannot execute a substitute connection.',403);
      request.connectorIds=[context.config.id];
    }
    else if(request.workflow==='week-analysis')await new CalendarAnalysisService(repository).validate(request);
    else if(request.workflow==='calendar-alternate'){const context=await new AlternateCalendarService(repository).prepare(request);request.connectorIds=[context.source.config.id];}
    else if(request.workflow==='native-source'){const context=await new NativeWorkflowService(repository).prepareSource(request);request.connectorIds=[context.config.id];}
    else if(request.workflow==='native-action'){const prepared=await new NativeWorkflowService(repository).prepareAction(request);request.connectorIds=[prepared.context.config.id];request.accountId=prepared.context.account.id;}
    else if(request.workflow==='meeting-inventory')await new MeetingService(repository).validate(request);
    else if(request.workflow==='source-discover'){
      const context=await new DiscoveryService(repository).prepare(request);
      request.connectorIds=[context.config.id];request.accountId=context.account?.id;
    }
    else if(direct){
      const context=await new IntegrationWorkflowService(repository).prepare(request);
      if(request.workflow==='zendesk-tickets')request.connectorIds=[context.config.id];
    }
    else if(request.workflow==='call-prep'||request.workflow==='followup-extract'||request.workflow==='feedback-extract'){
      requireWrite(repository.principal);const context=await new CallService(repository).context(request);
      if(request.generationSources)request.connectorIds=(await new GenerationService(repository).prepare(request,context.account,context.call.id)).connectorIds;
    }
    else requireWrite(repository.principal);
    if(!direct&&(!request.providerId||!await repository.getProvider(request.providerId)))throw new OperationError('OFE_NOT_FOUND','Provider not found.',404);
    if(request.modelCapability)await new ModelCapabilityService(repository).validateChoice(request);
    if(!request.workflow||request.workflow==='chat'||request.workflow==='research'){
      const snapshot=await repository.snapshot();
      if(request.accountId&&!snapshot.accounts.some((row)=>row.id===request.accountId))throw new OperationError('OFE_NOT_FOUND','Account not found.',404);
    }
    return request;
  }
  async submit(repository: WorkspaceRepository, input: unknown): Promise<JobSummary> {
    requireLiveWorkspace(repository.principal);
    if (this.shuttingDown) throw new OperationError('OFE_SHUTTING_DOWN', 'The server is restarting. Try again shortly.', 503);
    const retry=runRequestSchema.parse(input);
    if(retry.workflow==='zendesk-tickets'){
      const previous=await repository.transaction(async client=>{
        requireWrite(repository.principal);
        const rows=await client.query('SELECT * FROM jobs WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[repository.principal.workspaceId,repository.principal.user.id,retry.runId]);
        return rows.rowCount?summary(rows.rows[0]):undefined;
      });
      if(previous){
        const differentConnectors=retry.connectorIds.length>0&&!isDeepStrictEqual(retry.connectorIds,previous.request.connectorIds);
        const canonical=JSON.parse(JSON.stringify({...retry,connectorIds:previous.request.connectorIds}));
        if(differentConnectors||!isDeepStrictEqual(canonical,previous.request))throw new OperationError('OFE_JOB_CONFLICT','The task identifier is already in use.',409);
        if(previous.status==='queued')this.launch(repository,previous.request);
        return previous;
      }
    }
    const request=await this.validate(repository,input);
    await repository.transaction(async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`${repository.principal.workspaceId}:${repository.principal.user.id}:jobs`]);
      if(request.sourceBatch){
        const batch=(await client.query('SELECT parent_job_id FROM source_admission_batches WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[repository.principal.workspaceId,repository.principal.user.id,request.sourceBatch.id])).rows[0],parentId=batch?.parent_job_id??null;
        if(parentId&&!(await client.query("SELECT 1 FROM jobs WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND kind='daily-brief' AND status='running' AND cancellation_requested=false AND lease_expires_at>now() FOR SHARE",[repository.principal.workspaceId,repository.principal.user.id,parentId])).rowCount)throw new OperationError('OFE_DAILY_SOURCE_PARENT','The exact live return review is cancelled, interrupted or completed. Its child source cannot be replayed independently.',409);
        const entry=(await client.query('SELECT e.body,b.status,b.parent_job_id FROM source_admission_entries e JOIN source_admission_batches b ON b.workspace_id=e.workspace_id AND b.user_id=e.user_id AND b.id=e.batch_id WHERE e.workspace_id=$1 AND e.user_id=$2 AND e.id=$3 AND b.id=$4 FOR SHARE OF b,e',[repository.principal.workspaceId,repository.principal.user.id,request.sourceBatch.entryId,request.sourceBatch.id])).rows[0];
        if(!entry||entry.status!=='ready')throw new OperationError('OFE_SOURCE_BATCH_CANCELLED','The source batch is cancelled, blocked or no longer available. No source was admitted.',409);
        if(entry.parent_job_id!==parentId)throw new OperationError('OFE_DAILY_SOURCE_PARENT','The source batch parent changed during admission.',409);
        const approved=runRequestSchema.parse(entry.body.request);
        if(!isDeepStrictEqual(admissionBody(request),admissionBody(approved)))throw new OperationError('OFE_SOURCE_BATCH_SCOPE','The source task differs from its immutable batch admission. No substitute operation was admitted.',403);
      }
      if(request.prepAdmission)await new PreparationService(repository,this).admissionWith(client,request,false);
      const existing=await client.query('SELECT request FROM jobs WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[repository.principal.workspaceId,repository.principal.user.id,request.runId]);
      if(existing.rowCount){
        if(!isDeepStrictEqual(existing.rows[0]?.request,JSON.parse(JSON.stringify(request))))throw new OperationError('OFE_JOB_CONFLICT','The task identifier is already in use.',409);
        return;
      }
      const active = await client.query("SELECT count(*)::integer AS count FROM jobs WHERE workspace_id=$1 AND user_id=$2 AND status IN ('queued','running','waiting_approval')", [repository.principal.workspaceId, repository.principal.user.id]);
      if (Number(active.rows[0]?.count) >= 3) throw new OperationError('OFE_JOB_LIMIT', 'At most three tasks can run at once for this workspace and user.', 429);
      if(request.workflow==='model-capabilities'&&(await client.query("SELECT 1 FROM jobs WHERE workspace_id=$1 AND user_id=$2 AND kind='model-capabilities' AND request->>'providerId'=$3 AND status IN ('queued','running','waiting_approval') LIMIT 1",[repository.principal.workspaceId,repository.principal.user.id,request.providerId])).rowCount)throw new OperationError('OFE_MODEL_CAPABILITY_BUSY','This provider already has an active capability discovery. Finish or cancel it first.',409);
      if(request.workflow==='zendesk-tickets'){
        const fetching=await client.query("SELECT 1 FROM jobs WHERE workspace_id=$1 AND user_id=$2 AND kind='zendesk-tickets' AND request->>'accountId'=$3 AND status IN ('queued','running','waiting_approval') LIMIT 1",[repository.principal.workspaceId,repository.principal.user.id,request.accountId]);
        if(fetching.rowCount)throw new OperationError('OFE_TICKET_BUSY','A ticket fetch is already running for this customer. Finish or cancel it first.',409);
      }
      if(!request.workflow||request.workflow==='chat'||request.workflow==='research'||request.workflow==='career-chat'||request.workflow==='cfp-research'){
        const conversation=await client.query("SELECT 1 FROM jobs WHERE workspace_id=$1 AND user_id=$2 AND request->>'threadId'=$3 AND kind IN ('assistant','chat','research','career-chat','cfp-research') AND status IN ('queued','running','waiting_approval') LIMIT 1",[repository.principal.workspaceId,repository.principal.user.id,request.threadId]);
        if(conversation.rowCount)throw new OperationError('OFE_THREAD_BUSY','A task is already working in this conversation. Finish it or start a separate conversation.',409);
      }
      const inserted = await client.query(`
        INSERT INTO jobs(workspace_id,id,user_id,kind,status,request) VALUES($1,$2,$3,$5,'queued',$4)
        ON CONFLICT(workspace_id,id) DO NOTHING RETURNING id
      `, [repository.principal.workspaceId, request.runId, repository.principal.user.id, request, request.workflow??'assistant']);
      if (!inserted.rowCount) {
        const existing = await client.query('SELECT request FROM jobs WHERE workspace_id=$1 AND user_id=$2 AND id=$3', [repository.principal.workspaceId, repository.principal.user.id, request.runId]);
        if (!existing.rowCount || !isDeepStrictEqual(existing.rows[0]?.request,JSON.parse(JSON.stringify(request)))) throw new OperationError('OFE_JOB_CONFLICT', 'The task identifier is already in use.', 409);
      }
      if(inserted.rowCount)await new SourcePlanningService(repository).captureWith(client,request);
    });
    this.launch(repository,request);
    return this.get(repository, request.runId);
  }
  private launch(repository:WorkspaceRepository,request:RunRequest){
    const execution=withOperationalContext({logger:repository.database.operationalLog,scope:{workspaceId:repository.principal.workspaceId,userId:repository.principal.user.id},requestId:request.runId,jobId:request.runId},()=>this.execute(repository,request).catch((error:unknown)=>logFailure('Task execution',error)).finally(()=>{this.executions.delete(execution);}));
    this.executions.add(execution);
  }
  private runner(repository:WorkspaceRepository,request:RunRequest):WorkflowRunner{
    const emit=(event:RunEvent)=>this.event(repository,event);
    const approve=(tool:ExposedTool,args:Record<string,unknown>,signal:AbortSignal)=>this.approve(repository,request,tool,args,signal);
    switch(request.workflow){
      case 'source-discover':return new DiscoveryRunner(new DiscoveryService(repository),request,emit,approve);
      case 'meeting-inventory':return new MeetingRunner(new MeetingService(repository),emit);
      case 'career-draft':case 'weekly-impact':return new CareerRunner(new CareerService(repository),request,emit);
      case 'career-gather':return new CareerEvidenceRunner(new CareerEvidenceService(repository),request,emit,approve);
      case 'crm-enrich':case 'mcp-tool':case 'zendesk-tickets':return new IntegrationRunner(new IntegrationWorkflowService(repository),request,emit,approve);
      case 'call-prep':case 'followup-extract':case 'feedback-extract':return new CallRunner(new CallService(repository),request,emit,approve);
      case 'rfi-answer':return new RfiRunner(new RfiService(repository),request,emit);
      case 'followup-refine':case 'style-analyze':return new WritingRunner(new WritingService(repository),request,emit,approve);
      case 'release-summarize':case 'release-refresh':return new ReleaseRunner(new ReleaseService(repository),request,emit);
      case 'vault-sync':return new VaultRunner(new VaultService(repository),emit);
      case 'note-scan':return new NoteIngestionRunner(new NoteIngestionService(repository),request,emit);
      case 'github-work':return new GitHubWorkRunner(new GitHubWorkService(repository),request,emit);
      case 'daily-brief':return new DailyRunner(new DailyService(repository,this),emit);
      case 'native-source':case 'native-action':return new NativeWorkflowRunner(new NativeWorkflowService(repository),request,emit,approve);
      case 'mailbox-scan':return new MailboxRunner(new MailboxService(repository),request,emit);
      case 'chat-scan':return new ChatSourceRunner(new ChatSourceService(repository),request,emit);
      case 'gong-read':return new GongRunner(new GongService(repository),request,emit);
      case 'prep-scout':return new PreparationRunner(new PreparationService(repository,this),emit);
      case 'commercial-read':return new CommercialHistoryRunner(new CommercialHistoryService(repository),request,emit);
      case 'model-capabilities':return new ModelCapabilityRunner(new ModelCapabilityService(repository),request,emit);
      case 'week-analysis':return new CalendarAnalysisRunner(new CalendarAnalysisService(repository),emit);
      case 'calendar-alternate':return new AlternateCalendarRunner(new AlternateCalendarService(repository),request,emit,approve);
      default:return new FieldHarness(repository,new CredentialResolver(repository),emit,{approve});
    }
  }

  private async event(repository: WorkspaceRepository, event: RunEvent) {
    await repository.transaction(async (client) => {
      const approval = event.type === 'approval' ? event : null;
      const result = await client.query(`
        UPDATE jobs SET status=$4,progress=$5,approval=$6,approval_decision=NULL,updated_at=now()
        WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND status IN ('running','waiting_approval') AND cancellation_requested=false AND lease_expires_at>now()
      `, [repository.principal.workspaceId, repository.principal.user.id, event.runId, approval ? 'waiting_approval' : 'running', event.type === 'progress' ? event.message : 'Waiting for tool approval', approval]);
      if (!result.rowCount) throw new OperationError('OFE_CANCELLED', 'Task cancelled.', 409);
      await client.query('INSERT INTO job_events(workspace_id,job_id,user_id,body) VALUES($1,$2,$3,$4)', [repository.principal.workspaceId, event.runId, repository.principal.user.id, event]);
    });
  }
  private async approve(repository:WorkspaceRepository,request:RunRequest,tool:ExposedTool,args:Record<string,unknown>,signal:AbortSignal){
    const callId=randomUUID();
    await this.event(repository,{runId:request.runId,type:'approval',callId,tool:tool.displayName??tool.name,connector:tool.connectorLabel??'External integration',arguments:JSON.stringify(tool.preview?.(args)??args,null,2)});
    const deadline=Date.now()+60_000;
    while(Date.now()<deadline){
      signal.throwIfAborted();
      const decision=await repository.transaction(async(client)=>{
        const row=await client.query("SELECT status,cancellation_requested,approval_decision FROM jobs WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND approval->>'callId'=$4 AND lease_expires_at>now() FOR UPDATE",[repository.principal.workspaceId,repository.principal.user.id,request.runId,callId]);
        if(!row.rowCount||row.rows[0]?.cancellation_requested||!['running','waiting_approval'].includes(row.rows[0]?.status))throw new OperationError('OFE_CANCELLED','Task cancelled while waiting for approval.',409);
        const value=row.rows[0]?.approval_decision;
        if(typeof value==='boolean')await client.query("UPDATE jobs SET status='running',approval=NULL,approval_decision=NULL,updated_at=now() WHERE workspace_id=$1 AND user_id=$2 AND id=$3",[repository.principal.workspaceId,repository.principal.user.id,request.runId]);
        return value;
      });
      if(decision===true)return;
      if(decision===false)throw new OperationError('OFE_TOOL_DENIED','Tool access was denied. No completed result was saved.',403);
      await delay(250,undefined,{signal});
    }
    throw new OperationError('OFE_APPROVAL_TIMEOUT','The tool approval expired. Start the task again when ready to review it.',409);
  }
  private async execute(repository: WorkspaceRepository, request: RunRequest) {
    const key = this.key(repository, request.runId);
    if (this.running.has(key) || this.shuttingDown) return;
    const leaseOwner = randomUUID();
    const claimed = await repository.transaction(async (client) => {
      const result = await client.query(`
        UPDATE jobs SET status='running',lease_owner=$4,lease_expires_at=now()+interval '45 seconds',updated_at=now()
        WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND status='queued' AND cancellation_requested=false RETURNING id
      `, [repository.principal.workspaceId, repository.principal.user.id, request.runId, leaseOwner]);
      return Boolean(result.rowCount);
    });
    if (!claimed) return;
    if(this.shuttingDown){
      await repository.transaction((client)=>client.query("UPDATE jobs SET status='cancelled',cancellation_requested=true,lease_owner=NULL,lease_expires_at=NULL,progress='Server stopped before execution',updated_at=now() WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND lease_owner=$4",[repository.principal.workspaceId,repository.principal.user.id,request.runId,leaseOwner]));
      return;
    }
    const harness=this.runner(repository,request);
    this.running.set(key, { repository, harness });
    let ticking:Promise<void>|undefined;
    const heartbeat = setInterval(() => {
      if (ticking) return;
      ticking=repository.transaction(async (client) => {
        const result = await client.query(`
          UPDATE jobs SET lease_expires_at=now()+interval '45 seconds'
          WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND lease_owner=$4 AND status IN ('running','waiting_approval') AND lease_expires_at>now()
          RETURNING cancellation_requested,approval,approval_decision
        `, [repository.principal.workspaceId, repository.principal.user.id, request.runId, leaseOwner]);
        if (!result.rowCount || result.rows[0]?.cancellation_requested) { harness.cancelAll(); return; }
      }).catch((error: unknown) => { logFailure('Task lease', error); harness.cancelAll(); }).finally(() => { ticking=undefined; });
    }, 1000);
    heartbeat.unref();
    let failure: AppError | undefined;
    try { await harness.run(request); }
    catch (error) { failure = appError(error);if(!['OFE_CANCELLED','OFE_TOOL_DENIED'].includes(failure.code))logFailure('Task execution',error,'job.failed'); }
    finally { clearInterval(heartbeat);await ticking; }
    try{const children=await repository.transaction(async (client) => {
      const cancelled = failure?.code === 'OFE_CANCELLED' || failure?.code === 'OFE_TOOL_DENIED';
      await client.query(`
        UPDATE jobs SET status=CASE WHEN status='completed' THEN status ELSE $5 END,
          error=CASE WHEN status='completed' THEN error ELSE $6::jsonb END,
          progress=CASE WHEN status='completed' THEN progress ELSE $7 END,
          approval=NULL,approval_decision=NULL,lease_owner=NULL,lease_expires_at=NULL,updated_at=now()
        WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND lease_owner=$4
      `, [repository.principal.workspaceId, repository.principal.user.id, request.runId, leaseOwner, failure ? cancelled ? 'cancelled' : 'failed' : 'completed', failure ?? null, failure ? failure.message : 'Completed']);
      return failure?new SourceAdmissionService(repository,this).cancelForParentWith(client,request.runId):[];
    });for(const child of children)this.notifyCancellation(repository,child);if(failure)await new NotificationService(repository).add({code:failure.code,message:failure.message,level:'error',view:'runs'});}finally{this.running.delete(key);}
  }

  notifyCancellation(repository:WorkspaceRepository,id:string){
    this.running.get(this.key(repository,id))?.harness.cancelAll();
  }
  async cancel(repository: WorkspaceRepository, id: string) {
    const job = await this.get(repository, id);
    if (!['queued','running','waiting_approval'].includes(job.status)) throw new OperationError('OFE_NOT_RUNNING', 'This task has already finished.', 409);
    const children=await repository.transaction(async (client) => {
      await client.query(`
        UPDATE jobs SET cancellation_requested=true,status=CASE WHEN status='queued' THEN 'cancelled' ELSE status END,updated_at=now()
        WHERE workspace_id=$1 AND user_id=$2 AND id=$3
      `, [repository.principal.workspaceId, repository.principal.user.id, id]);
      return new SourceAdmissionService(repository,this).cancelForParentWith(client,id);
    });
    this.notifyCancellation(repository,id);
    for(const child of children)this.notifyCancellation(repository,child);
  }
  async decide(repository: WorkspaceRepository, id: string, callId: string, approved: boolean) {
    await repository.transaction(async (client) => {
      const result = await client.query(`
        UPDATE jobs SET approval_decision=$5,updated_at=now()
        WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND status='waiting_approval' AND approval->>'callId'=$4 AND approval_decision IS NULL AND cancellation_requested=false AND lease_expires_at>now()
      `, [repository.principal.workspaceId, repository.principal.user.id, id, callId, approved]);
      if (!result.rowCount) throw new OperationError('OFE_APPROVAL_STALE', 'This approval expired or was already decided.', 409);
      await client.query("INSERT INTO audit_events(workspace_id,user_id,action,target_id,metadata) VALUES($1,$2,$3,$4,$5)", [repository.principal.workspaceId, repository.principal.user.id, approved ? 'tool.approved' : 'tool.denied', id, { callId }]);
    });
  }
  async reconcile(repository: WorkspaceRepository,resumeQueued=true) {
    const cancelled=await repository.transaction(async (client) => {
      const interrupted=await client.query(`
        UPDATE jobs SET status='failed',error=$3,progress='Interrupted server task; review external effects before retrying.',approval=NULL,lease_owner=NULL,lease_expires_at=NULL,updated_at=now()
        WHERE workspace_id=$1 AND user_id=$2 AND status IN ('running','waiting_approval') AND lease_expires_at < now()
        RETURNING id
      `, [repository.principal.workspaceId, repository.principal.user.id, { code: 'OFE_JOB_INTERRUPTED', message: 'The server task was interrupted. Check any approved external effects before retrying; it was not automatically replayed.' }]);
      const parents=(await client.query("SELECT j.id FROM jobs j WHERE j.workspace_id=$1 AND j.user_id=$2 AND j.status IN ('failed','cancelled') AND EXISTS(SELECT 1 FROM source_admission_batches b JOIN source_admission_entries e ON e.workspace_id=b.workspace_id AND e.user_id=b.user_id AND e.batch_id=b.id JOIN task_schedules s ON s.workspace_id=e.workspace_id AND s.user_id=e.user_id AND s.id=e.schedule_id LEFT JOIN jobs c ON c.workspace_id=s.workspace_id AND c.user_id=s.user_id AND c.id=s.last_job_id WHERE b.workspace_id=j.workspace_id AND b.user_id=j.user_id AND b.parent_job_id=j.id AND b.status<>'cancelled' AND (s.is_enabled OR s.pending_request IS NOT NULL OR c.status IN ('queued','running','waiting_approval'))) FOR UPDATE OF j",[repository.principal.workspaceId,repository.principal.user.id])).rows,children:string[]=[];
      for(const parent of parents)children.push(...await new SourceAdmissionService(repository,this).cancelForParentWith(client,z.uuid().parse(parent.id)));
      return{children,interrupted:interrupted.rowCount??0};
    });
    for(const id of cancelled.children)this.notifyCancellation(repository,id);
    if(resumeQueued)for (const job of await this.list(repository)) if (job.status === 'queued') this.launch(repository,job.request);
    return{interrupted:cancelled.interrupted};
  }
  invalidate(repository: WorkspaceRepository, kind: 'record' | 'provider' | 'connector', id: string) {
    for (const running of this.running.values()) {
      if (running.repository.principal.workspaceId !== repository.principal.workspaceId) continue;
      if (kind !== 'record' && running.repository.principal.user.id !== repository.principal.user.id) continue;
      if (kind === 'record') running.harness.invalidateRecord(id);
      else if (kind === 'provider') running.harness.invalidateProvider(id);
      else running.harness.invalidateConnector(id);
    }
  }
  async shutdown(drain=false) {
    this.shuttingDown = true;
    for (const running of this.running.values()) running.harness.cancelAll();
    const deadline = Date.now() + 10_000;
    while (this.executions.size && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 50));
    if(drain)await Promise.allSettled([...this.executions]);
  }
}
