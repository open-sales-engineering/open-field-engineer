import {createHash,randomUUID} from 'node:crypto';
import {z} from 'zod';
import type {PoolClient} from 'pg';
import {accountSchema,connectorConfigSchema,type RunRequest,type RunEvent} from '@ofe/contracts';
import {commercialHistorySourceInputSchema,commercialHistorySourceSchema,commercialSourceRefSchema,commercialObservationSchema} from '@ofe/contracts/domain';
import {WorkspaceRepository} from './repository.js';
import {nativeApiRead} from './native-api.js';
import {requireWrite} from './database.js';
import {OperationError} from './errors.js';
import {verifyCommercialSnapshot} from './discovery.js';

const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const sfId=z.string().regex(/^(?:[A-Za-z0-9]{15}|[A-Za-z0-9]{18})$/);
const actor=z.object({id:sfId,organizationId:sfId,email:z.email()});
const sourceBody=z.object({accountIds:z.array(z.uuid()).min(1).max(5),accountPins:z.record(z.uuid(),sfId),actor,configHash:z.string(),credentialHash:z.string()});
type Ref=z.infer<typeof commercialSourceRefSchema>;
type Observation=z.infer<typeof commercialObservationSchema>;
export function compareCommercialObservations(before:Observation,after:Observation){
  if(before.sourceId!==after.sourceId||before.sourceGeneration!==after.sourceGeneration||before.sourceIdentityHash!==after.sourceIdentityHash||before.actor.id!==after.actor.id||before.actor.organizationId!==after.actor.organizationId||Date.parse(before.observedAt)>=Date.parse(after.observedAt))throw new OperationError('OFE_COMMERCIAL_BASELINE','Select an earlier live observation from the same original native source, actor and metric. Recorded/manual baselines are not backdated source history.',409);
  const changes:{accountId:string;name:string;currency:string;before:number;after:number;delta:number;metric:string}[]=[],unknown:string[]=[];
  for(const previous of before.accounts){
    const current=after.accounts.find(account=>account.accountId===previous.accountId&&account.crmAccountId===previous.crmAccountId);
    if(!current){unknown.push(`${previous.name}: the original saved/native account scope is absent, not a zero-valued customer.`);continue;}
    for(const currency of new Set([...Object.keys(previous.totals),...Object.keys(current.totals)])){
      const oldValue=previous.totals[currency],newValue=current.totals[currency];
      if(oldValue===undefined||newValue===undefined||!previous.observedCurrencies.includes(currency)||!current.observedCurrencies.includes(currency)){unknown.push(`${current.name} / ${currency}: one endpoint has no observed comparable currency value; no zero or exchange-rate substitute.`);continue;}
      if(oldValue!==newValue)changes.push({accountId:current.accountId,name:current.name,currency,before:oldValue,after:newValue,delta:Math.round((newValue-oldValue)*100)/100,metric:'Observed linked open/won opportunity value, not ARR, paid status or recognized revenue'});
    }
  }
  for(const current of after.accounts)if(!before.accounts.some(previous=>previous.accountId===current.accountId&&previous.crmAccountId===current.crmAccountId))unknown.push(`${current.name}: no prior native account baseline is available.`);
  changes.sort((a,b)=>Math.abs(b.delta)-Math.abs(a.delta)||a.accountId.localeCompare(b.accountId)||a.currency.localeCompare(b.currency));
  return{changes,unknown,coverage:`Actual native observations ${before.observedAt} to ${after.observedAt}. This is endpoint-to-endpoint observed opportunity value, not a backdated warehouse snapshot, complete intervening change history, company AnnualRevenue or booked ARR.`};
}
export class CommercialHistoryService{
  constructor(readonly repository:WorkspaceRepository){}
  private scope(){return[this.repository.principal.workspaceId,this.repository.principal.user.id];}
  private dto(row:Record<string,unknown>){const body=sourceBody.parse(row.body);return commercialHistorySourceSchema.parse({id:row.id,incarnation:row.incarnation,version:row.version,connectorId:row.connector_id,label:row.label,accountIds:body.accountIds,actor:body.actor});}
  async list(){return this.repository.transaction(async client=>({sources:(await client.query('SELECT * FROM commercial_history_sources WHERE workspace_id=$1 AND user_id=$2 ORDER BY label,id',this.scope())).rows.map(row=>this.dto(row)),observations:(await client.query('SELECT body FROM commercial_observations WHERE workspace_id=$1 AND user_id=$2 ORDER BY created_at DESC LIMIT 200',this.scope())).rows.map(row=>commercialObservationSchema.parse(row.body))}));}
  private async configurationWith(client:PoolClient,id:string){
    const row=(await client.query("SELECT body FROM configurations WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND kind='connector' FOR SHARE",[...this.scope(),id])).rows[0];if(!row)throw new OperationError('OFE_NOT_FOUND','Private native Salesforce source connection not found.',404);
    const config=connectorConfigSchema.parse(row.body),base=new URL(config.url);
    if(config.kind!=='api'||!config.enabled||config.api?.service!=='salesforce'||!config.api.version||base.pathname.replaceAll('/','')||base.search||base.hash)throw new OperationError('OFE_COMMERCIAL_CONNECTION','Choose an enabled reviewed native Salesforce API instance origin/version, not a generic tool or alternate transport.',409);
    const secret=(await client.query("SELECT ciphertext FROM credentials WHERE workspace_id=$1 AND user_id=$2 AND owner_id=$3 AND slot='api-key' FOR SHARE",[...this.scope(),id])).rows[0];
    return{config,configHash:hash(config),credentialHash:hash(secret?.ciphertext??config.keyMode)};
  }
  private async accountsWith(client:PoolClient,ids:string[],connectorId:string,pins?:Record<string,string>){
    const rows=(await client.query('SELECT body FROM accounts WHERE workspace_id=$1 AND id=ANY($2::uuid[]) ORDER BY id FOR SHARE',[this.repository.principal.workspaceId,ids])).rows.map(row=>accountSchema.parse(row.body));
    if(rows.length!==ids.length||rows.some(account=>account.crm?.connectorId!==connectorId||!account.crm.verifiedAt||!sfId.safeParse(account.crm.accountId).success||pins&&pins[account.id]!==account.crm.accountId))throw new OperationError('OFE_COMMERCIAL_PIN','Every observed customer requires its exact current verified native CRM identity on this owned connection. No account/name/domain inference or deleted-scope fallback is used.',409);
    if(new Set(rows.map(account=>account.crm!.accountId)).size!==rows.length)throw new OperationError('OFE_COMMERCIAL_DUPLICATE','Two saved customers point to the same native Account. Resolve the duplicate instead of counting its value twice.',409);
    return rows;
  }
  private async self(config:Awaited<ReturnType<CommercialHistoryService['configurationWith']>>,signal:AbortSignal){
    const native=z.object({user_id:sfId,organization_id:sfId,email:z.email()}).parse(await nativeApiRead(this.repository,config.config,'/services/oauth2/userinfo',{},signal,undefined,config.credentialHash));
    return actor.parse({id:native.user_id,organizationId:native.organization_id,email:native.email.toLowerCase()});
  }
  async save(input:unknown,signal=AbortSignal.timeout(30_000)){
    requireWrite(this.repository.principal);const data=commercialHistorySourceInputSchema.parse(input);
    const prepared=await this.repository.transaction(async client=>{const binding=await this.configurationWith(client,data.connectorId),accounts=await this.accountsWith(client,data.accountIds,data.connectorId);return{...binding,accounts};});
    const identity=await this.self(prepared,signal);
    await this.repository.transaction(async client=>{
      signal.throwIfAborted();const binding=await this.configurationWith(client,data.connectorId),accounts=await this.accountsWith(client,data.accountIds,data.connectorId),id=data.id??randomUUID(),current=(await client.query('SELECT * FROM commercial_history_sources WHERE workspace_id=$1 AND user_id=$2 AND id=$3 FOR UPDATE',[...this.scope(),id])).rows[0];
      if((current?.version??0)!==data.expectedVersion||binding.configHash!==prepared.configHash||binding.credentialHash!==prepared.credentialHash||hash(accounts)!==hash(prepared.accounts))throw new OperationError('OFE_COMMERCIAL_STALE','The private source, native credential or exact customer scope changed during policy confirmation.',409);
      if(current&&current.connector_id!==data.connectorId)throw new OperationError('OFE_COMMERCIAL_SCOPE','An observed history source cannot move to another native target.',409);
      const body=sourceBody.parse({accountIds:data.accountIds,accountPins:Object.fromEntries(accounts.map(account=>[account.id,account.crm!.accountId])),actor:identity,configHash:binding.configHash,credentialHash:binding.credentialHash});
      await client.query('INSERT INTO commercial_history_sources(workspace_id,user_id,id,incarnation,connector_id,label,body) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(workspace_id,user_id,id) DO UPDATE SET label=excluded.label,body=excluded.body,version=commercial_history_sources.version+1',[...this.scope(),id,current?.incarnation??randomUUID(),data.connectorId,data.label,body]);
    });return this.list();
  }
  async prepare(input:Ref){
    requireWrite(this.repository.principal);const ref=commercialSourceRefSchema.parse(input);
    return this.repository.transaction(async client=>{
      const row=(await client.query('SELECT * FROM commercial_history_sources WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[...this.scope(),ref.sourceId])).rows[0];if(!row)throw new OperationError('OFE_NOT_FOUND','Native commercial observation source not found.',404);
      const binding=await this.configurationWith(client,z.uuid().parse(row.connector_id)),fresh=(await client.query('SELECT * FROM commercial_history_sources WHERE workspace_id=$1 AND user_id=$2 AND id=$3 FOR SHARE',[...this.scope(),ref.sourceId])).rows[0],body=sourceBody.parse(fresh?.body);
      if(!fresh||fresh.connector_id!==row.connector_id||fresh.incarnation!==ref.sourceGeneration||fresh.version!==ref.expectedVersion||body.configHash!==binding.configHash||body.credentialHash!==binding.credentialHash)throw new OperationError('OFE_COMMERCIAL_STALE','The original native source/credential changed. Explicitly renew it before taking a live observation.',409);
      return{...binding,body,source:this.dto(fresh),ref,accounts:await this.accountsWith(client,body.accountIds,binding.config.id,body.accountPins)};
    });
  }
  async verifyWith(client:PoolClient,context:Awaited<ReturnType<CommercialHistoryService['prepare']>>,jobId:string){
    const row=(await client.query('SELECT s.incarnation,s.version,s.body,c.body AS config FROM commercial_history_sources s JOIN configurations c ON c.workspace_id=s.workspace_id AND c.user_id=s.user_id AND c.id=s.connector_id WHERE s.workspace_id=$1 AND s.user_id=$2 AND s.id=$3 FOR SHARE OF s,c',[...this.scope(),context.source.id])).rows[0];
    if(!row||row.incarnation!==context.ref.sourceGeneration||row.version!==context.ref.expectedVersion||hash(sourceBody.parse(row.body))!==hash(context.body)||hash(connectorConfigSchema.parse(row.config))!==context.configHash)throw new OperationError('OFE_COMMERCIAL_STALE','The original source policy/target changed during live acquisition.',409);
    const credential=(await client.query("SELECT ciphertext FROM credentials WHERE workspace_id=$1 AND user_id=$2 AND owner_id=$3 AND slot='api-key' FOR SHARE",[...this.scope(),context.config.id])).rows[0];if(hash(credential?.ciphertext??context.config.keyMode)!==context.credentialHash)throw new OperationError('OFE_COMMERCIAL_STALE','The original native credential changed during acquisition.',409);
    const accounts=await this.accountsWith(client,context.body.accountIds,context.config.id,context.body.accountPins);if(hash(accounts)!==hash(context.accounts))throw new OperationError('OFE_COMMERCIAL_STALE','The saved customer facts/pins changed during live acquisition.',409);
    if(!(await client.query("SELECT 1 FROM jobs WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND status='running' AND cancellation_requested=false AND lease_expires_at>now() FOR SHARE",[...this.scope(),jobId])).rowCount)throw new OperationError('OFE_CANCELLED','Native commercial acquisition was cancelled or lost its lease.',409);
  }
  private rows(value:unknown){
    const reply=z.object({done:z.literal(true),totalSize:z.number().int().min(0).max(200),records:z.array(z.record(z.string(),z.unknown())).max(200),nextRecordsUrl:z.unknown().optional()}).parse(value);
    if(reply.nextRecordsUrl||reply.records.length!==reply.totalSize)throw new OperationError('OFE_COMMERCIAL_PAGE','The native account/opportunity page is incomplete or exceeds the explicit budget. No empty/truncated observation was saved.',502);
    return reply.records;
  }
  async collect(ref:Ref,jobId:string,signal:AbortSignal){
    const context=await this.prepare(ref),startedAt=new Date().toISOString();
    const read=async(path:string,parameters:Record<string,string>={})=>{signal.throwIfAborted();await this.repository.transaction(client=>this.verifyWith(client,context,jobId));const result=await nativeApiRead(this.repository,context.config,path,parameters,signal,undefined,context.credentialHash);signal.throwIfAborted();return result;};
    await this.repository.transaction(client=>this.verifyWith(client,context,jobId));
    const before=await this.self(context,signal);if(hash(before)!==hash(context.body.actor))throw new OperationError('OFE_COMMERCIAL_ACTOR','The exact native credential owner/organization changed after the read grant.',403);
    const accounts:Observation['accounts']=[],proofs:{accountId:string;snapshot:ReturnType<typeof verifyCommercialSnapshot>}[]=[];
    for(const account of context.accounts){
      const id=sfId.parse(account.crm!.accountId),path=`/services/data/${context.config.api!.version}/query`,native=this.rows(await read(path,{q:`SELECT Id FROM Account WHERE Id = '${id}' LIMIT 2`}));
      if(native.length!==1||native[0]?.Id!==id)throw new OperationError('OFE_COMMERCIAL_ACCOUNT','The current native Account does not prove the saved verified identity.',502);
      const rows=this.rows(await read(path,{q:`SELECT Id, AccountId, Amount, CurrencyIsoCode, IsClosed, IsWon FROM Opportunity WHERE AccountId = '${id}' LIMIT 201`}));
      const verified=verifyCommercialSnapshot({accountId:id,opportunities:rows.map(row=>{
        const won=z.boolean().parse(row.IsWon),closed=z.boolean().parse(row.IsClosed);
        if(won&&!closed)throw new OperationError('OFE_COMMERCIAL_STAGE','The native opportunity returned inconsistent closed/won flags.',502);
        return{id:sfId.parse(row.Id),accountId:sfId.parse(row.AccountId),amount:row.Amount,currency:row.CurrencyIsoCode,stage:won?'won':closed?'lost':'open'};
      })},id),observedCurrencies=[...new Set(verified.opportunities.map(opportunity=>opportunity.currency))].sort();
      const totals=Object.fromEntries(observedCurrencies.map(currency=>[currency,verified.totals[currency]??0]));
      accounts.push({accountId:account.id,name:account.name,crmAccountId:id,totals,observedCurrencies,opportunityCount:verified.opportunities.length,sourceHash:verified.sourceHash});proofs.push({accountId:account.id,snapshot:verified});
    }
    await this.repository.transaction(client=>this.verifyWith(client,context,jobId));
    if(hash(await this.self(context,signal))!==hash(before))throw new OperationError('OFE_COMMERCIAL_ACTOR','Native credential identity changed during observation.',409);
    const observation=commercialObservationSchema.parse({id:randomUUID(),sourceId:context.source.id,sourceGeneration:context.source.incarnation,sourceVersion:context.source.version,sourceLabel:context.source.label,observedAt:new Date().toISOString(),actor:before,metric:'observed-linked-opportunity-value',sourceIdentityHash:hash({origin:context.config.url,version:context.config.api!.version,actorId:before.id,organizationId:before.organizationId,metric:'observed-linked-opportunity-value'}),accounts,coverage:`Native credential owner/org, exact saved Account pins and complete bounded Opportunity parent/amount/stage/currency reads. Accounts were observed sequentially from ${startedAt}, not in one upstream database transaction. Sum of observed open/won linked opportunity values is not company AnnualRevenue, paid status, booked ARR or recognized revenue. Empty/absent currencies remain unknown; a known all-lost observed currency can have an explicit zero. This actual-time baseline cannot be backdated into unavailable history.`});
    await this.repository.transaction(async client=>{signal.throwIfAborted();await this.verifyWith(client,context,jobId);await client.query('INSERT INTO commercial_observations(workspace_id,user_id,id,source_id,body) VALUES($1,$2,$3,$4,$5)',[...this.scope(),observation.id,context.source.id,{...observation,proofs}]);});
    return{observation,context};
  }
  async observation(id:string){return this.repository.transaction(async client=>{const row=(await client.query('SELECT body FROM commercial_observations WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[...this.scope(),id])).rows[0];if(!row)throw new OperationError('OFE_NOT_FOUND','Owned native observation baseline not found.',404);return commercialObservationSchema.parse(row.body);});}
  async remove(id:string,input:unknown){
    requireWrite(this.repository.principal);const data=z.object({sourceGeneration:z.uuid(),expectedVersion:z.number().int().positive(),confirmed:z.literal(true)}).strict().parse(input);
    await this.repository.transaction(async client=>{if(!(await client.query('DELETE FROM commercial_history_sources WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND incarnation=$4 AND version=$5',[...this.scope(),id,data.sourceGeneration,data.expectedVersion])).rowCount)throw new OperationError('OFE_COMMERCIAL_STALE','The private commercial source changed or was removed.',409);});return this.list();
  }
}
export class CommercialHistoryRunner{
  private readonly controller=new AbortController();
  constructor(readonly service:CommercialHistoryService,readonly request:RunRequest,readonly emit:(event:RunEvent)=>Promise<void>){}
  cancelAll(){this.controller.abort();}
  invalidateRecord(){this.cancelAll();}
  invalidateProvider(){}
  invalidateConnector(id:string){if(this.request.connectorIds.includes(id))this.cancelAll();}
  async run(request:RunRequest){
    if(!request.commercialRead)throw new OperationError('OFE_COMMERCIAL_SCOPE','Select the exact live commercial source.');
    await this.emit({runId:request.runId,type:'progress',message:'Observing native account/parent/currency values at the actual current time...'});
    const result=await this.service.collect(request.commercialRead,request.runId,AbortSignal.any([this.controller.signal,AbortSignal.timeout(180_000)]));
    await this.service.repository.transaction(async client=>{await this.service.verifyWith(client,result.context,request.runId);await client.query("UPDATE jobs SET status='completed',result=$4,progress='Native commercial baseline observed, not backdated' WHERE workspace_id=$1 AND user_id=$2 AND id=$3",[this.service.repository.principal.workspaceId,this.service.repository.principal.user.id,request.runId,{observationId:result.observation.id,coverage:result.observation.coverage}]);});
  }
}
