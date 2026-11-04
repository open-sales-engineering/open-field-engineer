import {createHash} from 'node:crypto';
import {z} from 'zod';
import type {PoolClient} from 'pg';
import {accountSchema,connectorConfigSchema,type Account,type RunRequest} from '@ofe/contracts';
import {discoveryProfileSchema,generationCatalogSchema,generationSourcesSchema} from '@ofe/contracts/domain';
import {WorkspaceRepository} from './repository.js';
import {DiscoveryService,normalizeDiscoveryRecords} from './discovery.js';
import {GongService} from './gong.js';
import {IncidentService} from './incidents.js';
import {OperationError,appError,logFailure} from './errors.js';
import type {ExposedTool} from './context.js';
import {NotificationService} from './experience.js';

const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const savedBindings=z.object({
  accountId:z.uuid(),accountHash:z.string(),
  profiles:z.array(z.object({id:z.uuid(),incarnation:z.uuid(),version:z.number().int().positive(),profileHash:z.string(),configHash:z.string(),credentialHash:z.string()})),
  recordings:z.array(z.object({sourceId:z.uuid(),sourceGeneration:z.uuid(),expectedVersion:z.number().int().positive(),configHash:z.string(),credentialHash:z.string(),proofs:z.array(z.object({remoteCallId:z.string(),nativeHash:z.string()})).max(5)})),
  incidents:z.array(z.object({id:z.uuid(),incarnation:z.uuid(),version:z.number().int().positive(),configHash:z.string()})),
});
type Profile=Awaited<ReturnType<DiscoveryService['prepare']>>;
type Recording=Awaited<ReturnType<GongService['accountContext']>>;
type Incident=Awaited<ReturnType<IncidentService['prepare']>>;
type Failure={source:string;code:string;message:string};
type Section={source:string;label:string;kind:'profile'|'recording'|'incident';records:unknown[];coverage:string};
export interface GenerationEvidence{
  account:Account;window:{start:string;end:string};sections:Section[];failures:Failure[];
  profiles:Profile[];recordings:Recording[];incidents:Incident[];
}
export type SourceApproval=(tool:ExposedTool,args:Record<string,unknown>,signal:AbortSignal)=>Promise<void>;
function partialAllowed(error:unknown,allowed:boolean){
  return allowed&&error instanceof OperationError&&!['OFE_CANCELLED','OFE_TOOL_DENIED','OFE_APPROVAL_TIMEOUT','OFE_AUTH_REQUIRED','OFE_FORBIDDEN'].includes(error.code);
}
export function generationSummary(evidence:GenerationEvidence){
  return{window:evidence.window,sections:evidence.sections.map(section=>({source:section.source,label:section.label,kind:section.kind,count:section.records.length,coverage:section.coverage})),failures:evidence.failures,coverage:'Saved facts and externally acquired sources remain separate. Historical recordings are not the current meeting; public incident overlap does not prove customer impact. Missing/failed sources remain unknown. No private Career, mailbox or direct-message cache was gathered.'};
}
export function generationBindings(evidence:GenerationEvidence){
  return savedBindings.parse({accountId:evidence.account.id,accountHash:hash(evidence.account),profiles:evidence.profiles.map(source=>({id:source.profile.id,incarnation:source.profileGeneration,version:source.profile.version,profileHash:hash(source.profile),configHash:hash(source.config),credentialHash:source.credentialHash})),recordings:evidence.recordings.map(source=>({sourceId:source.context.source.id,sourceGeneration:source.context.source.incarnation,expectedVersion:source.context.source.version,configHash:source.context.configHash,credentialHash:source.context.credentialHash,proofs:source.records.map(record=>({remoteCallId:record.remoteCallId,nativeHash:record.nativeHash}))})),incidents:evidence.incidents.map(source=>({id:source.source.id,incarnation:source.source.incarnation,version:source.source.version,configHash:source.configHash}))});
}
export class GenerationService{
  constructor(readonly repository:WorkspaceRepository){}
  private scope(){return[this.repository.principal.workspaceId,this.repository.principal.user.id];}
  async catalog(){
    const profiles=await this.repository.transaction(async client=>(await client.query("SELECT id,incarnation,version,body FROM discovery_profiles WHERE workspace_id=$1 AND user_id=$2 AND body->>'purpose'='prep-context' ORDER BY id",this.scope())).rows.map(row=>({id:row.id,incarnation:row.incarnation,version:row.version,name:row.body.name,accountId:row.body.accountId})));
    const recordings=(await new GongService(this.repository).list()).sources.map(source=>({id:source.id,incarnation:source.incarnation,version:source.version,label:source.label}));
    return generationCatalogSchema.parse({profiles,recordings,incidents:await new IncidentService(this.repository).list()});
  }
  async prepare(request:RunRequest,account:Account,callId?:string){
    if(!['call-prep','followup-refine','prep-scout'].includes(request.workflow??''))throw new OperationError('OFE_GENERATION_SCOPE','External context is available only in dedicated preparation and follow-up drafting, not extraction, style analysis or general Chat.',403);
    if(request.accountId&&request.accountId!==account.id)throw new OperationError('OFE_GENERATION_SCOPE','The source-gathering customer differs from the original saved request.',403);
    const input=request.generationSources?generationSourcesSchema.parse(request.generationSources):undefined;
    const window={start:new Date(Date.now()-(input?.lookbackDays??14)*86400_000).toISOString(),end:new Date().toISOString()};
    const profiles:{request:RunRequest;context:Profile}[]=[],recordings:{request:RunRequest;context:Awaited<ReturnType<GongService['prepare']>>}[]=[],incidents:Incident[]=[],failures:Failure[]=[];
    const preflight=async(source:string,run:()=>Promise<void>)=>{
      try{await run();}catch(error){if(!partialAllowed(error,input?.allowPartial??false))throw error;logFailure('Generation source preflight',error);failures.push({source,...appError(error)});}
    };
    for(const ref of input?.profiles??[])await preflight(`profile:${ref.id}`,async()=>{
      const derived:RunRequest={...request,connectorIds:[],workflow:'source-discover',discovery:{profileId:ref.id,expectedVersion:ref.version,...window}};
      const context=await new DiscoveryService(this.repository).prepare(derived);
      if(context.profileGeneration!==ref.incarnation||context.profile.purpose!=='prep-context'||context.profile.accountId!==account.id||context.profile.callId&&context.profile.callId!==callId||context.profile.releaseId)throw new OperationError('OFE_GENERATION_PROFILE','The reviewed preparation source no longer proves this exact customer/meeting scope and incarnation.',409);
      profiles.push({request:derived,context});
    });
    for(const ref of input?.recordings??[])await preflight(`recording:${ref.sourceId}`,async()=>{
      const derived:RunRequest={...request,connectorIds:[],workflow:'gong-read',accountId:account.id,gong:{...ref,mode:'account-context',accountId:account.id,expectedAccountUpdatedAt:account.updatedAt,importTranscript:false}};
      recordings.push({request:derived,context:await new GongService(this.repository).prepare(derived)});
    });
    for(const ref of input?.incidents??[])await preflight(`incident:${ref.id}`,async()=>{incidents.push(await new IncidentService(this.repository).prepare(ref));});
    const connectorIds=[...new Set([...profiles.map(row=>row.context.config.id),...recordings.map(row=>row.context.config.id),...incidents.map(row=>row.config.id)])];
    if(!(input?.allowPartial&&failures.length)&&(request.connectorIds.some(id=>!connectorIds.includes(id))||request.connectorIds.length&&connectorIds.some(id=>!request.connectorIds.includes(id))))throw new OperationError('OFE_GENERATION_SCOPE','Generic connection overrides differ from this exact source plan. No substitute integration was used.',403);
    if(failures.length&&!connectorIds.length)throw new OperationError('OFE_GENERATION_EMPTY',`No selected source passed admission. ${failures[0]!.message}`,409);
    return{input,account,window,profiles,recordings,incidents,failures,connectorIds};
  }
  async gather(request:RunRequest,account:Account,sourceText:string,signal:AbortSignal,approve:SourceApproval,callId?:string){
    const plan=await this.prepare(request,account,callId);
    const evidence:GenerationEvidence={account,window:plan.window,sections:[],failures:[...plan.failures],profiles:[],recordings:[],incidents:[]};
    const read=async(label:string,run:()=>Promise<void>)=>{
      try{signal.throwIfAborted();await run();signal.throwIfAborted();}
      catch(error){signal.throwIfAborted();if(!partialAllowed(error,plan.input?.allowPartial??false))throw error;logFailure('Generation source acquisition',error);evidence.failures.push({source:label,...appError(error)});}
    };
    const add=(section:Section)=>{
      if(Buffer.byteLength(JSON.stringify([...evidence.sections,section]))>180_000)throw new OperationError('OFE_GENERATION_BUDGET','External generation context exceeds 180 KB. Narrow the selected source/window/native-call policy; no transcript was silently excerpted.',413);
      evidence.sections.push(section);
    };
    for(const source of plan.profiles)await read(source.context.profile.name,async()=>{
      const raw=await new DiscoveryService(this.repository).read(source.request,source.context,signal,approve);
      let value:unknown;try{value=JSON.parse(raw);}catch{throw new OperationError('OFE_GENERATION_JSON','The approved preparation source returned no structured evidence.',502);}
      const records=normalizeDiscoveryRecords(source.context.profile,value,source.context.accounts,source.context.window,this.repository.principal.user.email);
      if(records.some(record=>record.public!==true||record.accountIds.length!==1||record.accountIds[0]!==account.id))throw new OperationError('OFE_GENERATION_PRIVATE','Preparation context needs observed non-private classification and one exact customer. Private, copied or ambiguous source records were not shared.',403);
      add({source:source.context.profile.id,label:source.context.profile.name,kind:'profile',records,coverage:`Approved exact ${source.context.config.kind} read, ${records.length} bounded original dated non-private customer records. Source text and classification are observed through the reviewed mapping, not native vendor identity certification.`});evidence.profiles.push(source.context);
    });
    for(const source of plan.recordings)await read(source.context.source.label,async()=>{
      const result=await new GongService(this.repository).accountContext(source.request,plan.window,signal);
      add({source:source.context.source.id,label:source.context.source.label,kind:'recording',records:result.records,coverage:result.coverage});evidence.recordings.push(result);
    });
    for(const source of plan.incidents)await read(source.source.label,async()=>{
      const result=await new IncidentService(this.repository).read(source,sourceText,plan.window,signal);
      add({source:source.source.id,label:source.source.label,kind:'incident',records:result.records,coverage:result.coverage});evidence.incidents.push(source);
    });
    if(evidence.failures.length&&!evidence.sections.length)throw new OperationError('OFE_GENERATION_EMPTY',`All selected sources failed. ${evidence.failures[0]!.message}`,409);
    await this.repository.transaction(client=>this.verifyWith(client,evidence,request.runId));signal.throwIfAborted();return evidence;
  }
  async verifyWith(client:PoolClient,evidence:GenerationEvidence,runId:string){
    await this.reviewWith(client,generationBindings(evidence));
    if(!(await client.query("SELECT 1 FROM jobs WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND status='running' AND cancellation_requested=false AND lease_expires_at>now() FOR SHARE",[...this.scope(),runId])).rowCount)throw new OperationError('OFE_CANCELLED','The source-gathering task was cancelled or lost its lease.',409);
  }
  async reviewWith(client:PoolClient,input:unknown){
    const bindings=savedBindings.parse(input),account=(await client.query('SELECT body FROM accounts WHERE workspace_id=$1 AND id=$2 FOR SHARE',[this.repository.principal.workspaceId,bindings.accountId])).rows[0];
    if(!account||hash(accountSchema.parse(account.body))!==bindings.accountHash)throw new OperationError('OFE_GENERATION_STALE','Customer facts changed after this draft was generated. Reacquire before applying.',409);
    for(const source of bindings.profiles){
      const row=(await client.query('SELECT p.body AS profile,p.version,p.incarnation,c.body AS config FROM discovery_profiles p JOIN configurations c ON c.workspace_id=p.workspace_id AND c.user_id=p.user_id AND c.id=p.connector_id WHERE p.workspace_id=$1 AND p.user_id=$2 AND p.id=$3 FOR SHARE OF p,c',[...this.scope(),source.id])).rows[0];
      if(!row||row.incarnation!==source.incarnation||row.version!==source.version||hash(discoveryProfileSchema.parse({...row.profile,id:source.id,version:row.version}))!==source.profileHash||hash(connectorConfigSchema.parse(row.config))!==source.configHash)throw new OperationError('OFE_GENERATION_STALE','A reviewed source was changed, removed or recreated after generation. Reacquire before applying.',409);
      const config=connectorConfigSchema.parse(row.config),credential=(await client.query("SELECT ciphertext FROM credentials WHERE workspace_id=$1 AND user_id=$2 AND owner_id=$3 AND slot='api-key' FOR SHARE",[...this.scope(),config.id])).rows[0];
      if(hash(credential?.ciphertext??config.keyMode)!==source.credentialHash)throw new OperationError('OFE_GENERATION_STALE','The original approved source credential changed. Reacquire before sharing.',409);
    }
    for(const source of bindings.recordings){
      const row=(await client.query('SELECT s.incarnation,s.version,s.config_hash,s.credential_hash,c.body FROM gong_sources s JOIN configurations c ON c.workspace_id=s.workspace_id AND c.user_id=s.user_id AND c.id=s.connector_id WHERE s.workspace_id=$1 AND s.user_id=$2 AND s.id=$3 FOR SHARE OF s,c',[...this.scope(),source.sourceId])).rows[0];
      const config=row?connectorConfigSchema.parse(row.body):undefined;
      if(!row||!config||row.incarnation!==source.sourceGeneration||row.version!==source.expectedVersion||row.config_hash!==source.configHash||row.credential_hash!==source.credentialHash||hash(config)!==source.configHash)throw new OperationError('OFE_GENERATION_STALE','The native recording grant/credential changed after generation. Reacquire before applying.',409);
      const credential=(await client.query("SELECT ciphertext FROM credentials WHERE workspace_id=$1 AND user_id=$2 AND owner_id=$3 AND slot='api-key' FOR SHARE",[...this.scope(),config.id])).rows[0];
      if(hash(credential?.ciphertext??config.keyMode)!==source.credentialHash)throw new OperationError('OFE_GENERATION_STALE','The original native recording credential changed. Reacquire before sharing.',409);
    }
    for(const source of bindings.incidents){
      const row=(await client.query('SELECT s.incarnation,s.version,s.config_hash,c.body FROM incident_sources s JOIN configurations c ON c.workspace_id=s.workspace_id AND c.user_id=s.user_id AND c.id=s.connector_id WHERE s.workspace_id=$1 AND s.user_id=$2 AND s.id=$3 FOR SHARE OF s,c',[...this.scope(),source.id])).rows[0];
      if(!row||row.incarnation!==source.incarnation||row.version!==source.version||row.config_hash!==source.configHash||hash(connectorConfigSchema.parse(row.body))!==source.configHash)throw new OperationError('OFE_GENERATION_STALE','The public incident scope changed after generation. Reacquire before applying.',409);
    }
    return accountSchema.parse(account.body);
  }
  async refresh(input:unknown,signal=AbortSignal.timeout(180_000)){
    const bindings=savedBindings.parse(input),account=await this.repository.transaction(client=>this.reviewWith(client,bindings));
    for(const source of bindings.recordings)await new GongService(this.repository).recheckGenerationSource({...source,account},signal);
    signal.throwIfAborted();
  }
  async warningsWith(client:PoolClient,evidence:GenerationEvidence){
    if(evidence.failures.length)await new NotificationService(this.repository).addWith(client,{level:'warning',code:'OFE_GENERATION_PARTIAL',message:`Drafting continued under explicit partial-source consent: ${evidence.failures.map(failure=>`${failure.source}: ${failure.code} / ${failure.message}`).join('; ')}`,view:'runs'});
  }
}
