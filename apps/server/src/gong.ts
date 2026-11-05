import {createHash,randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {Temporal} from '@js-temporal/polyfill';
import {z} from 'zod';
import type {PoolClient} from 'pg';
import {accountSchema,engagementSchema,connectorConfigSchema,type RunRequest,type RunEvent,type Account,type Engagement} from '@ofe/contracts';
import {gongSettingsSchema,gongSourceSchema,gongEvidenceSchema,gongReadRequestSchema,attendanceEvidenceSchema} from '@ofe/contracts/domain';
import {WorkspaceRepository} from './repository.js';
import {requireWrite} from './database.js';
import {OperationError,appError,logFailure} from './errors.js';
import {nativeApiRead} from './native-api.js';
import {gongUserSchema,gongCallSchema,qualifiedGongAccount,qualifyGongCall,gongTranscript} from './gong-evidence.js';
import {NotificationService} from './experience.js';

const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const contentHash=(value:string)=>createHash('sha256').update(value).digest('hex');
type Context=Awaited<ReturnType<GongService['prepare']>>;
type User=z.infer<typeof gongUserSchema>;
type Native=z.infer<typeof gongCallSchema>;
type Read=(path:string,body?:unknown)=>Promise<unknown>;
const pageSchema=z.object({totalRecords:z.number().int().nonnegative(),currentPageSize:z.number().int().nonnegative(),currentPageNumber:z.number().int().nonnegative(),cursor:z.string().max(2000).optional()});
export class GongService{
  constructor(readonly repository:WorkspaceRepository){}
  private scope(){return[this.repository.principal.workspaceId,this.repository.principal.user.id];}
  private sourceRow(row:Record<string,unknown>){return gongSourceSchema.parse({id:row.id,incarnation:row.incarnation,connectorId:row.connector_id,version:row.version,label:row.label,settings:row.settings,self:row.self_identity??undefined,lastScanAt:row.last_scan_at?new Date(String(row.last_scan_at)).toISOString():undefined});}
  private evidenceRow(row:Record<string,unknown>){return gongEvidenceSchema.parse({...z.record(z.string(),z.unknown()).parse(row.body),id:row.id,sourceId:row.source_id,accountId:row.account_id,callId:row.call_id??undefined,remoteCallId:row.remote_call_id,status:row.status,version:row.version,transcriptId:row.transcript_id??undefined,createdAt:new Date(String(row.created_at)).toISOString()});}
  async sources(){return this.repository.transaction(async client=>(await client.query('SELECT * FROM gong_sources WHERE workspace_id=$1 AND user_id=$2 ORDER BY label,id',this.scope())).rows.map(row=>this.sourceRow(row)));}
  async list(){return this.repository.transaction(async client=>({sources:(await client.query('SELECT * FROM gong_sources WHERE workspace_id=$1 AND user_id=$2 ORDER BY label,id',this.scope())).rows.map(row=>this.sourceRow(row)),evidence:(await client.query('SELECT * FROM native_call_evidence WHERE workspace_id=$1 AND user_id=$2 ORDER BY created_at DESC LIMIT 100',this.scope())).rows.map(row=>this.evidenceRow(row))}));}
  private async configurationWith(client:PoolClient,id:string){
    const raw=(await client.query("SELECT body FROM configurations WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND kind='connector' FOR SHARE",[...this.scope(),id])).rows[0];
    if(!raw)throw new OperationError('OFE_NOT_FOUND','Private Gong API connection not found.',404);
    const config=connectorConfigSchema.parse(raw.body);
    if(config.kind!=='api'||!config.enabled||config.api?.service!=='gong'||!['basic','bearer'].includes(config.api.authentication)||new URL(config.url).pathname.replaceAll('/',''))throw new OperationError('OFE_GONG_CONNECTION','Use your enabled native Gong API base origin with private Basic/access-token credentials. Generic/MCP operations are not substituted.',409);
    const secret=(await client.query("SELECT ciphertext FROM credentials WHERE workspace_id=$1 AND user_id=$2 AND owner_id=$3 AND slot='api-key' FOR SHARE",[...this.scope(),id])).rows[0];
    return{config,configHash:hash(config),credentialHash:hash(secret?.ciphertext??config.keyMode)};
  }
  async save(input:unknown){
    requireWrite(this.repository.principal);
    const data=z.object({id:z.uuid().optional(),connectorId:z.uuid(),label:z.string().trim().min(1).max(200),expectedVersion:z.number().int().nonnegative(),settings:gongSettingsSchema,nativeReadsConfirmed:z.literal(true),attendeeWindowConfirmed:z.boolean().default(false),sharedImportConfirmed:z.boolean().default(false)}).strict().parse(input);
    try{Temporal.Now.zonedDateTimeISO(data.settings.timezone);}catch{throw new OperationError('OFE_TIMEZONE','Choose a valid native-call IANA timezone.');}
    if(!data.settings.hostedOnly&&!data.attendeeWindowConfirmed)throw new OperationError('OFE_GONG_METADATA_SCOPE','Separately confirm bounded workspace metadata reads before identifying attended calls that you did not host.',403);
    if(data.settings.automaticImport&&!data.sharedImportConfirmed)throw new OperationError('OFE_GONG_IMPORT_SCOPE','Separately authorize automatic shared transcript attachment after exact native meeting/customer proof.',403);
    await this.repository.transaction(async client=>{
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`${this.scope().join(':')}:gong-sources`]);
      const binding=await this.configurationWith(client,data.connectorId);
      const current=(await client.query('SELECT * FROM gong_sources WHERE workspace_id=$1 AND user_id=$2 AND (id=$3 OR connector_id=$4) FOR UPDATE',[...this.scope(),data.id??null,data.connectorId])).rows;
      if(current.length>1||current[0]&&data.id&&current[0].id!==data.id)throw new OperationError('OFE_GONG_EXISTS','This connection already has a native source. Edit it instead.',409);
      if((current[0]?.version??0)!==data.expectedVersion)throw new OperationError('OFE_GONG_STALE','The private native-call source changed. Reload it.',409);
      if(current[0]&&current[0].connector_id!==data.connectorId)throw new OperationError('OFE_GONG_SCOPE','A native source cannot move to another credential connection.',409);
      const id=current[0]?.id??data.id??randomUUID(),incarnation=current[0]?.incarnation??randomUUID();
      await client.query('INSERT INTO gong_sources(workspace_id,user_id,id,incarnation,connector_id,label,settings,config_hash,credential_hash) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(workspace_id,user_id,id) DO UPDATE SET label=excluded.label,settings=excluded.settings,config_hash=excluded.config_hash,credential_hash=excluded.credential_hash,self_identity=NULL,version=gong_sources.version+1',[...this.scope(),id,incarnation,data.connectorId,data.label,data.settings,binding.configHash,binding.credentialHash]);
      await client.query("UPDATE task_schedules SET is_enabled=false,pending_request=NULL,last_error='Native recorded-call policy changed. Explicitly renew its scout schedule.' WHERE workspace_id=$1 AND user_id=$2 AND request->'gong'->>'sourceId'=$3",[...this.scope(),id]);
    });return this.list();
  }
  private async contextWith(client:PoolClient,input:NonNullable<RunRequest['gong']>){
    requireWrite(this.repository.principal);
    const raw=(await client.query('SELECT * FROM gong_sources WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[...this.scope(),input.sourceId])).rows[0];
    if(!raw)throw new OperationError('OFE_NOT_FOUND','Native recorded-call source not found.',404);
    const binding=await this.configurationWith(client,z.uuid().parse(raw.connector_id)),locked=(await client.query('SELECT * FROM gong_sources WHERE workspace_id=$1 AND user_id=$2 AND id=$3 FOR SHARE',[...this.scope(),input.sourceId])).rows[0];
    if(!locked||locked.connector_id!==raw.connector_id)throw new OperationError('OFE_GONG_STALE','The original native source changed during scope admission.',409);
    const source=this.sourceRow(locked);
    if(source.version!==input.expectedVersion||source.incarnation!==input.sourceGeneration||locked.config_hash!==binding.configHash||locked.credential_hash!==binding.credentialHash)throw new OperationError('OFE_GONG_STALE','Native source incarnation, connection or credential changed. Explicitly renew the read policy.',409);
    return{...binding,source,input};
  }
  async prepare(request:RunRequest){
    if(!request.gong)throw new OperationError('OFE_GONG_SCOPE','Choose one dedicated native recorded-call source without generic tool execution.');
    const input=gongReadRequestSchema.parse(request.gong),context=await this.repository.transaction(client=>this.contextWith(client,input)),workspace=await this.repository.snapshot();
    if(request.connectorIds.length&&(request.connectorIds.length!==1||request.connectorIds[0]!==context.config.id))throw new OperationError('OFE_GONG_SCOPE','The native source cannot execute another generic connection.',403);
    let call:Engagement|undefined,account:Account|undefined;
    if(input.mode==='target'){call=workspace.engagements.find(call=>call.id===input.callId);if(!call||call.updatedAt!==input.expectedCallUpdatedAt||call.status==='draft'||!call.date)throw new OperationError('OFE_GONG_CALL_STALE','The selected dated call changed or is a draft plan.',409);account=workspace.accounts.find(account=>account.id===call!.accountId);}
    else if(input.mode==='account-context')account=workspace.accounts.find(account=>account.id===input.accountId);
    if(input.mode!=='scout'){
      if(!account||request.accountId&&request.accountId!==account.id||input.mode==='account-context'&&account.updatedAt!==input.expectedAccountUpdatedAt)throw new OperationError('OFE_GONG_ACCOUNT_STALE','The selected customer scope changed.',409);
      qualifiedGongAccount(account);
    }else if(request.accountId)throw new OperationError('OFE_GONG_SCOPE','Scouting derives its own owned saved-call scope, not a customer override.');
    return{...context,request,call,account};
  }
  async accountContext(request:RunRequest,window:{start:string;end:string},signal:AbortSignal){
    const context=await this.prepare(request);
    if(context.input.mode!=='account-context'||!context.account)throw new OperationError('OFE_GONG_SCOPE','Historical generation evidence requires one exact current customer, never a substitute meeting transcript.');
    const read=this.reader(context,signal,request.runId),user=await this.self(context,read),native=await this.details(context,user,read),eligible=this.matching(context,user,context.account,undefined,native.filter(entry=>Date.parse(entry.metaData.started)>=Date.parse(window.start)&&Date.parse(entry.metaData.started)<Date.parse(window.end)));
    const selected=eligible.toSorted((a,b)=>Date.parse(b.metaData.started)-Date.parse(a.metaData.started)).slice(0,context.source.settings.maxCalls),records=[];
    for(const entry of selected){const text=await this.transcript(read,entry),proof=qualifyGongCall(entry,context.source.settings,user,context.account);records.push({remoteCallId:entry.metaData.id,title:entry.metaData.title,url:entry.metaData.url,started:entry.metaData.started,content:text.content,unknownSpeakers:text.unknownSpeakers,customerEmails:proof.customerEmails,crmAccountId:proof.crmId,nativeHash:hash(entry),scope:'Historical account recording, not the selected meeting or evidence of a new request/commitment.'});}
    if(hash(await this.self(context,read))!==hash(user))throw new OperationError('OFE_GONG_IDENTITY','Native trusted identity changed during account evidence acquisition.',409);
    await this.repository.transaction(client=>this.currentWith(client,context,context.account!,undefined,request.runId));signal.throwIfAborted();
    return{context,records,coverage:`${context.source.label}: ${records.length} complete non-private, commercially qualified, actually attended account recordings. At most ${context.source.settings.maxCalls} of ${eligible.length} eligible calls and ${context.source.settings.metadataPages} metadata page(s), within the source's own ${context.source.settings.lookbackDays}-day lookback and the selected generation window. Historical recordings are separate context, not another meeting transcript or permission to invent current commitments.`};
  }
  async recheckGenerationSource(input:{sourceId:string;sourceGeneration:string;expectedVersion:number;configHash:string;credentialHash:string;account:Account;proofs:{remoteCallId:string;nativeHash:string}[]},signal:AbortSignal){
    const id=randomUUID(),context=await this.prepare({runId:id,threadId:id,prompt:'Recheck the original native recording scope before sharing a generated draft.',connectorIds:[],accountId:input.account.id,gong:{sourceId:input.sourceId,sourceGeneration:input.sourceGeneration,expectedVersion:input.expectedVersion,mode:'account-context',accountId:input.account.id,expectedAccountUpdatedAt:input.account.updatedAt,importTranscript:false}});
    if(context.configHash!==input.configHash||context.credentialHash!==input.credentialHash)throw new OperationError('OFE_GONG_STALE','The original native credential/target changed after generation. Reacquire before sharing.',409);
    const read=this.reader(context,signal),user=await this.self(context,read);
    for(const proof of input.proofs){
      const current=await this.details(context,user,read,undefined,proof.remoteCallId);
      if(current.length!==1||hash(current[0])!==proof.nativeHash)throw new OperationError('OFE_GONG_STALE','A native recording became unavailable, private or changed its customer/participant scope. Reacquire before sharing.',409);
      qualifyGongCall(current[0]!,context.source.settings,user,input.account);
    }
    if(hash(await this.self(context,read))!==hash(user))throw new OperationError('OFE_GONG_IDENTITY','Native trusted identity changed during sharing verification.',409);
  }
  private async liveWith(client:PoolClient,context:Context,jobId?:string){
    const current=await this.contextWith(client,context.input);
    if(current.configHash!==context.configHash||current.credentialHash!==context.credentialHash||hash(current.source.settings)!==hash(context.source.settings))throw new OperationError('OFE_GONG_STALE','The original native source binding changed.',409);
    await client.query('SELECT id FROM gong_sources WHERE workspace_id=$1 AND user_id=$2 AND id=$3 FOR SHARE',[...this.scope(),context.source.id]);
    if(jobId&&!(await client.query("SELECT 1 FROM jobs WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND status='running' AND cancellation_requested=false AND lease_expires_at>now() FOR SHARE",[...this.scope(),jobId])).rowCount)throw new OperationError('OFE_CANCELLED','Native recorded-call acquisition was cancelled.',409);
  }
  private reader(context:Context,signal:AbortSignal,jobId?:string):Read{
    let calls=0;
    return async(path,body)=>{
      if(++calls>24)throw new OperationError('OFE_GONG_BUDGET','This native run reached its twenty-four-request budget. Narrow its recorded-call scope.',413);
      if(!/^\/v2\/users\/[0-9]{1,20}$/.test(path)&&!['/v2/calls/extensive','/v2/calls/transcript'].includes(path))throw new OperationError('OFE_GONG_SCOPE','Only fixed native identity/metadata/transcript reads are permitted.',403);
      signal.throwIfAborted();await this.repository.transaction(client=>this.liveWith(client,context,jobId));
      const wait=await this.repository.transaction(async client=>(await client.query("UPDATE gong_sources SET next_read_at=greatest(now(),next_read_at)+interval '350 milliseconds' WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND incarnation=$4 RETURNING extract(epoch FROM (next_read_at-now()-interval '350 milliseconds'))*1000 AS wait",[...this.scope(),context.source.id,context.source.incarnation])).rows[0]);
      if(!wait)throw new OperationError('OFE_GONG_STALE','The native source was removed during its rate reservation.',409);
      await delay(Math.max(0,Number(wait.wait)),undefined,{signal});signal.throwIfAborted();
      await this.repository.transaction(client=>this.liveWith(client,context,jobId));
      const result=await nativeApiRead(this.repository,context.config,path,{},signal,body,context.credentialHash);
      await this.repository.transaction(client=>this.liveWith(client,context,jobId));signal.throwIfAborted();return result;
    };
  }
  private async self(context:Context,read:Read){
    const value=z.object({user:gongUserSchema}).parse(await read(`/v2/users/${context.source.settings.userId}`)).user;
    if(!value.active||value.id!==context.source.settings.userId||value.trustedEmailAddress.toLowerCase()!==this.repository.principal.user.email.toLowerCase())throw new OperationError('OFE_GONG_IDENTITY','The exact active native user/trusted authentication email did not match this app account. No display-name, alias or API-key-owner identity was guessed.',403);
    return value;
  }
  private window(context:Context,day?:string,timezone?:string){
    const zone=timezone??context.source.settings.timezone,end=day?Temporal.PlainDate.from(day).add({days:1}).toZonedDateTime({timeZone:zone,plainTime:'00:00'}).toInstant():Temporal.Now.instant();
    const start=day?Temporal.PlainDate.from(day).toZonedDateTime({timeZone:zone,plainTime:'00:00'}).toInstant():end.subtract({hours:24*context.source.settings.lookbackDays});
    return{fromDateTime:start.toString(),toDateTime:end.toString()};
  }
  private async details(context:Context,user:User,read:Read,day?:string,remoteId?:string,timezone?:string){
    const filter={...this.window(context,day,timezone),workspaceId:context.source.settings.workspaceId,...context.source.settings.hostedOnly?{primaryUserIds:[user.id]}:{},...remoteId?{callIds:[remoteId]}:{}},contentSelector={context:'Basic',exposedFields:{parties:true,media:false}};
    const records:Native[]=[],seen=new Set<string>(),cursors=new Set<string>();let cursor:string|undefined;
    for(let page=0;page<context.source.settings.metadataPages;page++){
      const response=z.object({records:pageSchema,calls:z.array(gongCallSchema).max(100)}).parse(await read('/v2/calls/extensive',{filter,contentSelector,cursor}));
      if(response.records.currentPageSize!==response.calls.length||response.records.currentPageNumber!==page||response.records.totalRecords<records.length+response.calls.length)throw new OperationError('OFE_GONG_PAGE','Native metadata page counts did not reconcile. No incomplete identity match was assumed.',502);
      for(const call of response.calls){if(seen.has(call.metaData.id))throw new OperationError('OFE_GONG_DUPLICATE','The native metadata returned duplicate call identities.',502);seen.add(call.metaData.id);records.push(call);}
      cursor=response.records.cursor;
      if(!cursor){if(response.records.totalRecords!==records.length)throw new OperationError('OFE_GONG_PAGE','Native metadata omitted remaining page identities.',502);return records;}
      if(cursors.has(cursor))throw new OperationError('OFE_GONG_PAGE','Native metadata repeated its paging cursor.',502);cursors.add(cursor);
    }
    throw new OperationError('OFE_GONG_PAGE','The native metadata window exceeds its explicit page budget. Narrow the date/remote-call identity; no first-match or truncated transcript was used.',413);
  }
  private async transcript(read:Read,native:Native){
    const page=z.object({records:pageSchema,callTranscripts:z.array(z.unknown()).max(1)}).parse(await read('/v2/calls/transcript',{filter:{callIds:[native.metaData.id]}}));
    if(page.records.totalRecords!==1||page.records.currentPageSize!==1||page.records.cursor||page.callTranscripts.length!==1)throw new OperationError('OFE_GONG_TRANSCRIPT','The exact native transcript is unavailable, incomplete or ambiguous. Nothing was marked processed.',409);
    return gongTranscript(page.callTranscripts[0],native);
  }
  private matching(context:Context,user:User,account:Account,call:Engagement|undefined,records:Native[]){
    const eligible:Native[]=[];
    for(const native of records){
      try{qualifyGongCall(native,context.source.settings,user,account,call,Boolean(context.input.remoteCallId));eligible.push(native);}
      catch(error){if(error instanceof OperationError&&['OFE_GONG_PRIVATE','OFE_GONG_HOST','OFE_GONG_ACCOUNT','OFE_GONG_PARTICIPANT','OFE_GONG_MEETING','OFE_GONG_RECORDING_TIME'].includes(error.code))continue;throw error;}
    }
    return eligible;
  }
  async attendanceForCalls(request:RunRequest,source:{sourceId:string;sourceGeneration:string;expectedVersion:number},targets:{account:Account;call:Engagement}[],signal:AbortSignal){
    const context=await this.prepare({...request,accountId:undefined,connectorIds:[],workflow:'gong-read',gong:{...source,mode:'scout',importTranscript:false}}),read=this.reader(context,signal,request.runId),user=await this.self(context,read);
    const selected:{account:Account;call:Engagement}[]=[],skipped:{callId:string;reason:string}[]=[],failures:{callId:string;code:string;message:string}[]=[],verified:{account:Account;call:Engagement;evidence:z.infer<typeof attendanceEvidenceSchema>}[]=[],cache=new Map<string,Promise<Native[]>>();
    for(const target of targets){
      try{qualifiedGongAccount(target.account);}catch(error){if(error instanceof OperationError&&error.code==='OFE_GONG_COMMERCIAL'){skipped.push({callId:target.call.id,reason:error.message});continue;}throw error;}
      if(selected.length>=context.source.settings.maxCalls){skipped.push({callId:target.call.id,reason:'Beyond the explicit saved-call attendance budget; attendance is unknown, not absence.'});continue;}selected.push(target);
    }
    for(const target of selected){
      try{
        const key=`${target.call.date}:${target.call.calendarSource?.timezone??context.source.settings.timezone}`;
        let response=cache.get(key);if(!response){response=this.details(context,user,read,target.call.date,undefined,target.call.calendarSource?.timezone);cache.set(key,response);}
        const native=this.matching(context,user,target.account,target.call,await response);
        if(native.length!==1){skipped.push({callId:target.call.id,reason:native.length?'Multiple native recordings prove this saved identity; attendance remains ambiguous.':'No complete non-private native recording proves actual self/customer attendance for this exact saved meeting.'});continue;}
        await this.repository.transaction(client=>this.currentWith(client,context,target.account,target.call,request.runId));signal.throwIfAborted();
        verified.push({...target,evidence:attendanceEvidenceSchema.parse({sourceId:context.source.id,sourceGeneration:context.source.incarnation,sourceVersion:context.source.version,sourceLabel:context.source.label,remoteCallId:native[0]!.metaData.id,url:native[0]!.metaData.url,startedAt:Temporal.Instant.from(native[0]!.metaData.started).toString(),checkedAt:new Date().toISOString(),actorId:user.id,trustedEmail:user.trustedEmailAddress.toLowerCase(),coverage:'Native completed past recording, exact meeting/date/workspace/CRM/commercial customer and actual self/customer attendee or spoken-party evidence. No calendar acceptance, invitee-only or title/name inference; no transcript was acquired or shared.'})});
      }catch(error){signal.throwIfAborted();if(!context.source.settings.allowPartial||!(error instanceof OperationError)||['OFE_GONG_STALE','OFE_GONG_IDENTITY','OFE_CANCELLED'].includes(error.code))throw error;logFailure('Native daily attendance acquisition',error);failures.push({callId:target.call.id,...appError(error)});}
    }
    if(hash(await this.self(context,read))!==hash(user))throw new OperationError('OFE_GONG_IDENTITY','The native trusted user changed during daily attendance checks.',409);
    if(failures.length&&!verified.length)throw new OperationError('OFE_GONG_ATTENDANCE_EMPTY','All selected native attendance acquisition targets failed. No successful empty attendance source was recorded.',409);
    const result={context,verified,skipped,failures,coverage:`${context.source.label}: ${verified.length} native-confirmed saved meetings; ${skipped.length} explicit unknown/budget limitations and ${failures.length} source failures. At most ${context.source.settings.maxCalls} saved-call checks, ${context.source.settings.metadataPages} metadata page(s) per date and twenty-four fixed native requests. No transcript read, call creation, attendance guess or shared update was performed.`};
    await this.repository.transaction(client=>this.verifyAttendanceWith(client,result));signal.throwIfAborted();return result;
  }
  async verifyAttendanceWith(client:PoolClient,result:{context:Context;verified:{account:Account;call:Engagement}[]}){
    await this.liveWith(client,result.context,result.context.request.runId);
    for(const target of result.verified)await this.currentWith(client,result.context,target.account,target.call,result.context.request.runId);
  }
  private async currentWith(client:PoolClient,context:Context,account:Account,call?:Engagement,jobId?:string){
    await this.liveWith(client,context,jobId);
    const current=(await client.query('SELECT body FROM accounts WHERE workspace_id=$1 AND id=$2 FOR SHARE',[this.repository.principal.workspaceId,account.id])).rows[0];
    if(!current||hash(accountSchema.parse(current.body))!==hash(account))throw new OperationError('OFE_GONG_ACCOUNT_STALE','The customer or observed commercial scope changed. No stale evidence was attached.',409);
    if(call){const current=(await client.query("SELECT body FROM entries WHERE workspace_id=$1 AND id=$2 AND kind='engagement' FOR SHARE",[this.repository.principal.workspaceId,call.id])).rows[0];if(!current||hash(engagementSchema.parse(current.body))!==hash(call))throw new OperationError('OFE_GONG_CALL_STALE','The saved target call changed. No transcript was attached.',409);}
  }
  private async storeWith(client:PoolClient,context:Context,user:User,account:Account,native:Native,text:ReturnType<typeof gongTranscript>,call:Engagement|undefined,importNow:boolean,jobId?:string,signal?:AbortSignal,expectedEvidence?:{id:string;version:number}){
    const proof=qualifyGongCall(native,context.source.settings,user,account,call,Boolean(context.input.remoteCallId)),body={sourceGeneration:context.source.incarnation,sourceVersion:context.source.version,title:native.metaData.title,url:native.metaData.url,started:Temporal.Instant.from(native.metaData.started).toString(),duration:native.metaData.duration,self:{id:user.id,email:user.emailAddress.toLowerCase(),trustedEmail:user.trustedEmailAddress.toLowerCase()},customerEmails:proof.customerEmails,crmAccountId:proof.crmId,crmSystem:context.source.settings.crmSystem,commercialVerifiedAt:proof.commercialVerifiedAt,attended:true,content:text.content,contentHash:contentHash(text.content),unknownSpeakers:text.unknownSpeakers,coverage:'Exact non-private native workspace call, single pinned observed commercial CRM account, current trusted user and actual self/customer attendance/spoken-party proof. Recorded commercial opportunity values are not booked ARR. Transcript text is complete within its explicit budget; unknown native speakers stay unattributed.',accountHash:hash(account),accountUpdatedAt:account.updatedAt,callHash:call?hash(call):undefined,callUpdatedAt:call?.updatedAt,nativeHash:hash(native)};
      await this.currentWith(client,context,account,call,jobId);
      signal?.throwIfAborted();
      if(expectedEvidence&&!(await client.query("SELECT 1 FROM native_call_evidence WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND version=$4 AND status='pending' FOR UPDATE",[...this.scope(),expectedEvidence.id,expectedEvidence.version])).rowCount)throw new OperationError('OFE_GONG_STALE','The exact evidence proposal changed during native confirmation.',409);
      const key=hash({source:context.source.incarnation,remote:native.metaData.id,account:account.id,call:call?.id,content:body.contentHash}),existing=(await client.query('SELECT id,status,transcript_id FROM native_call_evidence WHERE workspace_id=$1 AND user_id=$2 AND identity_key=$3 FOR UPDATE',[...this.scope(),key])).rows[0];
      let transcriptId:string|undefined=existing?.transcript_id??undefined;
      if(importNow&&call){
        const inserted=(await client.query("INSERT INTO call_transcripts(workspace_id,id,call_id,account_id,content,content_hash,source_type,source_ref,created_by) VALUES($1,$2,$3,$4,$5,$6,'gong',$7,$8) ON CONFLICT(workspace_id,call_id,content_hash) DO NOTHING RETURNING id",[this.repository.principal.workspaceId,randomUUID(),call.id,account.id,text.content,body.contentHash,native.metaData.url,this.repository.principal.user.id])).rows[0];
        transcriptId=z.uuid().parse(inserted?.id??(await client.query('SELECT id FROM call_transcripts WHERE workspace_id=$1 AND call_id=$2 AND content_hash=$3',[this.repository.principal.workspaceId,call.id,body.contentHash])).rows[0]?.id);
      }
      const id=existing?.id??randomUUID(),status=transcriptId?'imported':'pending';
      await client.query('INSERT INTO native_call_evidence(workspace_id,user_id,id,source_id,account_id,call_id,remote_call_id,identity_key,body,status,transcript_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT(workspace_id,user_id,identity_key) DO UPDATE SET body=excluded.body,status=excluded.status,transcript_id=excluded.transcript_id,version=native_call_evidence.version+1',[...this.scope(),id,context.source.id,account.id,call?.id??null,native.metaData.id,key,body,status,transcriptId??null]);
      return{id,transcriptId};
  }
  async run(request:RunRequest,signal:AbortSignal,emit:(event:RunEvent)=>Promise<void>){
    const context=await this.prepare(request),read=this.reader(context,signal,request.runId),user=await this.self(context,read),errors:{callId?:string;code:string;message:string}[]=[],warnings:string[]=[],skipped:{callId:string;reason:string}[]=[];
    const staged:{account:Account;native:Native;text:ReturnType<typeof gongTranscript>;call?:Engagement;importNow:boolean}[]=[];
    await emit({runId:request.runId,type:'progress',message:'Acquiring native recorded calls under verified commercial/customer/participant scope...'});
    const targets:{account:Account;call?:Engagement}[]=[];
    if(context.account)targets.push({account:context.account,call:context.call});
    else{
      const today=Temporal.Now.plainDateISO(context.source.settings.timezone),from=today.subtract({days:context.source.settings.lookbackDays}).toString(),rows=await this.repository.transaction(async client=>(await client.query("SELECT e.body FROM entries e JOIN accounts a ON a.workspace_id=e.workspace_id AND a.id=e.account_id LEFT JOIN gong_scout_attempts p ON p.workspace_id=e.workspace_id AND p.user_id=$2 AND p.source_id=$5 AND p.call_id=e.id WHERE e.workspace_id=$1 AND e.created_by=$2 AND e.kind='engagement' AND coalesce(e.body->>'status','completed')<>'draft' AND e.body->>'date'>=$3 AND e.body->>'date'<=$4 AND NOT EXISTS(SELECT 1 FROM call_transcripts t WHERE t.workspace_id=e.workspace_id AND t.call_id=e.id) AND NOT EXISTS(SELECT 1 FROM native_call_evidence n WHERE n.workspace_id=e.workspace_id AND n.user_id=$2 AND n.call_id=e.id AND n.source_id=$5 AND n.body->>'sourceGeneration'=$6 AND n.body->>'sourceVersion'=$7 AND n.body->>'callUpdatedAt'=e.body->>'updatedAt' AND n.body->>'accountUpdatedAt'=a.body->>'updatedAt') ORDER BY CASE WHEN p.source_version::text=$7 AND p.call_updated_at=e.body->>'updatedAt' THEN p.tried_at ELSE 'epoch'::timestamptz END,e.body->>'date',e.id LIMIT 200",[this.repository.principal.workspaceId,this.repository.principal.user.id,from,today.add({days:1}).toString(),context.source.id,context.source.incarnation,String(context.source.version)])).rows);
      const accounts=(await this.repository.snapshot()).accounts;
      for(const row of rows){
        const call=engagementSchema.parse(row.body),account=accounts.find(account=>account.id===call.accountId);if(!account)continue;
        if(call.calendarSource&&Date.parse(call.calendarSource.end)>Date.now()){skipped.push({callId:call.id,reason:'The observed meeting has not ended.'});continue;}
        try{qualifiedGongAccount(account);}catch(error){if(error instanceof OperationError&&error.code==='OFE_GONG_COMMERCIAL'){skipped.push({callId:call.id,reason:error.message});continue;}throw error;}
        targets.push({account,call});
      }
      if(targets.length>context.source.settings.maxCalls){warnings.push('More eligible missing-call targets remain beyond this scout batch; already acquired source/call versions are filtered before the next batch.');targets.splice(context.source.settings.maxCalls);}
      if(rows.length===200)warnings.push('The local saved-call inventory reached its 200-row admission bound.');
    }
    const dayCache=new Map<string,Native[]>();
    for(const target of targets){
      signal.throwIfAborted();
      try{
        if(context.input.mode==='scout'&&target.call)await this.repository.transaction(async client=>{await this.currentWith(client,context,target.account,target.call,request.runId);await client.query('INSERT INTO gong_scout_attempts(workspace_id,user_id,source_id,call_id,source_version,call_updated_at) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(workspace_id,user_id,source_id,call_id) DO UPDATE SET source_version=excluded.source_version,call_updated_at=excluded.call_updated_at,tried_at=now()',[...this.scope(),context.source.id,target.call!.id,context.source.version,target.call!.updatedAt]);});
        qualifiedGongAccount(target.account);
        const day=target.call?.date,timezone=target.call?.calendarSource?.timezone,key=`${day??'recent'}:${timezone??context.source.settings.timezone}:${context.input.remoteCallId??''}`;
        let native=dayCache.get(key);if(!native){native=await this.details(context,user,read,day,context.input.remoteCallId,timezone);dayCache.set(key,native);}
        const eligible=this.matching(context,user,target.account,target.call,native);
        if(target.call&&eligible.length!==1){
          const reason=eligible.length?'Multiple native recordings qualify. Select an exact observed remote call ID; no transcript was guessed.':'No complete native recording proves this saved meeting/customer/self scope.';
          if(context.input.mode==='scout'){skipped.push({callId:target.call.id,reason});if(eligible.length)warnings.push(`${target.call.id}: ${reason}`);continue;}
          throw new OperationError('OFE_GONG_MATCH',reason,409);
        }
        if(!target.call&&eligible.length>context.source.settings.maxCalls)warnings.push('More commercially qualified native account calls exist than this run budget; only the newest selected calls were acquired.');
        const selected=target.call?eligible:eligible.sort((a,b)=>Date.parse(b.metaData.started)-Date.parse(a.metaData.started)).slice(0,context.source.settings.maxCalls);
        for(const call of selected){
          const text=await this.transcript(read,call);signal.throwIfAborted();
          staged.push({account:target.account,native:call,text,call:target.call,importNow:Boolean(target.call&&(context.input.mode==='target'?context.input.importTranscript:context.source.settings.automaticImport))});
        }
      }catch(error){signal.throwIfAborted();if(error instanceof OperationError&&['OFE_GONG_STALE','OFE_CANCELLED','OFE_GONG_IDENTITY'].includes(error.code))throw error;logFailure('Native recorded-call acquisition',error);errors.push({callId:target.call?.id,...appError(error)});if(!context.source.settings.allowPartial)throw error;}
    }
    const after=await this.self(context,read);if(hash(after)!==hash(user))throw new OperationError('OFE_GONG_IDENTITY','Native trusted user identity changed during acquisition.',409);
    if(errors.length&&!staged.length)throw new OperationError('OFE_GONG_EMPTY',`${errors.length} source failure(s); no transcript was acquired. ${errors[0]!.message}`,409);
    const coverage=`Native recorded-call source: ${staged.length} complete qualified transcripts, ${errors.length} source failures and ${warnings.length} coverage warnings; at most ${context.source.settings.maxCalls} saved-call/context targets and ${context.source.settings.metadataPages} metadata page(s) per date. No company revenue/name, invitee-only or private-call fallback. No MCP retry occurred.`;
    const saved=await this.repository.transaction(async client=>{
      signal.throwIfAborted();await this.liveWith(client,context,request.runId);
      const saved:{id:string;transcriptId?:string}[]=[];
      for(const item of staged)saved.push(await this.storeWith(client,context,user,item.account,item.native,item.text,item.call,item.importNow,request.runId,signal));
      await client.query('UPDATE gong_sources SET self_identity=$4,last_scan_at=now() WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[...this.scope(),context.source.id,{id:user.id,email:user.emailAddress.toLowerCase(),trustedEmail:user.trustedEmailAddress.toLowerCase()}]);
      if(errors.length||warnings.length)await new NotificationService(this.repository).addWith(client,{level:'warning',code:'OFE_GONG_PARTIAL',message:coverage,view:'engagements',groupKey:context.source.id});
      const completed=await client.query("UPDATE jobs SET status='completed',result=$4,progress='Native qualified recorded-call evidence saved',updated_at=now() WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND status='running' AND cancellation_requested=false AND lease_expires_at>now()",[...this.scope(),request.runId,{evidenceIds:saved.map(item=>item.id),transcriptIds:saved.flatMap(item=>item.transcriptId?[item.transcriptId]:[]),partial:errors.length>0||warnings.length>0,failures:errors,skipped,warnings,coverage}]);if(!completed.rowCount)throw new OperationError('OFE_CANCELLED','Native recorded-call acquisition was cancelled. No transcript was committed.',409);
      return saved;
    },staged.some(item=>item.importNow));
    return{saved,errors,coverage};
  }
  async importEvidence(id:string,input:unknown,signal=AbortSignal.timeout(180_000)){
    requireWrite(this.repository.principal);const data=z.object({expectedVersion:z.number().int().positive(),confirmedSharedImport:z.literal(true)}).strict().parse(input);
    const row=await this.repository.transaction(async client=>(await client.query("SELECT * FROM native_call_evidence WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND version=$4 AND status='pending'",[...this.scope(),id,data.expectedVersion])).rows[0]);
    if(!row)throw new OperationError('OFE_GONG_STALE','The native evidence changed or was already imported.',409);
    const evidence=this.evidenceRow(row);if(!evidence.callId)throw new OperationError('OFE_GONG_SCOPE','Historical account-context calls cannot be relabeled as the selected meeting.',403);
    const call=(await this.repository.snapshot()).engagements.find(call=>call.id===evidence.callId);if(!call)throw new OperationError('OFE_NOT_FOUND','The target call was removed.',404);
    const context=await this.prepare({runId:randomUUID(),threadId:randomUUID(),prompt:'Import one explicitly reviewed native recorded-call transcript.',connectorIds:[],gong:{sourceId:evidence.sourceId,sourceGeneration:evidence.sourceGeneration,expectedVersion:evidence.sourceVersion,mode:'target',callId:call.id,expectedCallUpdatedAt:call.updatedAt,remoteCallId:evidence.remoteCallId,importTranscript:false}});
    if(!context.account||hash(context.account)!==row.body.accountHash||hash(call)!==row.body.callHash)throw new OperationError('OFE_GONG_STALE','The target customer/call changed after native acquisition. Reacquire current source evidence.',409);
    const read=this.reader(context,signal),user=await this.self(context,read),native=await this.details(context,user,read,call.date,evidence.remoteCallId,call.calendarSource?.timezone);
    if(native.length!==1||hash(native[0])!==row.body.nativeHash)throw new OperationError('OFE_GONG_STALE','The current native recording metadata/privacy/parties changed. Reacquire before sharing.',409);
    await this.repository.transaction(client=>this.storeWith(client,context,user,context.account!,native[0]!,{content:evidence.content,unknownSpeakers:evidence.unknownSpeakers},call,true,undefined,signal,{id,version:data.expectedVersion}),true);
    return this.list();
  }
  async remove(id:string,input:unknown){
    requireWrite(this.repository.principal);const data=z.object({expectedVersion:z.number().int().positive(),confirmed:z.literal(true)}).strict().parse(input);
    await this.repository.transaction(async client=>{
      if(!(await client.query('DELETE FROM gong_sources WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND version=$4 RETURNING id',[...this.scope(),id,data.expectedVersion])).rowCount)throw new OperationError('OFE_GONG_STALE','The private source changed or was removed.',409);
      await client.query("DELETE FROM task_schedules WHERE workspace_id=$1 AND user_id=$2 AND request->'gong'->>'sourceId'=$3",[...this.scope(),id]);
    });return this.list();
  }
}
export class GongRunner{
  private readonly controller=new AbortController();
  constructor(readonly service:GongService,readonly request:RunRequest,readonly emit:(event:RunEvent)=>Promise<void>){}
  cancelAll(){this.controller.abort();}
  invalidateRecord(id:string){if(id===this.request.gong?.callId||id===this.request.gong?.accountId)this.cancelAll();}
  invalidateProvider(){}
  invalidateConnector(id:string){if(this.request.connectorIds.includes(id))this.cancelAll();}
  async run(request:RunRequest){await this.service.run(request,AbortSignal.any([this.controller.signal,AbortSignal.timeout(240_000)]),this.emit);}
}
