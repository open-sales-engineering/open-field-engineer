import {createHash} from 'node:crypto';
import {z} from 'zod';
import type {PoolClient} from 'pg';
import {providerConfigSchema,type ProviderConfig,type RunRequest,type RunEvent} from '@ofe/contracts';
import {modelCapabilitiesSchema,modelCapabilitySnapshotSchema,type ReasoningChoice} from '@ofe/contracts/domain';
import {WorkspaceRepository} from './repository.js';
import {CredentialResolver} from './credentials.js';
import {requireWrite} from './database.js';
import {OperationError} from './errors.js';
import {capabilityProbePrompt,capabilityProbeSystem,readModelMetadata,rejectsInvalidReasoning,requestCompletion} from './providers.js';

const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const support=z.object({supported:z.boolean()});
const anthropicMetadata=z.object({
  id:z.string().min(1).max(200),max_tokens:z.number().int().nonnegative().nullish(),lifecycle:z.string().optional(),
  capabilities:z.object({
    effort:z.object({supported:z.boolean(),minimal:support.optional(),low:support.optional(),medium:support.optional(),high:support.optional(),xhigh:support.nullish(),max:support.optional()}).optional(),
    thinking:z.object({supported:z.boolean(),types:z.object({enabled:support.optional(),disabled:support.optional(),adaptive:support.optional()})}).optional(),
  }).nullish(),
});
export function interpretModelMetadata(config:ProviderConfig,value:unknown,observedAt:string){
  const choices:ReasoningChoice[]=[];let outputTokenLimit:number|undefined,authoritative=false;
  let coverage='This live model catalog does not declare per-level reasoning control support. Unknown is not supported or unsupported; no model-name patterns or successful HTTP acceptance are used as proof.';
  if(config.kind==='anthropic'){
    const data=anthropicMetadata.parse(value),thinking=data.capabilities?.thinking,effort=data.capabilities?.effort;
    outputTokenLimit=data.max_tokens||undefined;authoritative=Boolean(thinking||effort||data.lifecycle==='retired');
    if(data.lifecycle!=='retired'){
      if(thinking?.types.disabled?.supported)choices.push({effort:'none',mode:'budget',evidence:'metadata',observedAt});
      if(thinking?.supported&&thinking.types.enabled?.supported)for(const level of ['low','medium','high']as const)choices.push({effort:level,mode:'budget',evidence:'metadata',observedAt});
      if(effort?.supported)for(const level of ['low','medium','high','xhigh','max']as const)if(effort[level]?.supported)choices.push({effort:level,mode:thinking?.types.adaptive?.supported?'adaptive':'native',evidence:'metadata',observedAt});
    }
    if(authoritative)coverage='Live native model metadata declares only the displayed thinking/effort controls. Manual token budgets and adaptive/native effort are distinct. Model retirement, organization access and future availability are not inferred from a model name.';
  }else if(config.kind==='gemini'){
    const data=z.object({name:z.string(),thinking:z.boolean().optional(),outputTokenLimit:z.number().int().positive().optional()}).parse(value);
    if(data.name.replace(/^models\//,'')!==config.model.replace(/^models\//,''))throw new OperationError('OFE_MODEL_IDENTITY','Native metadata did not identify the exact requested model.',502);
    outputTokenLimit=data.outputTokenLimit;authoritative=data.thinking===false;
    coverage=data.thinking===false?'The native model catalog declares no thinking support. No budget or off parameter is assumed to be accepted.':`The native catalog ${data.thinking===true?'declares thinking support but':'does not declare thinking support and'} does not enumerate valid per-level budget controls. Those controls remain unknown without a parameter-aware probe.`;
  }else{
    const data=z.object({id:z.string()}).parse(value);
    if(data.id!==config.model)throw new OperationError('OFE_MODEL_IDENTITY','The provider catalog did not identify the exact configured model.',502);
  }
  return{choices,outputTokenLimit,authoritative,coverage};
}
export class ModelCapabilityService{
  constructor(readonly repository:WorkspaceRepository){}
  private scope(){return[this.repository.principal.workspaceId,this.repository.principal.user.id];}
  private async bindingWith(client:PoolClient,id:string){
    const row=(await client.query("SELECT body,extract(epoch FROM created_at)::text AS generation FROM configurations WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND kind='provider' FOR SHARE",[...this.scope(),id])).rows[0];
    if(!row)throw new OperationError('OFE_NOT_FOUND','Owned model provider not found.',404);
    const config=providerConfigSchema.parse(row.body),credential=(await client.query("SELECT ciphertext FROM credentials WHERE workspace_id=$1 AND user_id=$2 AND owner_id=$3 AND slot='api-key' FOR SHARE",[...this.scope(),id])).rows[0];
    const key=await new CredentialResolver(this.repository).providerKeyWith(client,config);
    return{config,key,bindingId:hash({id,generation:row.generation,config,credential:credential?.ciphertext??config.keyMode,keyHash:hash(key??'keyless')})};
  }
  private async latestWith(client:PoolClient,id:string,bindingId:string){
    const row=(await client.query('SELECT body FROM model_capability_snapshots WHERE workspace_id=$1 AND user_id=$2 AND provider_id=$3 AND binding_id=$4 ORDER BY created_at DESC,job_id DESC LIMIT 1',[...this.scope(),id,bindingId])).rows[0];
    if(!row)return null;
    const value=modelCapabilitySnapshotSchema.parse(row.body),cutoff=Date.now()-6*3600_000;
    if(Date.parse(value.expiresAt)<=Date.now())return null;
    const freshLimit=value.outputLimitObservedAt&&Date.parse(value.outputLimitObservedAt)>cutoff;
    return{...value,choices:value.choices.filter(choice=>Date.parse(choice.observedAt)>cutoff),outputTokenLimit:freshLimit?value.outputTokenLimit:undefined,outputLimitObservedAt:freshLimit?value.outputLimitObservedAt:undefined};
  }
  async get(id:string){return this.repository.transaction(async client=>{
    if(this.repository.principal.demo){
      const row=(await client.query("SELECT body FROM configurations WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND kind='provider'",[...this.scope(),id])).rows[0];
      if(!row)throw new OperationError('OFE_NOT_FOUND','Owned demo provider not found.',404);
      const config=providerConfigSchema.parse(row.body),sample=(await client.query('SELECT body,binding_id FROM model_capability_snapshots WHERE workspace_id=$1 AND user_id=$2 AND provider_id=$3 ORDER BY created_at DESC LIMIT 1',[...this.scope(),id])).rows[0];
      return modelCapabilitiesSchema.parse({providerId:id,model:config.model,bindingId:sample?.binding_id??hash({demo:true,config}),defaultMode:'native',snapshot:sample?modelCapabilitySnapshotSchema.parse(sample.body):null});
    }
    const current=await this.bindingWith(client,id);
    return modelCapabilitiesSchema.parse({providerId:id,model:current.config.model,bindingId:current.bindingId,defaultMode:current.config.reasoningMode??(current.config.kind==='anthropic'||current.config.kind==='gemini'?'budget':'native'),snapshot:await this.latestWith(client,id,current.bindingId)});
  });}
  async validate(request:RunRequest){
    requireWrite(this.repository.principal);
    if(!request.providerId||!request.capabilityRequest||request.connectorIds.length||request.accountId||request.playbookId||request.modelOptions||request.modelCapability||request.sourceBatch)throw new OperationError('OFE_MODEL_CAPABILITY_SCOPE','Model discovery uses one owned provider and a fixed synthetic probe, without customers, tools, custom prompts or scheduled source authority.',403);
    return this.repository.transaction(async client=>{const current=await this.bindingWith(client,request.providerId!);if(current.bindingId!==request.capabilityRequest!.bindingId)throw new OperationError('OFE_MODEL_CAPABILITY_STALE','The model, endpoint, credential or provider incarnation changed. Reload capability controls before discovery.',409);return current;});
  }
  async validateChoice(request:RunRequest,expected?:ProviderConfig){
    if(!request.modelCapability)return;
    if(!request.providerId||!request.modelOptions?.reasoningEffort)throw new OperationError('OFE_MODEL_CAPABILITY_SCOPE','An observed per-turn capability must belong to a selected provider and reasoning choice.',403);
    await this.repository.transaction(async client=>{
      const current=await this.bindingWith(client,request.providerId!),ref=request.modelCapability!;
      if(current.bindingId!==ref.bindingId||expected&&hash(current.config)!==hash(expected))throw new OperationError('OFE_MODEL_CAPABILITY_STALE','The selected reasoning observation belongs to an older model, endpoint or credential. Reload and select again.',409);
      if(ref.unverified)return;
      const snapshot=await this.latestWith(client,current.config.id,current.bindingId),mode=request.modelOptions?.reasoningMode??current.config.reasoningMode??(current.config.kind==='anthropic'||current.config.kind==='gemini'?'budget':'native');
      if(!snapshot||snapshot.id!==ref.snapshotId||!snapshot.choices.some(choice=>choice.effort===request.modelOptions?.reasoningEffort&&choice.mode===mode))throw new OperationError('OFE_MODEL_CAPABILITY_UNKNOWN','That per-turn reasoning control is not in the current live metadata/parameter-aware observation. Refresh discovery or explicitly confirm an unverified override.',409);
      if(snapshot.outputTokenLimit&&(request.modelOptions?.maxOutputTokens??current.config.maxOutputTokens??4096)>snapshot.outputTokenLimit)throw new OperationError('OFE_MODEL_CAPABILITY_LIMIT','The requested output exceeds the live model metadata limit. Lower the per-turn token budget.',409);
    });
  }
  async collect(request:RunRequest,signal:AbortSignal){
    const context=await this.validate(request),input=request.capabilityRequest!;
    const verify=async(client:PoolClient)=>{
      signal.throwIfAborted();const current=await this.bindingWith(client,context.config.id);
      if(current.bindingId!==context.bindingId)throw new OperationError('OFE_MODEL_CAPABILITY_STALE','The original model, endpoint, credential or provider incarnation changed during discovery. No observation was saved.',409);
      if(!(await client.query("SELECT 1 FROM jobs WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND status='running' AND cancellation_requested=false AND lease_expires_at>now() FOR SHARE",[...this.scope(),request.runId])).rowCount)throw new OperationError('OFE_CANCELLED','Model discovery was cancelled or lost its lease.',409);
    };
    await this.repository.transaction(verify);
    const previous=await this.repository.transaction(client=>this.latestWith(client,context.config.id,context.bindingId)),observedAt=new Date().toISOString();
    let choices=previous?.choices??[],outputTokenLimit=previous?.outputTokenLimit,outputLimitObservedAt=previous?.outputLimitObservedAt,coverage:string;
    if(input.action==='metadata'){
      const native=interpretModelMetadata(context.config,await readModelMetadata(context.config,context.key,signal),observedAt);
      choices=native.authoritative?native.choices:[...native.choices,...choices.filter(choice=>choice.evidence==='probe')];outputTokenLimit=native.outputTokenLimit;outputLimitObservedAt=outputTokenLimit?observedAt:undefined;coverage=native.coverage;
    }else{
      const maxOutputTokens=input.effort==='high'?9216:input.effort==='medium'?5120:2048;
      const config={...context.config,reasoningEffort:input.effort,reasoningMode:input.mode,maxOutputTokens};
      const reply=await requestCompletion(config,context.key,capabilityProbeSystem,[{role:'user',text:capabilityProbePrompt}],[],AbortSignal.any([signal,AbortSignal.timeout(45_000)]));
      signal.throwIfAborted();await this.repository.transaction(verify);
      const validatesParameter=await rejectsInvalidReasoning(config,context.key,AbortSignal.any([signal,AbortSignal.timeout(45_000)]));
      const observed=validatesParameter&&!reply.toolCalls.length&&(input.effort==='none'?reply.reasoningTokens===0&&reply.reasoningObserved!==true:reply.reasoningObserved===true);
      choices=choices.filter(choice=>validatesParameter?choice.effort!==input.effort||choice.mode!==input.mode:choice.mode!==input.mode);
      if(observed)choices.push({effort:input.effort,mode:input.mode,evidence:'probe',observedAt,reasoningTokens:reply.reasoningTokens});
      coverage=observed?'The fixed synthetic request was accepted, an invalid value for the same control was specifically rejected, and native reasoning telemetry matched on/off. This observes parameter support, not answer quality, relative effort, future availability or live tenant readiness.':`Unknown: ${!validatesParameter?'the endpoint did not specifically reject an invalid value for the same reasoning parameter; acceptance alone could mean the option was ignored':'no matching native reasoning telemetry was observed'}. No success-shaped support claim or automatic fallback was saved.`;
    }
    const snapshot=modelCapabilitySnapshotSchema.parse({id:request.runId,providerId:context.config.id,model:context.config.model,choices,outputTokenLimit,outputLimitObservedAt,observedAt,expiresAt:new Date(Date.parse(observedAt)+6*3600_000).toISOString(),coverage});
    await this.repository.transaction(async client=>{
      await verify(client);
      await client.query('INSERT INTO model_capability_snapshots(workspace_id,user_id,job_id,provider_id,binding_id,body) VALUES($1,$2,$3,$4,$5,$6)',[...this.scope(),request.runId,context.config.id,context.bindingId,snapshot]);
      await client.query("UPDATE jobs SET status='completed',result=$4,progress='Model discovery recorded; unknown controls remain unknown',updated_at=now() WHERE workspace_id=$1 AND user_id=$2 AND id=$3",[...this.scope(),request.runId,{modelCapabilities:snapshot}]);
    });return snapshot;
  }
}
export class ModelCapabilityRunner{
  private readonly controller=new AbortController();
  constructor(readonly service:ModelCapabilityService,readonly request:RunRequest,readonly emit:(event:RunEvent)=>Promise<void>){}
  cancelAll(){this.controller.abort();}
  invalidateRecord(){}
  invalidateConnector(){}
  invalidateProvider(id:string){if(id===this.request.providerId)this.cancelAll();}
  async run(request:RunRequest){
    await this.emit({runId:request.runId,type:'progress',message:request.capabilityRequest?.action==='probe'?'Running the explicitly confirmed fixed synthetic reasoning/validation probes; no customer context or tools...':'Reading the exact configured model native metadata; no inference...'});
    return this.service.collect(request,AbortSignal.any([this.controller.signal,AbortSignal.timeout(120_000)]));
  }
}
