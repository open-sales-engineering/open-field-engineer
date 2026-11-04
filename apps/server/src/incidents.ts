import {createHash,randomUUID} from 'node:crypto';
import {z} from 'zod';
import type {PoolClient} from 'pg';
import {connectorConfigSchema} from '@ofe/contracts';
import {incidentSourceInputSchema,incidentSourceSchema} from '@ofe/contracts/domain';
import {WorkspaceRepository} from './repository.js';
import {nativeApiRead} from './native-api.js';
import {requireWrite} from './database.js';
import {OperationError} from './errors.js';

const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const reference=incidentSourceSchema.pick({id:true,incarnation:true,version:true});
const component=z.object({id:z.string().min(1).max(100),name:z.string().min(1).max(300)});
const stamp=z.iso.datetime({offset:true});
const incident=z.object({
  id:z.string().min(1).max(100),name:z.string().min(1).max(500),status:z.enum(['investigating','identified','monitoring','resolved','postmortem']),
  impact:z.enum(['none','minor','major','critical']),created_at:stamp,updated_at:stamp,started_at:stamp.nullish(),resolved_at:stamp.nullish(),
  shortlink:z.url(),components:z.array(component).max(100),incident_updates:z.array(z.object({id:z.string(),status:z.string(),body:z.string().max(20_000),created_at:stamp})).max(300),
});
const page=z.object({id:z.string().min(1).max(100),url:z.url()});
type Ref=z.infer<typeof reference>;
type Context=Awaited<ReturnType<IncidentService['prepare']>>;
export function mentionedService(terms:string[],content:string){
  return terms.some(term=>new RegExp(`(^|[^\\p{L}\\p{N}])${term.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')}($|[^\\p{L}\\p{N}])`,'iu').test(content.normalize('NFC')));
}
export class IncidentService{
  constructor(readonly repository:WorkspaceRepository){}
  private scope(){return[this.repository.principal.workspaceId,this.repository.principal.user.id];}
  private source(row:Record<string,unknown>){return incidentSourceSchema.parse({id:row.id,incarnation:row.incarnation,connectorId:row.connector_id,version:row.version,label:row.label,componentIds:row.component_ids,terms:row.terms});}
  async list(){return this.repository.transaction(async client=>(await client.query('SELECT * FROM incident_sources WHERE workspace_id=$1 AND user_id=$2 ORDER BY label,id',this.scope())).rows.map(row=>this.source(row)));}
  private async configurationWith(client:PoolClient,id:string){
    const raw=(await client.query("SELECT body FROM configurations WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND kind='connector' FOR SHARE",[...this.scope(),id])).rows[0];
    if(!raw)throw new OperationError('OFE_NOT_FOUND','Public incident API connection not found.',404);
    const config=connectorConfigSchema.parse(raw.body);
    const base=new URL(config.url);
    if(config.kind!=='api'||!config.enabled||config.api?.service!=='statuspage'||config.api.authentication!=='none'||config.keyMode!=='none'||base.pathname.replaceAll('/','')||base.search||base.hash||base.username||base.password)throw new OperationError('OFE_INCIDENT_CONNECTION','Use an enabled, reviewed public Statuspage base origin without any credential, query or fragment. Private/admin incident APIs are not substituted.',409);
    return{config,configHash:hash(config)};
  }
  async save(input:unknown){
    requireWrite(this.repository.principal);const data=incidentSourceInputSchema.parse(input);
    await this.repository.transaction(async client=>{
      const binding=await this.configurationWith(client,data.connectorId),id=data.id??randomUUID(),row=(await client.query('SELECT * FROM incident_sources WHERE workspace_id=$1 AND user_id=$2 AND id=$3 FOR UPDATE',[...this.scope(),id])).rows[0];
      if((row?.version??0)!==data.expectedVersion)throw new OperationError('OFE_INCIDENT_STALE','The private incident policy changed. Reload it.',409);
      if(row&&row.connector_id!==data.connectorId)throw new OperationError('OFE_INCIDENT_SCOPE','An existing incident source cannot move to another API target.',409);
      await client.query('INSERT INTO incident_sources(workspace_id,user_id,id,incarnation,connector_id,label,component_ids,terms,config_hash) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(workspace_id,user_id,id) DO UPDATE SET label=excluded.label,component_ids=excluded.component_ids,terms=excluded.terms,config_hash=excluded.config_hash,version=incident_sources.version+1',[...this.scope(),id,row?.incarnation??randomUUID(),data.connectorId,data.label,JSON.stringify([...new Set(data.componentIds)]),JSON.stringify([...new Set(data.terms.map(term=>term.normalize('NFC')))]),binding.configHash]);
    });return this.list();
  }
  async remove(id:string,input:unknown){
    requireWrite(this.repository.principal);const data=reference.extend({confirmed:z.literal(true)}).parse({...z.record(z.string(),z.unknown()).parse(input),id});
    await this.repository.transaction(async client=>{if(!(await client.query('DELETE FROM incident_sources WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND incarnation=$4 AND version=$5',[...this.scope(),id,data.incarnation,data.version])).rowCount)throw new OperationError('OFE_INCIDENT_STALE','The incident policy changed or was removed.',409);});return this.list();
  }
  async prepare(input:Ref){
    return this.repository.transaction(async client=>{
      const raw=(await client.query('SELECT * FROM incident_sources WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[...this.scope(),input.id])).rows[0];
      if(!raw)throw new OperationError('OFE_NOT_FOUND','Owned incident source not found.',404);
      const binding=await this.configurationWith(client,z.uuid().parse(raw.connector_id)),row=(await client.query('SELECT * FROM incident_sources WHERE workspace_id=$1 AND user_id=$2 AND id=$3 FOR SHARE',[...this.scope(),input.id])).rows[0];
      if(!row||row.incarnation!==input.incarnation||row.version!==input.version||row.config_hash!==binding.configHash||row.connector_id!==raw.connector_id)throw new OperationError('OFE_INCIDENT_STALE','The incident source incarnation, policy or API target changed. Explicitly renew it.',409);
      return{...binding,source:this.source(row)};
    });
  }
  async read(context:Context,content:string,window:{start:string;end:string},signal:AbortSignal){
    if(!mentionedService(context.source.terms,content))return{records:[],coverage:`${context.source.label}: excluded because no explicitly configured service term occurs in the saved customer/request/call context. No outage or customer impact was inferred.`};
    let pageId:string|undefined;
    const read=async(path:string)=>{
      signal.throwIfAborted();await this.prepare(context.source);
      const value=z.object({page}).passthrough().parse(await nativeApiRead(this.repository,context.config,path,{},signal));
      if(new URL(value.page.url).origin!==new URL(context.config.url).origin||pageId&&value.page.id!==pageId)throw new OperationError('OFE_INCIDENT_PAGE','The native public incident page identity differs from its configured origin or prior read.',502);
      pageId=value.page.id;return value;
    };
    const components=z.array(component).max(500).parse((await read('/api/v2/components.json')).components);
    if(context.source.componentIds.some(id=>!components.some(component=>component.id===id)))throw new OperationError('OFE_INCIDENT_COMPONENT','A configured component identity is absent from the native public page. No component was guessed by name.',409);
    const recent=z.array(incident).max(50).parse((await read('/api/v2/incidents.json')).incidents),unresolved=z.array(incident).max(100).parse((await read('/api/v2/incidents/unresolved.json')).incidents),merged=new Map<string,z.infer<typeof incident>>();
    for(const entry of[...recent,...unresolved]){
      const old=merged.get(entry.id);
      if(old&&old.updated_at===entry.updated_at&&hash(old)!==hash(entry))throw new OperationError('OFE_INCIDENT_CONFLICT','The public page returned conflicting versions of the same incident.',502);
      if(!old||Date.parse(entry.updated_at)>Date.parse(old.updated_at))merged.set(entry.id,entry);
    }
    const matching=[...merged.values()].filter(entry=>{
      if(!entry.components.some(component=>context.source.componentIds.includes(component.id)))return false;
      const start=Date.parse(entry.started_at??entry.created_at),end=entry.resolved_at?Date.parse(entry.resolved_at):Infinity;
      if(entry.resolved_at&&end<start||Date.parse(entry.updated_at)<Date.parse(entry.created_at))throw new OperationError('OFE_INCIDENT_RANGE','An incident returned inconsistent observed timestamps.',502);
      return start<Date.parse(window.end)&&end>=Date.parse(window.start);
    }).sort((a,b)=>Date.parse(b.updated_at)-Date.parse(a.updated_at));
    const records=matching.slice(0,10).map(entry=>{
      const url=new URL(entry.shortlink);if(url.protocol!=='https:'||url.username||url.password)throw new OperationError('OFE_INCIDENT_LINK','The native incident has no safe public HTTPS reference.',502);
      return{id:entry.id,title:entry.name,url:url.toString(),status:entry.status,impact:entry.impact,startedAt:entry.started_at??entry.created_at,resolvedAt:entry.resolved_at,updatedAt:entry.updated_at,components:entry.components.filter(component=>context.source.componentIds.includes(component.id)),updates:entry.incident_updates.toSorted((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at)).slice(0,3),updateCoverage:`At most the latest three of ${entry.incident_updates.length} observed updates. Incident status and time/component overlap are not proof that this customer was affected.`};
    });
    await this.prepare(context.source);signal.throwIfAborted();
    return{records,coverage:`${context.source.label}: live native public component/incident reads; ${matching.length} component/window candidates, at most ten retained. The public endpoint exposes the most recent fifty incidents plus currently unresolved incidents, not complete historical coverage. Exact configured service terms/components and observed time overlap identify possible context only, never customer impact, cause, remediation or an excuse for a commitment.`};
  }
}
