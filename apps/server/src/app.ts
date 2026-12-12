import express, { type Request, type Response } from 'express';
import helmet from 'helmet';
import { parseCookie } from 'cookie';
import { randomUUID, createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import {fileURLToPath} from 'node:url';
import { z } from 'zod';
import {
  connectorSaveSchema, idSchema, mutationSchema, providerSaveSchema, connectorDirectory,
  type Result,
} from '@ofe/contracts';
import type { ServerConfig } from './config.js';
import { Database,requireWrite } from './database.js';
import { SecretBox, tokenHash } from './cryptography.js';
import { AuthService, type AuthenticatedSession } from './auth.js';
import { OidcService } from './oidc.js';
import { WorkspaceRepository } from './repository.js';
import { CredentialResolver } from './credentials.js';
import { appError, logFailure, OperationError } from './errors.js';
import { discoverTools } from './connectors.js';
import { listModels } from './providers.js';
import {ModelCapabilityService} from './model-capabilities.js';
import { beginMcpAuthorization, finishMcpAuthorization } from './mcp-oauth.js';
import { JobService } from './jobs.js';
import { CareerService } from './career.js';
import { CatalogService } from './catalog.js';
import {CompanyService} from './company.js';
import {DemoWorkspaceService} from './demo-workspaces.js';
import {assertDemoRequest} from './demo-policy.js';
import {IntegrationWorkflowService} from './integration-workflows.js';
import {CallService} from './calls.js';
import {VaultService} from './vault.js';
import {ReleaseService} from './releases.js';
import {CalendarService} from './calendars.js';
import {ReminderService,ScheduleService,Scheduler} from './reminders.js';
import {RfiService} from './rfi.js';
import {MemoryService} from './memory.js';
import {CustomizationService} from './customization.js';
import {EventService} from './events.js';
import {memoryPurposeSchema,APP_VERSION} from '@ofe/contracts/domain';
import {TicketService} from './tickets.js';
import {DemoService} from './demos.js';
import {DiscoveryService} from './discovery.js';
import {CustomerDataService} from './customer-data.js';
import {MeetingService} from './meetings.js';
import {ExperienceService,NotificationService} from './experience.js';
import {WritingService} from './writing.js';
import {AppHelpService} from './app-help.js';
import {CompetitorService} from './competitors.js';
import {DailyService} from './daily.js';
import {CareerFileService} from './career-files.js';
import {CareerCatchUpService} from './career-catchup.js';
import {NativeWorkflowService} from './native-workflows.js';
import {MailboxService} from './mailboxes.js';
import {MailboxDraftService} from './mailbox-drafts.js';
import {CalendarResponseService} from './calendar-responses.js';
import {CalendarAnalysisService} from './calendar-analysis.js';
import {AlternateCalendarService} from './alternate-calendars.js';
import {PortabilityService} from './portability.js';
import {CareerEvidenceService} from './career-evidence.js';
import {NoteIngestionService} from './note-ingestion.js';
import {GitHubWorkService} from './github-work.js';
import {ChatSourceService} from './chats.js';
import {SourceAdmissionService} from './source-admission.js';
import {GongService} from './gong.js';
import {IncidentService} from './incidents.js';
import {GenerationService} from './generation.js';
import {PreparationService} from './preparation.js';
import {CommercialHistoryService} from './commercial-history.js';
import {ReturnSourceService} from './return-sources.js';
import {SourcePlanningService} from './source-planning.js';
import {OfflineSnapshotService} from './offline.js';
import {ProtectedStorage} from './protected-storage.js';
import {OperationalLog,OperationalLogError,withOperationalContext,type OperationalContext} from '../../../packages/platform/src/operational-log.js';

export function webClientRouter(directory:string){
  const router=express.Router();
  router.use(express.static(directory,{index:false,maxAge:0}));
  router.get('/{*path}',(_request,response)=>{response.sendFile('index.html',{root:directory});});
  return router;
}
export async function createApplication(config: ServerConfig, database = new Database(config.DATABASE_URL)) {
  const logs=new OperationalLog(config.logDirectory,'server',config.logOptions);
  const secrets = new SecretBox(config.OFE_MASTER_KEY);
  const auth = new AuthService(database, secrets, config);
  const storage=new ProtectedStorage();
  let loggingStarted=false,loggingAttempted=false;
  try{
    await database.assertRuntimeRole();await database.acquireRuntimeFence();await storage.initialize(database,config);database.storageAdmission=()=>storage.assert();
    loggingAttempted=true;await logs.initialize();loggingStarted=true;database.operationalLog=logs;await logs.record({event:'runtime.started',level:'info',code:'OFE_RUNTIME_START',category:'Runtime'});
    await auth.initialize();
  }catch(error){
    if(loggingStarted){withOperationalContext({logger:logs},()=>logFailure('Server initialization',error,'runtime.failed'));await logs.flush();}else console.error(loggingAttempted?'[OFE_LOG_STARTUP] Log initialization failed; existing history and any coordination files were preserved.':'[OFE_STORAGE_STARTUP] Runtime/storage admission failed before logging or business-file initialization.');
    try{await database.close();}catch(cleanupError){if(loggingStarted){withOperationalContext({logger:logs},()=>logFailure('Failed startup database cleanup',cleanupError));await logs.flush();}else console.error('[OFE_DATABASE_CLEANUP] Failed startup database cleanup did not complete.');}
    try{await logs.close();}catch{console.error('[OFE_LOG_SHUTDOWN] The failed-startup log writer could not be fully released. Inspect private coordination metadata before retrying.');}
    throw error;
  }
  const oidc = new OidcService(auth);
  const jobs = new JobService();
  const scheduler=new Scheduler(auth,jobs);
  if(config.NODE_ENV!=='test')scheduler.start();
  const app = express();
  let draining=false;
  const inFlight=new Set<Promise<unknown>>();
  const closeStreams=new Set<()=>void>();
  const operationalScopes=new WeakMap<Request,OperationalContext>();
  const refuseDraining=(response:Response)=>{
    if(response.destroyed||response.writableEnded)return;
    const requestId=String(response.getHeader('X-Request-Id')??randomUUID());
    response.status(503).set({'Cache-Control':'no-store','X-Request-Id':requestId}).json({ok:false,error:{code:'OFE_SERVER_DRAINING',message:'The server is draining for trusted maintenance. Retry after it restarts.',requestId}});
  };
  app.disable('x-powered-by');
  if (config.OFE_TRUST_PROXY === '1') app.set('trust proxy', 1);
  app.use((_request,response,next)=>{
    if(draining){refuseDraining(response);return;}
    void database.assertAdmission().then(()=>{if(draining)refuseDraining(response);else next();},error=>{if(draining)refuseDraining(response);else next(error);});
  });
  app.use(helmet({
    contentSecurityPolicy: { directives: {
      defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'"],
      imgSrc: ["'self'", 'data:'], connectSrc: ["'self'"], objectSrc: ["'none'"],
      baseUri: ["'none'"], frameAncestors: ["'none'"], formAction: ["'self'"],
      upgradeInsecureRequests: config.secureCookies ? [] : null,
    } },
    strictTransportSecurity: config.secureCookies ? undefined : false,
  }));
  app.use('/api', (request, response, next) => {
    response.setHeader('Cache-Control', 'no-store');
    response.locals.requestId = randomUUID();
    response.setHeader('X-Request-Id', response.locals.requestId);
    operationalScopes.set(request,{logger:logs,requestId:response.locals.requestId});
    next();
  });
  app.use('/api/v1/rfi/imports',express.json({limit:'12mb',strict:true}));
  app.use('/api/v1/customers/imports',express.json({limit:'12mb',strict:true}));
  app.use(express.json({ limit: '1mb', strict: true }));
  const cookiePrefix=config.NODE_ENV==='development'?'ofe_dev':'ofe';
  const sessionCookie = `${config.secureCookies?'__Host-':''}${cookiePrefix}_session`;
  const oauthCookie = `${config.secureCookies?'__Host-':''}${cookiePrefix}_oauth`;
  const oidcCookie = `${config.secureCookies?'__Host-':''}${cookiePrefix}_oidc`;
  const cookieOptions = { httpOnly: true, secure: config.secureCookies, sameSite: 'lax' as const, path: '/' };
  const cookies = (request: Request) => parseCookie(request.headers.cookie ?? '');
  const authenticated = (request: Request,allowPasswordChange=false) => auth.authenticate(cookies(request)[sessionCookie],allowPasswordChange);
  function verifyOrigin(request: Request) {
    const origin = request.get('origin');
    const allowed = [config.publicOrigin, ...(config.NODE_ENV === 'development' ? ['http://127.0.0.1:5173'] : [])];
    if (!origin || !allowed.includes(origin)) throw new OperationError('OFE_ORIGIN', 'This request did not originate from the configured app.', 403);
    if (!request.is('application/json')) throw new OperationError('OFE_CONTENT_TYPE', 'Use an application/json request.', 415);
  }
  async function mutationSession(request: Request,allowPasswordChange=false) {
    verifyOrigin(request);
    const session = await authenticated(request,allowPasswordChange);
    auth.validateCsrf(session, request.get('x-ofe-csrf'));
    return session;
  }
  async function repository(request: Request, write = false) {
    const session = write ? await mutationSession(request) : await authenticated(request);
    const workspaceId = request.get('x-ofe-workspace') ?? request.query.workspace;
    const principal = await auth.principal(session, idSchema.parse(workspaceId));
    if(principal.demo){
      const generation=request.get('x-ofe-demo-generation')??request.query.demoGeneration;
      if(generation!==undefined&&z.coerce.number().int().positive().parse(generation)!==principal.demo.generation)throw new OperationError('OFE_DEMO_CHANGED','The demo was reset in another client. Reload the demo workspace before continuing.',409);
      assertDemoRequest(request.method,z.string().parse(request.route.path));
    }
    const context=operationalScopes.get(request);if(context)context.scope={userId:principal.user.id,workspaceId:principal.workspaceId};
    return new WorkspaceRepository(database, principal, secrets, config);
  }
  const state = async (repo: WorkspaceRepository) => ({ ...await repo.state(), jobs: await jobs.list(repo) });
  async function mailboxSchedule(repo:WorkspaceRepository,id:string){
    const connection=await new MailboxService(repo).connection(id);
    if(!connection.settings.automatic||!connection.connected)throw new OperationError('OFE_MAILBOX_SCHEDULE','Enable automatic native reads and connect this mailbox before scheduling it.',409);
    const current=await repo.transaction(async client=>(await client.query('SELECT request FROM task_schedules WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[repo.principal.workspaceId,repo.principal.user.id,id])).rows[0]);
    if(current&&current.request.mailbox?.connectionId!==id)throw new OperationError('OFE_MAILBOX_SCHEDULE','This native source schedule identity belongs to another workflow.',409);
    return new ScheduleService(repo,jobs).save({id,name:`Native mailbox: ${connection.label}`,intervalMinutes:connection.settings.intervalMinutes,startDelayMinutes:0,enabled:true,request:{runId:randomUUID(),threadId:randomUUID(),prompt:'Scan the explicitly authorized native self mailbox under its saved bounded source policy. Never send mail.',connectorIds:[],workflow:'mailbox-scan',mailbox:{connectionId:id,expectedVersion:connection.version}}});
  }
  async function chatSchedule(repo:WorkspaceRepository,id:string){
    const connection=await new ChatSourceService(repo).connection(id);
    if(!connection.settings.automatic||!connection.connected)throw new OperationError('OFE_CHAT_SCHEDULE','Explicitly enable automatic native reads and connect this chat source before scheduling it.',409);
    const current=await repo.transaction(async client=>(await client.query('SELECT request FROM task_schedules WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[repo.principal.workspaceId,repo.principal.user.id,id])).rows[0]);
    if(current&&current.request.chatSource?.connectionId!==id)throw new OperationError('OFE_CHAT_SCHEDULE','The native chat schedule identity belongs to another workflow.',409);
    return new ScheduleService(repo,jobs).save({id,name:`Native chat: ${connection.label}`,intervalMinutes:connection.settings.intervalMinutes,startDelayMinutes:0,enabled:true,request:{runId:randomUUID(),threadId:randomUUID(),prompt:'Acquire bounded original self-recipient chat requests under the explicit native source policy. Never send messages.',connectorIds:[],workflow:'chat-scan',chatSource:{connectionId:id,sourceGeneration:connection.incarnation,expectedVersion:connection.version}}});
  }
  async function gongSchedule(repo:WorkspaceRepository,id:string){
    const source=(await new GongService(repo).list()).sources.find(source=>source.id===id);
    if(!source?.settings.automaticScout)throw new OperationError('OFE_GONG_SCHEDULE','Explicitly enable this native source scout before scheduling it.',409);
    const existing=await repo.transaction(async client=>(await client.query('SELECT request FROM task_schedules WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[repo.principal.workspaceId,repo.principal.user.id,id])).rows[0]);
    if(existing&&existing.request.gong?.sourceId!==id)throw new OperationError('OFE_GONG_SCHEDULE','This native source schedule identity belongs to another workflow.',409);
    return new ScheduleService(repo,jobs).save({id,name:`Native transcript scout: ${source.label}`,intervalMinutes:source.settings.intervalMinutes,startDelayMinutes:0,enabled:true,request:{runId:randomUUID(),threadId:randomUUID(),prompt:'Scout only bounded owned saved meetings with unique native customer/identity/attendance proof.',connectorIds:[],workflow:'gong-read',gong:{sourceId:id,sourceGeneration:source.incarnation,expectedVersion:source.version,mode:'scout',importTranscript:false}}});
  }
  function json<T>(response: Response, value: T, status = 200) { return response.status(status).json({ ok: true, value } satisfies Result<T>); }
  function route(method: 'get' | 'post' | 'put' | 'patch' | 'delete', path: string, handler: (request: Request, response: Response) => Promise<unknown>) {
    app[method](path, (request, response, next) => { withOperationalContext(operationalScopes.get(request)??{logger:logs},()=>{const task=handler(request,response).catch(next).finally(()=>{inFlight.delete(task);});inFlight.add(task);}); });
  }

  route('get', '/api/v1/health', async (_request, response) => {
    await database.pool.query('SELECT 1');
    return json(response, { status: 'ready' });
  });
  route('get', '/api/v1/auth/options', async (_request, response) => json(response, { password: true, oidc: oidc.enabled,...await auth.loginOptions() }));
  route('get', '/api/v1/auth/session', async (request, response) => json(response, await auth.sessionData(await authenticated(request,true))));
  route('post','/api/v1/auth/password/changes',async(request,response)=>{
    const session=await mutationSession(request,true),workspaceId=request.get('x-ofe-workspace');
    if(workspaceId){
      const membership=(await auth.sessionData(session)).workspaces.find(workspace=>workspace.id===workspaceId);
      if(!membership)throw new OperationError('OFE_NOT_FOUND','Workspace not found.',404);
      if(membership.demo)throw new OperationError('OFE_DEMO_PRIVATE','Change account passwords outside the demo workspace.',403);
    }
    const result=await auth.changePassword(session,request.body,request.ip??'unknown');
    response.cookie(sessionCookie,result.token,{...cookieOptions,maxAge:7*86400_000});
    return json(response,result.session);
  });
  route('post','/api/v1/demo-workspaces',async(request,response)=>{
    const result=await new DemoWorkspaceService(auth).create(await mutationSession(request),request.body);
    return json(response,result.value,result.created?201:200);
  });
  route('post','/api/v1/demo-workspaces/:id/resets',async(request,response)=>{
    return json(response,await new DemoWorkspaceService(auth).reset(await mutationSession(request),idSchema.parse(request.params.id),request.body));
  });
  route('post', '/api/v1/auth/login', async (request, response) => {
    verifyOrigin(request);
    const result = await auth.login(request.body, request.ip ?? 'unknown');
    response.cookie(sessionCookie, result.token, { ...cookieOptions, maxAge: 7 * 86400_000 });
    return json(response, result.session);
  });
  route('post', '/api/v1/auth/logout', async (request, response) => {
    const session = await mutationSession(request,true);
    await auth.logout(session);
    response.clearCookie(sessionCookie, cookieOptions);
    return json(response, null);
  });
  route('post', '/api/v1/auth/invitations/accept', async (request, response) => {
    verifyOrigin(request);
    const result = await auth.acceptInvitation(request.body);
    response.cookie(sessionCookie, result.token, { ...cookieOptions, maxAge: 7 * 86400_000 });
    return json(response, result.session, 201);
  });
  route('post', '/api/v1/auth/invitations/join', async (request, response) => {
    const session = await mutationSession(request);
    return json(response, await auth.joinInvitation(session, z.object({ token: z.string().min(32).max(200) }).parse(request.body).token));
  });
  route('post', '/api/v1/invitations', async (request, response) => json(response, await auth.invite((await repository(request, true)).principal, request.body), 201));
  route('post', '/api/v1/auth/oidc/authorizations', async (request, response) => {
    verifyOrigin(request);
    if(request.get('x-ofe-workspace'))await repository(request,true);
    const input = z.object({ invitation: z.string().min(32).max(200).optional(), link: z.boolean().optional() }).strict().parse(request.body);
    let session: AuthenticatedSession | undefined;
    if (input.link) session = await mutationSession(request);
    const result = await oidc.start(input.invitation, session);
    response.cookie(oidcCookie, result.browserToken, { ...cookieOptions, maxAge: 600_000 });
    return json(response, { url: result.url });
  });
  route('get', '/api/v1/auth/oidc/callback', async (request, response) => {
    let session: AuthenticatedSession | undefined;
    if (cookies(request)[sessionCookie]) session = await authenticated(request);
    const result = await oidc.callback(new URL(request.originalUrl, config.publicOrigin), cookies(request)[oidcCookie], session);
    response.clearCookie(oidcCookie, cookieOptions);
    response.cookie(sessionCookie, result.token, { ...cookieOptions, maxAge: 7 * 86400_000 });
    const destination=new URL('/',config.publicOrigin);
    if(result.joinedWorkspaceId)destination.searchParams.set('workspace',result.joinedWorkspaceId);
    return response.redirect(303,destination.toString());
  });

  route('get', '/api/v1/state', async (request, response) => {
    const repo = await repository(request);
    await jobs.reconcile(repo);
    if(repo.principal.role!=='viewer')await new CatalogService(repo).rollover();
    return json(response, await state(repo));
  });
  route('get','/api/v1/operations',async(request,response)=>{
    const repo=await repository(request);const ownJobs=await jobs.list(repo);
    return json(response,{application:'Open Field Engineer',version:APP_VERSION,architecture:'client/server',generatedAt:new Date().toISOString(),node:process.version,credentialStorage:'Server AES-256-GCM',database:'PostgreSQL / row-level workspace isolation',jobs:ownJobs.reduce<Record<string,number>>((counts,job)=>({...counts,[job.status]:(counts[job.status]??0)+1}),{}),runtime:logs.runtime(),logging:logs.health(),storage:storage.status(),recovery:['Use a request ID to correlate only your own scoped operational metadata.','Inspect durable task outcomes before retrying an external action.','Reconcile only expired/interrupted work; recovery never replays running effects.','Whole-state encrypted backup/restore belongs to the separately authenticated local operator console, never ordinary workspace HTTP.','Ask the trusted operator to repair private log/data storage or database admission if unavailable.'],coverage:'Counts cover this user most recent 100 tasks. No credentials, source text, customer records, environment values or endpoint configuration are included.'});
  });
  route('get','/api/v1/offline-snapshot',async(request,response)=>{
    const input=z.object({accountId:z.uuid().optional(),documentIds:z.string().max(800).optional()}).strict().parse(request.query);
    return json(response,await new OfflineSnapshotService(await repository(request)).capture({accountId:input.accountId,documentIds:input.documentIds?input.documentIds.split(','):[]}));
  });
  route('get','/api/v1/operations/logs',async(request,response)=>{
    const repo=await repository(request),input=z.object({requestId:z.uuid().optional(),limit:z.coerce.number().int().min(1).max(2000).default(2000)}).strict().parse(request.query);
    await repo.transaction(async()=>{});const exported=await logs.read({userId:repo.principal.user.id,workspaceId:repo.principal.workspaceId},input.requestId,input.limit);await repo.transaction(async()=>{});return json(response,exported);
  });
  route('post','/api/v1/operations/recoveries',async(request,response)=>{
    const repo=await repository(request,true);z.object({confirm:z.literal(true)}).strict().parse(request.body);
    requireWrite(repo.principal);
    const logging=await logs.recheck({userId:repo.principal.user.id,workspaceId:repo.principal.workspaceId},response.locals.requestId);
    const reconciled=await jobs.reconcile(repo,false);
    return json(response,{checkedAt:new Date().toISOString(),interrupted:reconciled.interrupted,logging,coverage:'Only expired owned task leases and bounded log integrity/writability were checked. No queued task, provider request or uncertain external action was retried. Server/database/storage restart still requires its trusted operator.'});
  });
  route('get','/api/v1/career',async(request,response)=>json(response,await new CareerService(await repository(request)).list()));
  route('get','/api/v1/career/files',async(request,response)=>json(response,await new CareerFileService(await repository(request)).observed()));
  route('get','/api/v1/career/weekly-queue',async(request,response)=>json(response,await new CareerCatchUpService(await repository(request),jobs).list()));
  route('post','/api/v1/career/weekly-catch-up',async(request,response)=>json(response,await new CareerCatchUpService(await repository(request,true),jobs).enqueue(request.body),202));
  route('get','/api/v1/career/file-history',async(request,response)=>json(response,await new CareerFileService(await repository(request)).history()));
  route('post','/api/v1/career/file-projections',async(request,response)=>json(response,await new CareerService(await repository(request,true)).syncFiles()));
  route('post','/api/v1/career/file-recovery',async(request,response)=>json(response,await new CareerFileService(await repository(request,true)).resolve(request.body)));
  route('get','/api/v1/daily-runs',async(request,response)=>json(response,await new DailyService(await repository(request)).list()));
  route('get','/api/v1/daily-source-options',async(request,response)=>json(response,await new ReturnSourceService(await repository(request),jobs).options()));
  route('post','/api/v1/daily-priority-overrides',async(request,response)=>json(response,await new DailyService(await repository(request,true)).override(request.body)));
  route('post','/api/v1/calls/:id/wrap-up-notes',async(request,response)=>json(response,await new DailyService(await repository(request,true)).backfill(idSchema.parse(request.params.id),request.body)));
  route('get','/api/v1/accounts/:id/competitor-matches',async(request,response)=>json(response,await new CompetitorService(await repository(request)).detect(idSchema.parse(request.params.id))));
  route('post','/api/v1/accounts/:id/competitor-reviews',async(request,response)=>{const repo=await repository(request,true);await new CompetitorService(repo).apply(idSchema.parse(request.params.id),request.body);return json(response,await state(repo));});
  route('get','/api/v1/app-help',async(request,response)=>json(response,await new AppHelpService(await repository(request)).knowledge(z.string().max(200).parse(request.query.q??''))));
  route('get','/api/v1/business-schema',async(request,response)=>json(response,await new AppHelpService(await repository(request)).schema(request.query)));
  route('get','/api/v1/writing/proposals',async(request,response)=>json(response,await new WritingService(await repository(request)).list()));
  route('get','/api/v1/writing/examples',async(request,response)=>json(response,await new WritingService(await repository(request)).examples()));
  route('post','/api/v1/writing/proposals/:id/reviews',async(request,response)=>json(response,await new WritingService(await repository(request,true)).review(idSchema.parse(request.params.id),request.body)));
  route('get','/api/v1/experience',async(request,response)=>json(response,await new ExperienceService(await repository(request)).get()));
  route('put','/api/v1/experience',async(request,response)=>json(response,await new ExperienceService(await repository(request,true)).save(request.body)));
  route('get','/api/v1/notifications',async(request,response)=>json(response,await new NotificationService(await repository(request)).list()));
  route('post','/api/v1/notifications',async(request,response)=>json(response,await new NotificationService(await repository(request,true)).add(request.body),201));
  route('patch','/api/v1/notifications',async(request,response)=>json(response,await new NotificationService(await repository(request,true)).update(request.body)));
  route('get','/api/v1/calls/inventories',async(request,response)=>json(response,await new MeetingService(await repository(request)).list()));
  route('post','/api/v1/calls/inventories/:id/imports',async(request,response)=>{
    const repo=await repository(request,true);await new MeetingService(repo).import(idSchema.parse(request.params.id),request.body);return json(response,await state(repo));
  });
  route('post','/api/v1/customers/imports/headers',async(request,response)=>json(response,await new CustomerDataService(await repository(request,true)).headers(request.body)));
  route('post','/api/v1/customers/imports/previews',async(request,response)=>json(response,await new CustomerDataService(await repository(request,true)).preview(request.body),201));
  route('get','/api/v1/customers/imports',async(request,response)=>json(response,await new CustomerDataService(await repository(request)).previews()));
  route('post','/api/v1/customers/imports/:id/applications',async(request,response)=>{
    const repo=await repository(request,true);await new CustomerDataService(repo).apply(idSchema.parse(request.params.id),request.body);return json(response,await state(repo));
  });
  route('get','/api/v1/customers/exports',async(request,response)=>json(response,await new CustomerDataService(await repository(request)).export(z.enum(['csv','xlsx']).parse(request.query.format))));
  route('get','/api/v1/career/exports/answers',async(request,response)=>json(response,await new CareerService(await repository(request)).exportAnswers(request.query.periodId?z.uuid().parse(request.query.periodId):undefined)));
  route('get','/api/v1/career/attribution',async(request,response)=>json(response,await new CareerService(await repository(request)).attribution()));
  route('get','/api/v1/career/evidence-batches',async(request,response)=>json(response,await new CareerEvidenceService(await repository(request)).list()));
  route('post','/api/v1/career/evidence-batches/:id/reviews',async(request,response)=>json(response,await new CareerEvidenceService(await repository(request,true)).review(idSchema.parse(request.params.id),request.body)));
  route('delete','/api/v1/career/evidence-batches/:id',async(request,response)=>json(response,await new CareerEvidenceService(await repository(request,true)).remove(idSchema.parse(request.params.id),z.object({expectedVersion:z.number().int().positive()}).strict().parse(request.body).expectedVersion)));
  route('get','/api/v1/discovery',async(request,response)=>json(response,await new DiscoveryService(await repository(request)).list()));
  route('get','/api/v1/native-actions',async(request,response)=>json(response,await new NativeWorkflowService(await repository(request)).actions(request.query.accountId?z.uuid().parse(request.query.accountId):undefined)));
  route('get','/api/v1/accounts/:id/issue-plan',async(request,response)=>json(response,await new NativeWorkflowService(await repository(request)).plan(idSchema.parse(request.params.id))));
  route('post','/api/v1/feedback/:id/native-issue-links',async(request,response)=>{const repo=await repository(request,true);await new NativeWorkflowService(repo).linkFeedback(idSchema.parse(request.params.id),request.body);return json(response,await new CallService(repo).feedback());});
  route('post','/api/v1/discovery/profiles',async(request,response)=>json(response,await new DiscoveryService(await repository(request,true)).save(request.body),201));
  route('post','/api/v1/discovery/candidates/:id/reviews',async(request,response)=>json(response,await new DiscoveryService(await repository(request,true)).review(idSchema.parse(request.params.id),request.body)));
  route('get','/api/v1/demos',async(request,response)=>json(response,await new DemoService(await repository(request)).list(request.query)));
  route('post','/api/v1/demos',async(request,response)=>json(response,await new DemoService(await repository(request,true)).save(request.body,'create'),201));
  route('put','/api/v1/demos/:id',async(request,response)=>{
    const id=idSchema.parse(request.params.id);
    if(z.object({id:idSchema}).parse(request.body).id!==id)throw new OperationError('OFE_ID','The URL and demo identifier must match.');
    return json(response,await new DemoService(await repository(request,true)).save(request.body,'update'));
  });
  route('delete','/api/v1/demos/:id',async(request,response)=>{
    const version=z.object({expectedVersion:z.number().int().positive()}).strict().parse(request.body).expectedVersion;
    await new DemoService(await repository(request,true)).remove(idSchema.parse(request.params.id),version);return json(response,null);
  });
  route('get','/api/v1/connectors/:id/tools',async(request,response)=>{
    const repo=await repository(request);const id=idSchema.parse(request.params.id);
    const row=(await repo.configurations()).find(item=>item.id===id&&item.kind==='connector');
    if(!row)throw new OperationError('OFE_NOT_FOUND','Connection not found.',404);
    return json(response,row.discovered_tools);
  });
  route('get','/api/v1/connectors/:id/ticket-tools',async(request,response)=>json(response,await new TicketService(await repository(request)).tools(idSchema.parse(request.params.id))));
  route('get','/api/v1/accounts/:id/tickets',async(request,response)=>json(response,await new TicketService(await repository(request)).get(idSchema.parse(request.params.id))));
  route('put','/api/v1/accounts/:id/ticket-source',async(request,response)=>json(response,await new TicketService(await repository(request,true)).save(idSchema.parse(request.params.id),request.body)));
  route('delete','/api/v1/accounts/:id/ticket-source',async(request,response)=>json(response,await new TicketService(await repository(request,true)).remove(idSchema.parse(request.params.id),request.body)));
  route('get','/api/v1/customization',async(request,response)=>json(response,await new CustomizationService(await repository(request)).get()));
  route('get','/api/v1/workflow-skills',async(request,response)=>json(response,new PortabilityService(await repository(request)).catalog()));
  route('post','/api/v1/workflow-skills/exports',async(request,response)=>json(response,await new PortabilityService(await repository(request,true)).exportSkills(request.body)));
  route('get','/api/v1/private-imports',async(request,response)=>json(response,await new PortabilityService(await repository(request)).list(request.query.format)));
  route('post','/api/v1/private-imports',async(request,response)=>json(response,await new PortabilityService(await repository(request,true)).create(request.body),201));
  route('post','/api/v1/private-imports/:id/reviews',async(request,response)=>json(response,await new PortabilityService(await repository(request,true)).review(idSchema.parse(request.params.id),request.body)));
  route('delete','/api/v1/private-imports/:id',async(request,response)=>json(response,await new PortabilityService(await repository(request,true)).remove(idSchema.parse(request.params.id),z.object({expectedVersion:z.number().int().positive()}).strict().parse(request.body).expectedVersion)));
  route('get','/api/v1/memory/legacy-export',async(request,response)=>json(response,await new PortabilityService(await repository(request)).exportMemory(request.query.purpose)));
  route('put','/api/v1/customization',async(request,response)=>json(response,await new CustomizationService(await repository(request,true)).save(request.body)));
  route('get','/api/v1/memory',async(request,response)=>json(response,await new MemoryService(await repository(request)).list(memoryPurposeSchema.parse(request.query.purpose??'work'),z.string().max(500).parse(request.query.q??''),request.query.accountId?z.uuid().parse(request.query.accountId):undefined,request.query.all==='true',request.query.manage==='true')));
  route('post','/api/v1/memory/exclusions',async(request,response)=>json(response,await new MemoryService(await repository(request,true)).exclude(request.body)));
  route('post','/api/v1/memory',async(request,response)=>json(response,await new MemoryService(await repository(request,true)).save(request.body),201));
  route('patch','/api/v1/memory/:id',async(request,response)=>{
    const data=z.object({expectedVersion:z.number().int().positive(),pinned:z.boolean()}).strict().parse(request.body);
    await new MemoryService(await repository(request,true)).pin(idSchema.parse(request.params.id),data.expectedVersion,data.pinned);return json(response,null);
  });
  route('delete','/api/v1/memory/:id',async(request,response)=>{
    const data=z.object({expectedVersion:z.number().int().positive()}).strict().parse(request.body);
    await new MemoryService(await repository(request,true)).forget(idSchema.parse(request.params.id),data.expectedVersion);return json(response,null);
  });
  route('get','/api/v1/rfi',async(request,response)=>json(response,await new RfiService(await repository(request)).list()));
  route('post','/api/v1/rfi/documents',async(request,response)=>json(response,await new RfiService(await repository(request,true)).saveDocument(request.body),201));
  route('post','/api/v1/rfi/questions',async(request,response)=>json(response,await new RfiService(await repository(request,true)).saveQuestion(request.body),201));
  route('post','/api/v1/rfi/sources',async(request,response)=>json(response,await new RfiService(await repository(request,true)).addSource(request.body),201));
  route('post','/api/v1/rfi/imports',async(request,response)=>json(response,await new RfiService(await repository(request,true)).importFile(request.body),201));
  route('post','/api/v1/rfi/proposals/:id/reviews',async(request,response)=>json(response,await new RfiService(await repository(request,true)).review(idSchema.parse(request.params.id),request.body)));
  route('get','/api/v1/rfi/documents/:id/exports',async(request,response)=>json(response,await new RfiService(await repository(request)).export(idSchema.parse(request.params.id))));
  route('delete','/api/v1/rfi/documents/:id',async(request,response)=>json(response,await new RfiService(await repository(request,true)).remove(idSchema.parse(request.params.id),z.object({expectedVersion:z.number().int().positive()}).parse(request.body).expectedVersion)));
  route('delete','/api/v1/rfi/questions/:id',async(request,response)=>json(response,await new RfiService(await repository(request,true)).removeItem('question',idSchema.parse(request.params.id),z.object({expectedVersion:z.number().int().positive()}).strict().parse(request.body).expectedVersion)));
  route('delete','/api/v1/rfi/sources/:id',async(request,response)=>json(response,await new RfiService(await repository(request,true)).removeItem('source',idSchema.parse(request.params.id),z.object({expectedVersion:z.number().int().positive()}).strict().parse(request.body).expectedVersion)));
  route('post','/api/v1/rfi/documents/:id/reassignments',async(request,response)=>json(response,await new RfiService(await repository(request,true)).reassign(idSchema.parse(request.params.id),request.body)));
  route('get','/api/v1/field-events',async(request,response)=>json(response,await new EventService(await repository(request)).list()));
  route('post','/api/v1/field-events',async(request,response)=>json(response,await new EventService(await repository(request,true)).save(request.body),201));
  route('delete','/api/v1/field-events/:id',async(request,response)=>json(response,await new EventService(await repository(request,true)).remove(idSchema.parse(request.params.id),z.object({expectedVersion:z.number().int().positive()}).parse(request.body).expectedVersion)));
  route('get','/api/v1/analytics',async(request,response)=>json(response,await new EventService(await repository(request)).analytics(request.query)));
  route('get','/api/v1/reminders',async(request,response)=>json(response,await new ReminderService(await repository(request)).list(request.query.closed==='true')));
  route('post','/api/v1/reminders',async(request,response)=>json(response,await new ReminderService(await repository(request,true)).save(request.body),201));
  route('post','/api/v1/reminders/bulk',async(request,response)=>json(response,await new ReminderService(await repository(request,true)).bulk(request.body)));
  route('post','/api/v1/reminders/:id/moves',async(request,response)=>json(response,await new ReminderService(await repository(request,true)).move(idSchema.parse(request.params.id),z.object({direction:z.enum(['up','down'])}).parse(request.body).direction)));
  route('delete','/api/v1/reminders/:id',async(request,response)=>json(response,await new ReminderService(await repository(request,true)).remove(idSchema.parse(request.params.id),z.object({expectedVersion:z.number().int().positive()}).parse(request.body).expectedVersion)));
  route('get','/api/v1/schedules',async(request,response)=>json(response,await new ScheduleService(await repository(request),jobs).list()));
  route('get','/api/v1/source-admissions/catalog',async(request,response)=>json(response,await new SourceAdmissionService(await repository(request),jobs).catalog()));
  route('get','/api/v1/source-admissions',async(request,response)=>json(response,await new SourceAdmissionService(await repository(request),jobs).list()));
  route('post','/api/v1/source-admissions',async(request,response)=>json(response,await new SourceAdmissionService(await repository(request,true),jobs).enqueue(request.body),202));
  route('post','/api/v1/source-admissions/:id/cancellations',async(request,response)=>json(response,await new SourceAdmissionService(await repository(request,true),jobs).cancel(idSchema.parse(request.params.id))));
  route('post','/api/v1/schedules',async(request,response)=>json(response,await new ScheduleService(await repository(request,true),jobs).save(request.body),201));
  route('post','/api/v1/schedules/:id/runs',async(request,response)=>json(response,await new ScheduleService(await repository(request,true),jobs).run(idSchema.parse(request.params.id),true),202));
  route('patch','/api/v1/schedules/:id',async(request,response)=>json(response,await new ScheduleService(await repository(request,true),jobs).enable(idSchema.parse(request.params.id),z.object({enabled:z.boolean()}).strict().parse(request.body).enabled)));
  route('delete','/api/v1/schedules/:id',async(request,response)=>json(response,await new ScheduleService(await repository(request,true),jobs).remove(idSchema.parse(request.params.id))));
  route('post','/api/v1/schedules/:id/moves',async(request,response)=>json(response,await new ScheduleService(await repository(request,true),jobs).move(idSchema.parse(request.params.id),z.object({direction:z.enum(['up','down'])}).strict().parse(request.body).direction)));
  route('get','/api/v1/releases',async(request,response)=>json(response,await new ReleaseService(await repository(request)).list()));
  route('post','/api/v1/releases/sources',async(request,response)=>json(response,await new ReleaseService(await repository(request,true)).saveSource(request.body),201));
  route('post','/api/v1/releases/sources/:id/refreshes',async(request,response)=>json(response,await new ReleaseService(await repository(request,true)).refresh(idSchema.parse(request.params.id))));
  route('patch','/api/v1/releases/:id',async(request,response)=>json(response,await new ReleaseService(await repository(request,true)).metadata(idSchema.parse(request.params.id),request.body)));
  route('post','/api/v1/releases/:id/discovery-clear',async(request,response)=>json(response,await new ReleaseService(await repository(request,true)).clear(idSchema.parse(request.params.id),request.body)));
  route('post','/api/v1/releases/:id/discovery-enable',async(request,response)=>json(response,await new ReleaseService(await repository(request,true)).allowDiscovery(idSchema.parse(request.params.id),request.body)));
  route('post','/api/v1/releases/sources/:id/cache-clear',async(request,response)=>json(response,await new ReleaseService(await repository(request,true)).cacheClear(idSchema.parse(request.params.id),request.body)));
  route('post','/api/v1/releases/discovery-queue',async(request,response)=>{
    const repo=await repository(request,true);
    const input=z.object({releaseIds:z.array(z.uuid()).min(1).max(20)}).strict().parse(request.body);
    const profiles=(await new DiscoveryService(repo).list()).profiles.filter(profile=>profile.releaseId&&input.releaseIds.includes(profile.releaseId)&&['release-contact','service-catalog'].includes(profile.purpose));
    if(!profiles.length)throw new OperationError('OFE_RELEASE_PROFILES','Configure reviewed contact/service-catalog source profiles for the selected releases first.',409);
    const queued:string[]=[];
    const failures:{profileId:string;error:ReturnType<typeof appError>}[]=[];
    for(const profile of profiles){
      try{
        const existing=await repo.transaction(async client=>(await client.query('SELECT request FROM task_schedules WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[repo.principal.workspaceId,repo.principal.user.id,profile.id])).rows[0]);
        if(existing&&existing.request?.discovery?.profileId!==profile.id)throw new OperationError('OFE_RELEASE_QUEUE_CONFLICT','The source queue identity belongs to a different schedule.',409);
        await new ScheduleService(repo,jobs).save({id:profile.id,name:`Release discovery: ${profile.name}`,intervalMinutes:15,enabled:true,runOnce:true,startDelayMinutes:0,request:{runId:randomUUID(),threadId:randomUUID(),prompt:'Discover reviewed release metadata from the saved source.',connectorIds:[profile.connectorId],workflow:'source-discover',discovery:{profileId:profile.id,expectedVersion:profile.version,start:new Date(Date.now()-30*86400_000).toISOString(),end:new Date().toISOString()}}});
        queued.push(profile.id);
      }catch(error){logFailure('Release metadata queue admission',error);failures.push({profileId:profile.id,error:appError(error)});}
    }
    if(!queued.length)throw new OperationError('OFE_RELEASE_QUEUE','No release source could be admitted. Review each saved profile/connection before queueing again.',409);
    const unconfigured=input.releaseIds.filter(id=>!profiles.some(profile=>profile.releaseId===id));
    return json(response,{queuedProfiles:queued,failures,unconfigured,status:failures.length||unconfigured.length?'partial':'queued',coverage:'Separate private one-shot tasks; each source still requires fresh exact approval. Failures remain visible per schedule/task.'},202);
  });
  route('get','/api/v1/calendars/connections',async(request,response)=>json(response,await new CalendarService(await repository(request)).list()));
  route('get','/api/v1/mailboxes',async(request,response)=>json(response,await new MailboxService(await repository(request)).list()));
  route('get','/api/v1/chat-sources',async(request,response)=>json(response,await new ChatSourceService(await repository(request)).list()));
  route('post','/api/v1/chat-sources',async(request,response)=>{
    const repo=await repository(request,true),result=await new ChatSourceService(repo).create(request.body);
    const connection=result.connections.find(connection=>connection.id===result.createdConnectionId);
    if(connection?.connected&&connection.settings.automatic)await chatSchedule(repo,connection.id);
    return json(response,result,201);
  });
  route('put','/api/v1/chat-sources/:id/settings',async(request,response)=>{
    const repo=await repository(request,true),id=idSchema.parse(request.params.id);jobs.invalidate(repo,'connector',id);
    const result=await new ChatSourceService(repo).settings(id,request.body),connection=result.connections.find(connection=>connection.id===id);
    if(connection?.connected&&connection.settings.automatic)await chatSchedule(repo,id);return json(response,result);
  });
  route('post','/api/v1/chat-sources/:id/schedules',async(request,response)=>json(response,await chatSchedule(await repository(request,true),idSchema.parse(request.params.id)),201));
  route('post','/api/v1/chat-sources/:id/disconnections',async(request,response)=>{const repo=await repository(request,true),id=idSchema.parse(request.params.id);jobs.invalidate(repo,'connector',id);return json(response,await new ChatSourceService(repo).disconnect(id));});
  route('delete','/api/v1/chat-sources/:id',async(request,response)=>{const repo=await repository(request,true),id=idSchema.parse(request.params.id);jobs.invalidate(repo,'connector',id);return json(response,await new ChatSourceService(repo).remove(id,request.body));});
  route('post','/api/v1/chat-sources/messages/:id/reviews',async(request,response)=>json(response,await new ChatSourceService(await repository(request,true)).review(idSchema.parse(request.params.id),request.body)));
  route('post','/api/v1/chat-sources/:id/authorizations',async(request,response)=>{
    const session=await mutationSession(request),repo=await repository(request,true),id=idSchema.parse(request.params.id),source=new ChatSourceService(repo);
    if((await source.connection(id)).provider!=='teams')throw new OperationError('OFE_CHAT_AUTH','Slack uses its explicitly selected private API credential, not Microsoft OAuth.',409);
    jobs.invalidate(repo,'connector',id);const result=await source.authorization().authorize(id,session.hash);
    response.cookie(oauthCookie,result.browserToken,{...cookieOptions,maxAge:600_000});return json(response,{url:result.url});
  });
  route('get','/api/v1/chat-sources/oauth/callback',async(request,response)=>{
    const session=await authenticated(request),input=z.object({state:z.string().min(32).max(200),code:z.string().min(1).max(4096)}).parse(request.query),browser=cookies(request)[oauthCookie];
    if(!browser)throw new OperationError('OFE_CHAT_STATE','The native Teams browser state expired. Reconnect its source.');
    const rows=await database.pool.query("DELETE FROM oauth_states WHERE state_hash=$1 AND browser_hash=$2 AND purpose='chat' AND user_id=$3 AND expires_at>now() RETURNING *",[tokenHash(input.state),tokenHash(browser),session.user.id]);
    if(!rows.rowCount)throw new OperationError('OFE_CHAT_STATE','Native chat state expired or was already consumed.');
    const saved=z.object({workspace_id:z.uuid(),owner_id:z.uuid(),encrypted_payload:z.string()}).parse(rows.rows[0]),principal=await auth.principal(session,saved.workspace_id),repo=new WorkspaceRepository(database,principal,secrets,config),source=new ChatSourceService(repo);
    await source.authorization().callback(saved.owner_id,input.state,saved.encrypted_payload,new URL(request.originalUrl,config.publicOrigin),session.hash);
    if((await source.connection(saved.owner_id)).settings.automatic)await chatSchedule(repo,saved.owner_id);
    response.clearCookie(oauthCookie,cookieOptions);return response.redirect(303,`${config.publicOrigin}/?view=discovery&chat=connected`);
  });
  route('post','/api/v1/mailboxes',async(request,response)=>json(response,await new MailboxService(await repository(request,true)).create(request.body),201));
  route('put','/api/v1/mailboxes/:id/settings',async(request,response)=>{
    const repo=await repository(request,true),id=idSchema.parse(request.params.id);jobs.invalidate(repo,'connector',id);
    const result=await new MailboxService(repo).settings(id,request.body),connection=result.connections.find(connection=>connection.id===id);
    if(connection?.settings.automatic&&connection.connected)await mailboxSchedule(repo,id);return json(response,result);
  });
  route('post','/api/v1/mailboxes/:id/schedules',async(request,response)=>json(response,await mailboxSchedule(await repository(request,true),idSchema.parse(request.params.id)),201));
  route('get','/api/v1/mailbox-drafts',async(request,response)=>json(response,await new MailboxDraftService(await repository(request)).list()));
  route('post','/api/v1/mailbox-drafts',async(request,response)=>json(response,await new MailboxDraftService(await repository(request,true)).preview(request.body),201));
  route('post','/api/v1/mailbox-drafts/:id/confirmations',async(request,response)=>json(response,await new MailboxDraftService(await repository(request,true)).confirm(idSchema.parse(request.params.id),request.body)));
  route('post','/api/v1/mailbox-drafts/:id/reconciliations',async(request,response)=>json(response,await new MailboxDraftService(await repository(request,true)).confirm(idSchema.parse(request.params.id),request.body,AbortSignal.timeout(180_000),true)));
  route('post','/api/v1/mailboxes/:id/disconnections',async(request,response)=>{const repo=await repository(request,true),id=idSchema.parse(request.params.id);jobs.invalidate(repo,'connector',id);return json(response,await new MailboxService(repo).disconnect(id));});
  route('post','/api/v1/mailboxes/messages/:id/reviews',async(request,response)=>json(response,await new MailboxService(await repository(request,true)).review(idSchema.parse(request.params.id),request.body)));
  route('post','/api/v1/mailboxes/:id/authorizations',async(request,response)=>{
    const session=await mutationSession(request),repo=await repository(request);
    const id=idSchema.parse(request.params.id);jobs.invalidate(repo,'connector',id);
    const result=await new MailboxService(repo).authorization().authorize(id,session.hash);
    response.cookie(oauthCookie,result.browserToken,{...cookieOptions,maxAge:600_000});return json(response,{url:result.url});
  });
  route('get','/api/v1/mailboxes/oauth/callback',async(request,response)=>{
    const session=await authenticated(request),input=z.object({state:z.string().min(32).max(200),code:z.string().min(1).max(4096)}).parse(request.query);
    const browser=cookies(request)[oauthCookie];if(!browser)throw new OperationError('OFE_MAILBOX_STATE','The native mailbox browser state expired. Reconnect its source.');
    const rows=await database.pool.query("DELETE FROM oauth_states WHERE state_hash=$1 AND browser_hash=$2 AND purpose='mailbox' AND user_id=$3 AND expires_at>now() RETURNING *",[tokenHash(input.state),tokenHash(browser),session.user.id]);
    if(!rows.rowCount)throw new OperationError('OFE_MAILBOX_STATE','Mailbox state expired or was already consumed.');
    const saved=z.object({workspace_id:z.uuid(),owner_id:z.uuid(),encrypted_payload:z.string()}).parse(rows.rows[0]),principal=await auth.principal(session,saved.workspace_id);
    const repo=new WorkspaceRepository(database,principal,secrets,config),mailbox=new MailboxService(repo);
    await mailbox.authorization().callback(saved.owner_id,input.state,saved.encrypted_payload,new URL(request.originalUrl,config.publicOrigin),session.hash);
    if((await mailbox.connection(saved.owner_id)).settings.automatic)await mailboxSchedule(repo,saved.owner_id);
    response.clearCookie(oauthCookie,cookieOptions);return response.redirect(303,`${config.publicOrigin}/?view=discovery&mailbox=connected`);
  });
  route('post','/api/v1/calendars/connections',async(request,response)=>json(response,await new CalendarService(await repository(request,true)).create(request.body),201));
  route('post','/api/v1/calendars/connections/:id/authorizations',async(request,response)=>{
    const session=await mutationSession(request);const repo=await repository(request);
    const result=await new CalendarService(repo).authorize(idSchema.parse(request.params.id),session.hash);
    response.cookie(oauthCookie,result.browserToken,{...cookieOptions,maxAge:600_000});return json(response,{url:result.url});
  });
  route('get','/api/v1/calendars/oauth/callback',async(request,response)=>{
    const session=await authenticated(request);
    const input=z.object({state:z.string().min(32).max(200),code:z.string().min(1).max(4096)}).parse(request.query);
    const browser=cookies(request)[oauthCookie];if(!browser)throw new OperationError('OFE_CALENDAR_STATE','The authorization browser state expired. Reconnect in Work Week.');
    const rows=await database.pool.query("DELETE FROM oauth_states WHERE state_hash=$1 AND browser_hash=$2 AND purpose='calendar' AND user_id=$3 AND expires_at>now() RETURNING *",[tokenHash(input.state),tokenHash(browser),session.user.id]);
    if(!rows.rowCount)throw new OperationError('OFE_CALENDAR_STATE','Calendar state expired or was already consumed.');
    const saved=z.object({workspace_id:z.uuid(),owner_id:z.uuid(),encrypted_payload:z.string()}).parse(rows.rows[0]);
    const principal=await auth.principal(session,saved.workspace_id);
    await new CalendarService(new WorkspaceRepository(database,principal,secrets,config)).callback(saved.owner_id,input.state,saved.encrypted_payload,new URL(request.originalUrl,config.publicOrigin),session.hash);
    response.clearCookie(oauthCookie,cookieOptions);return response.redirect(303,`${config.publicOrigin}/?view=week&calendar=connected`);
  });
  route('post','/api/v1/calendars/connections/:id/disconnections',async(request,response)=>json(response,await new CalendarService(await repository(request,true)).disconnect(idSchema.parse(request.params.id))));
  route('get','/api/v1/calendars/week',async(request,response)=>json(response,await new CalendarService(await repository(request)).week(request.query)));
  route('post','/api/v1/calendars/syncs',async(request,response)=>json(response,await new CalendarService(await repository(request,true)).week(request.body,true)));
  route('post','/api/v1/calendars/corrections',async(request,response)=>json(response,await new CalendarService(await repository(request,true)).correct(request.body)));
  route('post','/api/v1/calendars/actions',async(request,response)=>json(response,await new CalendarService(await repository(request,true)).preview(request.body),201));
  route('get','/api/v1/calendars/actions',async(request,response)=>json(response,await new CalendarService(await repository(request)).actions()));
  route('get','/api/v1/calendars/responses',async(request,response)=>json(response,await new CalendarResponseService(await repository(request)).list()));
  route('get','/api/v1/calendars/analyses',async(request,response)=>json(response,await new CalendarAnalysisService(await repository(request)).list()));
  route('get','/api/v1/calendars/alternates',async(request,response)=>json(response,await new AlternateCalendarService(await repository(request)).list(request.query)));
  route('post','/api/v1/calendars/analyses/:id/acknowledgements',async(request,response)=>json(response,await new CalendarAnalysisService(await repository(request,true)).acknowledge(idSchema.parse(request.params.id),request.body)));
  route('post','/api/v1/calendars/responses',async(request,response)=>json(response,await new CalendarResponseService(await repository(request,true)).preview(request.body),201));
  route('post','/api/v1/calendars/responses/:id/confirmations',async(request,response)=>json(response,await new CalendarResponseService(await repository(request,true)).confirm(idSchema.parse(request.params.id),request.body)));
  route('post','/api/v1/calendars/responses/:id/reconciliations',async(request,response)=>json(response,await new CalendarResponseService(await repository(request,true)).reconcile(idSchema.parse(request.params.id),request.body)));
  route('post','/api/v1/calendars/actions/:id/reconciliations',async(request,response)=>json(response,await new CalendarService(await repository(request,true)).reconcile(idSchema.parse(request.params.id),z.object({outcome:z.enum(['observed-completed','observed-absent'])}).strict().parse(request.body).outcome)));
  route('post','/api/v1/calendars/actions/:id/confirmations',async(request,response)=>json(response,await new CalendarService(await repository(request,true)).confirm(idSchema.parse(request.params.id))));
  route('get','/api/v1/calls/:id/transcripts',async(request,response)=>json(response,await new CallService(await repository(request)).transcripts(idSchema.parse(request.params.id))));
  route('get','/api/v1/calls/:id',async(request,response)=>json(response,await new CallService(await repository(request)).call(idSchema.parse(request.params.id))));
  route('get','/api/v1/gong',async(request,response)=>json(response,await new GongService(await repository(request)).list()));
  route('get','/api/v1/generation-sources',async(request,response)=>json(response,await new GenerationService(await repository(request)).catalog()));
  route('get','/api/v1/preparation-policies',async(request,response)=>json(response,await new PreparationService(await repository(request),jobs).list()));
  route('get','/api/v1/commercial-history',async(request,response)=>json(response,await new CommercialHistoryService(await repository(request)).list()));
  route('post','/api/v1/commercial-history/sources',async(request,response)=>json(response,await new CommercialHistoryService(await repository(request,true)).save(request.body),201));
  route('delete','/api/v1/commercial-history/sources/:id',async(request,response)=>json(response,await new CommercialHistoryService(await repository(request,true)).remove(idSchema.parse(request.params.id),request.body)));
  route('post','/api/v1/preparation-policies',async(request,response)=>json(response,await new PreparationService(await repository(request,true),jobs).save(request.body),201));
  route('delete','/api/v1/preparation-policies/:id',async(request,response)=>json(response,await new PreparationService(await repository(request,true),jobs).remove(idSchema.parse(request.params.id),request.body)));
  route('post','/api/v1/incident-sources',async(request,response)=>json(response,await new IncidentService(await repository(request,true)).save(request.body),201));
  route('delete','/api/v1/incident-sources/:id',async(request,response)=>json(response,await new IncidentService(await repository(request,true)).remove(idSchema.parse(request.params.id),request.body)));
  route('post','/api/v1/gong/sources',async(request,response)=>{
    const repo=await repository(request,true),result=await new GongService(repo).save(request.body),id=z.uuid().parse(request.body.connectorId),source=result.sources.find(source=>source.connectorId===id);
    if(source?.settings.automaticScout)await gongSchedule(repo,source.id);return json(response,result,201);
  });
  route('post','/api/v1/gong/sources/:id/schedules',async(request,response)=>json(response,await gongSchedule(await repository(request,true),idSchema.parse(request.params.id)),201));
  route('delete','/api/v1/gong/sources/:id',async(request,response)=>json(response,await new GongService(await repository(request,true)).remove(idSchema.parse(request.params.id),request.body)));
  route('post','/api/v1/gong/evidence/:id/imports',async(request,response)=>json(response,await new GongService(await repository(request,true)).importEvidence(idSchema.parse(request.params.id),request.body)));
  route('post','/api/v1/calls/:id/transcripts',async(request,response)=>json(response,await new CallService(await repository(request,true)).addTranscript(idSchema.parse(request.params.id),request.body),201));
  route('post','/api/v1/calls/:id/note-scaffolds',async(request,response)=>json(response,await new NoteIngestionService(await repository(request,true)).scaffold(idSchema.parse(request.params.id),request.body),201));
  route('get','/api/v1/follow-ups',async(request,response)=>json(response,await new CallService(await repository(request)).followups()));
  route('patch','/api/v1/follow-ups/:id',async(request,response)=>json(response,await new CallService(await repository(request,true)).saveFollowup(idSchema.parse(request.params.id),request.body)));
  route('get','/api/v1/feedback',async(request,response)=>json(response,await new CallService(await repository(request)).feedback()));
  route('get','/api/v1/feedback/trends',async(request,response)=>json(response,await new CallService(await repository(request)).feedbackTrends()));
  route('get','/api/v1/github-work/sources',async(request,response)=>json(response,await new GitHubWorkService(await repository(request)).sources()));
  route('post','/api/v1/github-work/sources',async(request,response)=>json(response,await new GitHubWorkService(await repository(request,true)).save(request.body),201));
  route('delete','/api/v1/github-work/sources/:id',async(request,response)=>json(response,await new GitHubWorkService(await repository(request,true)).remove(idSchema.parse(request.params.id),z.object({expectedVersion:z.number().int().positive()}).strict().parse(request.body).expectedVersion)));
  route('get','/api/v1/github-work/items',async(request,response)=>json(response,await new GitHubWorkService(await repository(request)).items()));
  route('get','/api/v1/github-work/feedback-checks',async(request,response)=>json(response,await new GitHubWorkService(await repository(request)).checks()));
  route('post','/api/v1/github-work/items/:id/decisions',async(request,response)=>json(response,await new GitHubWorkService(await repository(request,true)).decide(idSchema.parse(request.params.id),request.body)));
  route('post','/api/v1/github-work/feedback-checks/:id/reviews',async(request,response)=>json(response,await new GitHubWorkService(await repository(request,true)).reviewCheck(idSchema.parse(request.params.id),request.body)));
  route('patch','/api/v1/feedback/:id',async(request,response)=>json(response,await new CallService(await repository(request,true)).saveFeedback(idSchema.parse(request.params.id),request.body)));
  route('get','/api/v1/documents',async(request,response)=>json(response,await new VaultService(await repository(request)).list()));
  route('get','/api/v1/documents/:id',async(request,response)=>json(response,await new VaultService(await repository(request)).get(idSchema.parse(request.params.id))));
  route('post','/api/v1/documents',async(request,response)=>json(response,await new VaultService(await repository(request,true)).save(request.body),201));
  route('patch','/api/v1/documents/:id/archive',async(request,response)=>json(response,await new VaultService(await repository(request,true)).archive(idSchema.parse(request.params.id),request.body)));
  route('delete','/api/v1/documents/:id',async(request,response)=>json(response,await new VaultService(await repository(request,true)).remove(idSchema.parse(request.params.id),request.body)));
  route('post','/api/v1/documents/:id/call-links',async(request,response)=>json(response,await new VaultService(await repository(request,true)).attach(idSchema.parse(request.params.id),request.body)));
  route('post','/api/v1/documents/:id/projections',async(request,response)=>{
    const vault=new VaultService(await repository(request,true));await vault.project(idSchema.parse(request.params.id));return json(response,await vault.get(idSchema.parse(request.params.id)));
  });
  route('post','/api/v1/vault/syncs',async(request,response)=>json(response,await new VaultService(await repository(request,true)).sync()));
  route('post','/api/v1/vault/background-sync',async(request,response)=>{
    const repo=await repository(request,true);const input=z.object({enabled:z.boolean()}).strict().parse(request.body);
    const existing=await repo.transaction(async client=>(await client.query('SELECT request FROM task_schedules WHERE workspace_id=$1 AND user_id=$2 AND id=$1',[repo.principal.workspaceId,repo.principal.user.id])).rows[0]);
    if(existing&&existing.request.workflow!=='vault-sync')throw new OperationError('OFE_VAULT_SCHEDULE','The vault schedule identity belongs to another workflow.',409);
    if(!input.enabled&&existing)return json(response,await new ScheduleService(repo,jobs).enable(repo.principal.workspaceId,false));
    if(!input.enabled)return json(response,await new ScheduleService(repo,jobs).list());
    return json(response,await new ScheduleService(repo,jobs).save({id:repo.principal.workspaceId,name:'Workspace Note Vault background sync',intervalMinutes:15,startDelayMinutes:0,enabled:true,request:{runId:randomUUID(),threadId:randomUUID(),prompt:'Synchronize the authorized workspace vault and review source bindings.',connectorIds:[],workflow:'vault-sync'}}));
  });
  route('get','/api/v1/crm/proposals',async(request,response)=>json(response,await new IntegrationWorkflowService(await repository(request)).proposals(request.query.accountId?z.uuid().parse(request.query.accountId):undefined)));
  route('post','/api/v1/crm/proposals/:id/reviews',async(request,response)=>{
    const repo=await repository(request,true);await new IntegrationWorkflowService(repo).review(idSchema.parse(request.params.id),request.body);return json(response,await state(repo));
  });
  route('get','/api/v1/company-configuration',async(request,response)=>json(response,await new CompanyService(await repository(request)).get()));
  route('put','/api/v1/company-configuration',async(request,response)=>{
    const repo=await repository(request,true);await new CompanyService(repo).save(request.body);return json(response,await state(repo));
  });
  route('post','/api/v1/catalog/topics/order',async(request,response)=>{
    const repo=await repository(request,true);await new CatalogService(repo).reorderTopics(request.body);return json(response,await state(repo));
  });
  route('get','/api/v1/catalog',async(request,response)=>json(response,await new CatalogService(await repository(request)).list()));
  route('post','/api/v1/catalog/records',async(request,response)=>{
    const repo=await repository(request,true);await new CatalogService(repo).save(request.body);return json(response,await state(repo),201);
  });
  route('post','/api/v1/catalog/fiscal-years',async(request,response)=>{
    const repo=await repository(request,true);await new CatalogService(repo).createYear(request.body);return json(response,await state(repo),201);
  });
  route('delete','/api/v1/catalog/records/:id',async(request,response)=>{
    const repo=await repository(request,true);const input=z.object({expectedVersion:z.number().int().positive()}).strict().parse(request.body);
    await new CatalogService(repo).remove(idSchema.parse(request.params.id),input.expectedVersion);return json(response,await state(repo));
  });
  route('post','/api/v1/career/records',async(request,response)=>json(response,await new CareerService(await repository(request,true)).save(request.body),201));
  route('post','/api/v1/career/brag/captures',async(request,response)=>json(response,await new CareerService(await repository(request,true)).captureWork(),201));
  route('delete','/api/v1/career/records/:id',async(request,response)=>{
    const repo=await repository(request,true);
    const input=z.object({expectedVersion:z.number().int().positive()}).strict().parse(request.body);
    jobs.invalidate(repo,'record',idSchema.parse(request.params.id));
    return json(response,await new CareerService(repo).remove(idSchema.parse(request.params.id),input.expectedVersion));
  });
  route('post','/api/v1/career/proposals/:id/reviews',async(request,response)=>json(response,await new CareerService(await repository(request,true)).review(idSchema.parse(request.params.id),request.body)));
  route('post', '/api/v1/workspace/mutations', async (request, response) => {
    const repo = await repository(request, true);
    const mutation = mutationSchema.parse(request.body);
    if (mutation.type === 'delete') jobs.invalidate(repo, 'record', mutation.id);
    await repo.mutate(mutation);
    return json(response, await state(repo));
  });
  route('put', '/api/v1/providers/:id', async (request, response) => {
    const repo = await repository(request, true);
    const input = providerSaveSchema.parse(request.body);
    if (input.config.id !== idSchema.parse(request.params.id)) throw new OperationError('OFE_ID', 'The URL and provider identifier must match.');
    jobs.invalidate(repo, 'provider', input.config.id);
    await new CredentialResolver(repo).saveProvider(input);
    return json(response, await state(repo));
  });
  route('delete', '/api/v1/providers/:id', async (request, response) => {
    const repo = await repository(request, true);
    const id = idSchema.parse(request.params.id);
    if (!await repo.getProvider(id)) throw new OperationError('OFE_NOT_FOUND', 'Provider not found.', 404);
    jobs.invalidate(repo, 'provider', id);
    await repo.removeConfig(id);
    return json(response, await state(repo));
  });
  route('get', '/api/v1/providers/:id/models', async (request, response) => {
    const repo = await repository(request);
    const provider = await repo.getProvider(idSchema.parse(request.params.id));
    if (!provider) throw new OperationError('OFE_NOT_FOUND', 'Provider not found.', 404);
    return json(response, await listModels(provider, await new CredentialResolver(repo).providerKey(provider), AbortSignal.timeout(30_000)));
  });
  route('get','/api/v1/providers/:id/model-capabilities',async(request,response)=>json(response,await new ModelCapabilityService(await repository(request)).get(idSchema.parse(request.params.id))));
  route('get', '/api/v1/mcp/presets', async (request, response) => { await authenticated(request); return json(response, connectorDirectory); });
  route('put', '/api/v1/connectors/:id', async (request, response) => {
    const repo = await repository(request, true);
    const input = connectorSaveSchema.parse(request.body);
    if (input.config.id !== idSchema.parse(request.params.id)) throw new OperationError('OFE_ID', 'The URL and connector identifier must match.');
    const target = new URL(input.config.url);
    if (config.NODE_ENV !== 'test' && !repo.principal.user.isPlatformAdmin && ['localhost','127.0.0.1','[::1]'].includes(target.hostname)) throw new OperationError('OFE_MCP_LOCAL', 'Only a platform administrator can configure server-local MCP endpoints.', 403);
    const previous = await repo.getConnector(input.config.id);
    if(['calendar-google','calendar-outlook','mail-google','mail-outlook'].includes(input.config.kind)||previous&&['calendar-google','calendar-outlook','mail-google','mail-outlook'].includes(previous.kind))throw new OperationError('OFE_NATIVE_CONFIG','Manage calendar/mailbox connections in their dedicated native workspaces, not generic MCP settings.');
    jobs.invalidate(repo, 'connector', input.config.id);
    await new CredentialResolver(repo).saveConnector(input);
    return json(response, await state(repo));
  });
  route('delete', '/api/v1/connectors/:id', async (request, response) => {
    const repo = await repository(request, true);
    const id = idSchema.parse(request.params.id);
    if (!await repo.getConnector(id)) throw new OperationError('OFE_NOT_FOUND', 'Connector not found.', 404);
    jobs.invalidate(repo, 'connector', id);
    await repo.removeConfig(id);
    return json(response, await state(repo));
  });
  route('post', '/api/v1/connectors/:id/discoveries', async (request, response) => {
    const repo = await repository(request, true);
    const id = idSchema.parse(request.params.id);
    const connector = await repo.getConnector(id);
    if (!connector) throw new OperationError('OFE_NOT_FOUND', 'Connector not found.', 404);
    const tools = await discoverTools(connector, new CredentialResolver(repo), AbortSignal.timeout(60_000));
    const fingerprint = createHash('sha256').update(JSON.stringify(tools)).digest('hex');
    await repo.saveDiscoveredTools(id, tools, fingerprint,connector);
    return json(response, tools);
  });
  route('post', '/api/v1/connectors/:id/authorizations', async (request, response) => {
    const session = await mutationSession(request);
    const repo = await repository(request);
    const connector = await repo.getConnector(idSchema.parse(request.params.id));
    if (!connector) throw new OperationError('OFE_NOT_FOUND', 'Connector not found.', 404);
    const result = await beginMcpAuthorization(repo, connector, session.hash);
    response.cookie(oauthCookie, result.browserToken, { ...cookieOptions, maxAge: 600_000 });
    return json(response, { url: result.url });
  });
  route('get', '/api/v1/mcp/oauth/callback', async (request, response) => {
    const session = await authenticated(request);
    const input = z.object({ state: z.string().min(32).max(200), code: z.string().min(1).max(4096) }).parse(request.query);
    const browser = cookies(request)[oauthCookie];
    if (!browser) throw new OperationError('OFE_OAUTH_STATE', 'The authorization browser state expired. Reconnect in Settings.');
    const rows = await database.pool.query(`
      DELETE FROM oauth_states WHERE state_hash=$1 AND browser_hash=$2 AND purpose='mcp' AND user_id=$3 AND expires_at>now() RETURNING *
    `, [tokenHash(input.state), tokenHash(browser), session.user.id]);
    if (!rows.rowCount) throw new OperationError('OFE_OAUTH_STATE', 'OAuth state expired or was already consumed. Reconnect in Settings.');
    const saved = z.object({ workspace_id: z.uuid(), owner_id: z.uuid(), encrypted_payload: z.string() }).parse(rows.rows[0]);
    const principal = await auth.principal(session, saved.workspace_id);
    const repo = new WorkspaceRepository(database, principal, secrets, config);
    const connector = await repo.getConnector(saved.owner_id);
    if (!connector) throw new OperationError('OFE_NOT_FOUND', 'The connector was removed during authorization.', 404);
    await finishMcpAuthorization(repo, connector, saved.encrypted_payload, input.state, input.code, session.hash);
    response.clearCookie(oauthCookie, cookieOptions);
    return response.redirect(303, `${config.publicOrigin}/?connection=complete`);
  });
  route('post', '/api/v1/connectors/:id/disconnections', async (request, response) => {
    const repo = await repository(request, true);
    const id = idSchema.parse(request.params.id);
    if (!await repo.getConnector(id)) throw new OperationError('OFE_NOT_FOUND', 'Connector not found.', 404);
    jobs.invalidate(repo, 'connector', id);
    for (const slot of ['oauth-tokens','oauth-client','oauth-discovery']) await repo.saveSecret(id, slot, null);
    return json(response, await state(repo));
  });

  route('post', '/api/v1/jobs', async (request, response) => json(response, await jobs.submit(await repository(request, true), request.body), 202));
  route('get','/api/v1/jobs',async(request,response)=>json(response,await jobs.list(await repository(request))));
  route('get', '/api/v1/jobs/:id', async (request, response) => json(response, await jobs.get(await repository(request), idSchema.parse(request.params.id))));
  route('get','/api/v1/jobs/:id/source-plan',async(request,response)=>json(response,await new SourcePlanningService(await repository(request)).get(idSchema.parse(request.params.id))));
  route('post', '/api/v1/jobs/:id/cancellations', async (request, response) => {
    await jobs.cancel(await repository(request, true), idSchema.parse(request.params.id));
    return json(response, null);
  });
  route('post', '/api/v1/jobs/:id/decisions', async (request, response) => {
    const input = z.object({ callId: idSchema, approved: z.boolean() }).strict().parse(request.body);
    await jobs.decide(await repository(request, true), idSchema.parse(request.params.id), input.callId, input.approved);
    return json(response, null);
  });
  route('get', '/api/v1/events', async (request, response) => {
    const repo = await repository(request);
    if(draining||response.destroyed||response.writableEnded){refuseDraining(response);return;}
    let lastId = z.coerce.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).parse(request.get('last-event-id') ?? request.query.after ?? 0);
    response.status(200).set({ 'Content-Type': 'text/event-stream', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    response.flushHeaders();
    response.write(': connected\n\n');
    let closed = false;
    let polling = false;
    const poll = async () => {
      if (closed || polling) return;
      polling = true;
      try {
        await authenticated(request);
        const rows = await repo.transaction(async (client) => (await client.query('SELECT id::text,body FROM job_events WHERE workspace_id=$1 AND user_id=$2 AND id>$3 ORDER BY id LIMIT 100', [repo.principal.workspaceId, repo.principal.user.id, lastId])).rows);
        for (const row of rows) {
          lastId = z.coerce.number().int().max(Number.MAX_SAFE_INTEGER).parse(row.id);
          if (!closed) response.write(`id: ${lastId}\ndata: ${JSON.stringify(row.body)}\n\n`);
        }
        if (!rows.length && !closed) response.write(': heartbeat\n\n');
      } catch(error) {
        logFailure('Task event stream',error);
        if (!closed) { response.write(`event: ${error instanceof OperationError&&error.code==='OFE_DEMO_CHANGED'?'demo-reset':'disconnected'}\ndata: {}\n\n`); response.end(); }
      } finally { polling = false; }
    };
    const interval = setInterval(() => { const task=poll().finally(()=>{inFlight.delete(task);});inFlight.add(task); }, 1500);
    interval.unref();
    const close=()=>{closed=true;clearInterval(interval);closeStreams.delete(close);if(!response.writableEnded)response.end();};closeStreams.add(close);
    request.once('close',close);
    await poll();
  });
  route('get', '/api/v1/workspace/export', async (request, response) => {
    const repo = await repository(request);
    return json(response, { format: 'open-field-engineer-workspace', schemaVersion: 1, exportedAt: new Date().toISOString(), workspace: await repo.snapshot() });
  });
  route('get', '/api/v1/artifacts/:id/export', async (request, response) => {
    const repo = await repository(request);
    const id = idSchema.parse(request.params.id);
    const artifact = (await repo.snapshot()).artifacts.find((item) => item.id === id);
    if (!artifact) throw new OperationError('OFE_NOT_FOUND', 'Draft not found.', 404);
    return json(response, { title: artifact.title, content: artifact.content });
  });

  app.use('/api', (_request, _response, next) => next(new OperationError('OFE_NOT_FOUND', 'API endpoint not found.', 404)));
  const webDirectory = fileURLToPath(new URL('../../web/dist/', import.meta.url));
  if (existsSync(webDirectory)) {
    app.use(webClientRouter(webDirectory));
  }
  app.use((error: unknown, request: Request, response: Response, next: express.NextFunction) => {
    const parser=z.object({type:z.string()}).safeParse(error);
    const failure=parser.success&&parser.data.type==='entity.parse.failed'
      ?new OperationError('OFE_JSON','The request body must be valid JSON.',400)
      :parser.success&&parser.data.type==='entity.too.large'
        ?new OperationError('OFE_REQUEST_TOO_LARGE','The request exceeds the upload limit for this endpoint. Use a smaller document or narrower source.',413)
        :error;
    withOperationalContext(operationalScopes.get(request)??{logger:logs},()=>logFailure('HTTP request',failure,'http.failed'));
    if (response.headersSent) { next(new OperationError('OFE_STREAM_INTERRUPTED','The response stream was interrupted.',503)); return; }
    const value = appError(failure);
    const status = failure instanceof OperationError||failure instanceof OperationalLogError ? failure.status : failure instanceof z.ZodError ? 400 : 500;
    if (status === 429) response.setHeader('Retry-After', '60');
    response.status(status).json({ ok: false, error: { ...value, requestId: response.locals.requestId } });
  });
  storage.watch(async error=>{draining=true;withOperationalContext({logger:logs},()=>logFailure('Encrypted storage admission',error));await scheduler.stop();await jobs.shutdown();});
  let closing:Promise<void>|undefined;
  return {
    app, auth, oidc, jobs, scheduler, database, config,logs,
    close: () => closing??=(async()=>{draining=true;storage.stop();for(const close of closeStreams)close();try{await scheduler.stop();await jobs.shutdown(true);await Promise.allSettled([...inFlight]);}finally{try{await logs.record({event:'runtime.stopped',level:'info',code:'OFE_RUNTIME_STOP',category:'Runtime'});}finally{try{await logs.close();}finally{await database.close();}}}})(),
  };
}
