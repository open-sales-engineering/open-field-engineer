import {isDeepStrictEqual} from 'node:util';
import {Temporal} from '@js-temporal/polyfill';
import {z} from 'zod';
import {connectorConfigSchema,type RunRequest,type RunEvent} from '@ofe/contracts';
import {alternateCalendarRequestSchema,alternateCalendarSchema} from '@ofe/contracts/domain';
import {WorkspaceRepository} from './repository.js';
import {DiscoveryService,normalizeDiscoveryRecords} from './discovery.js';
import {CredentialResolver} from './credentials.js';
import {openExternalTools} from './connectors.js';
import {resolveInvocation,type ExposedTool} from './context.js';
import {OperationError} from './errors.js';

export class AlternateCalendarService{
  constructor(readonly repository:WorkspaceRepository){}
  async list(input:unknown){
    const data=z.object({start:z.iso.date(),timezone:z.string().min(1).max(100)}).parse(input);
    return this.repository.transaction(async client=>(await client.query('SELECT body FROM calendar_alternates WHERE workspace_id=$1 AND user_id=$2 AND week_start=$3 AND timezone=$4 AND body IS NOT NULL ORDER BY updated_at DESC LIMIT 20',[this.repository.principal.workspaceId,this.repository.principal.user.id,data.start,data.timezone])).rows.map(row=>alternateCalendarSchema.parse(row.body)));
  }
  async prepare(request:RunRequest){
    if(!request.alternateCalendar||request.accountId)throw new OperationError('OFE_ALTERNATE_CALENDAR_SCOPE','Choose an explicit private alternate calendar profile and week; customer overrides are not allowed.');
    const input=alternateCalendarRequestSchema.parse(request.alternateCalendar);let start:string,end:string;
    try{const day=Temporal.PlainDate.from(input.start);start=day.toZonedDateTime({timeZone:input.timezone,plainTime:'00:00'}).toInstant().toString();end=day.add({days:7}).toZonedDateTime({timeZone:input.timezone,plainTime:'00:00'}).toInstant().toString();}
    catch{throw new OperationError('OFE_TIMEZONE','Choose a valid alternate calendar week and IANA timezone.');}
    const derived:RunRequest={...request,workflow:'source-discover',discovery:{profileId:input.profileId,expectedVersion:input.expectedVersion,start,end}};
    const source=await new DiscoveryService(this.repository).prepare(derived);
    if(source.profile.purpose!=='meeting'||source.profile.accountId||source.profile.callId)throw new OperationError('OFE_ALTERNATE_CALENDAR_PROFILE','Alternate availability requires an explicitly reviewed meeting source without customer/call overrides.',409);
    return{input,source,request:derived};
  }
  async begin(context:Awaited<ReturnType<AlternateCalendarService['prepare']>>){
    return this.repository.transaction(async client=>{
      const saved=await client.query('INSERT INTO calendar_alternates(workspace_id,user_id,profile_id,week_start,timezone) VALUES($1,$2,$3,$4,$5) ON CONFLICT(workspace_id,user_id,profile_id,week_start,timezone) DO UPDATE SET generation=calendar_alternates.generation+1 RETURNING generation',[this.repository.principal.workspaceId,this.repository.principal.user.id,context.input.profileId,context.input.start,context.input.timezone]);
      return z.number().int().positive().parse(saved.rows[0].generation);
    });
  }
  async complete(request:RunRequest,context:Awaited<ReturnType<AlternateCalendarService['prepare']>>,generation:number,text:string){
    let output:unknown;try{output=JSON.parse(text);}catch{throw new OperationError('OFE_ALTERNATE_CALENDAR_JSON','The reviewed alternate source did not return structured calendar data.',502);}
    const current=await this.prepare(request);
    if(!isDeepStrictEqual(current.source.profile,context.source.profile)||!isDeepStrictEqual(current.source.config,context.source.config))throw new OperationError('OFE_ALTERNATE_CALENDAR_STALE','The alternate source changed during its approved read.',409);
    const records=normalizeDiscoveryRecords(context.source.profile,output,context.source.accounts,context.source.window,this.repository.principal.user.email);
    if(records.some(record=>!record.participants.some(email=>email.toLowerCase()===this.repository.principal.user.email.toLowerCase())))throw new OperationError('OFE_ALTERNATE_CALENDAR_SELF','Every alternate meeting must explicitly include your authenticated email as an observed participant. Owner aliases are not guessed.',403);
    const result=alternateCalendarSchema.parse({profileId:context.input.profileId,sourceLabel:context.source.profile.name,start:context.input.start,timezone:context.input.timezone,version:generation,createdAt:new Date().toISOString(),events:records.map(record=>({sourceId:record.sourceId,title:record.title,start:record.occurredAt,end:record.end,url:record.url})),coverage:'Explicitly selected read-only alternate timed meetings with observed self participation. This is not native calendar ownership or attendance proof. No native writes, invitations or local/native cache identity are synthesized; API errors never trigger another transport.'});
    await this.repository.transaction(async client=>{
      const job=await client.query("SELECT 1 FROM jobs WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND status='running' AND cancellation_requested=false AND lease_expires_at>now() FOR UPDATE",[this.repository.principal.workspaceId,this.repository.principal.user.id,request.runId]);if(!job.rowCount)throw new OperationError('OFE_CANCELLED','Alternate calendar read was cancelled.',409);
      const source=await client.query('SELECT version FROM discovery_profiles WHERE workspace_id=$1 AND user_id=$2 AND id=$3 FOR SHARE',[this.repository.principal.workspaceId,this.repository.principal.user.id,context.input.profileId]);if(source.rows[0]?.version!==context.source.profile.version)throw new OperationError('OFE_ALTERNATE_CALENDAR_STALE','The reviewed alternate profile changed before persistence.',409);
      const target=(await client.query("SELECT body FROM configurations WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND kind='connector' FOR SHARE",[this.repository.principal.workspaceId,this.repository.principal.user.id,context.source.config.id])).rows[0];if(!target||!isDeepStrictEqual(connectorConfigSchema.parse(target.body),context.source.config))throw new OperationError('OFE_ALTERNATE_CALENDAR_STALE','The resolved source target changed before its private result could be saved.',409);
      const updated=await client.query('UPDATE calendar_alternates SET body=$6,updated_at=now() WHERE workspace_id=$1 AND user_id=$2 AND profile_id=$3 AND week_start=$4 AND timezone=$5 AND generation=$7 RETURNING profile_id',[this.repository.principal.workspaceId,this.repository.principal.user.id,context.input.profileId,context.input.start,context.input.timezone,result,generation]);
      if(!updated.rowCount)throw new OperationError('OFE_ALTERNATE_CALENDAR_STALE','A newer read superseded this exact alternate week scope.',409);
      await client.query("UPDATE jobs SET status='completed',result=$4,progress='Read-only alternate calendar week saved',updated_at=now() WHERE workspace_id=$1 AND user_id=$2 AND id=$3",[this.repository.principal.workspaceId,this.repository.principal.user.id,request.runId,{profileId:context.input.profileId,start:context.input.start,timezone:context.input.timezone,count:records.length}]);
    });return result;
  }
}
export class AlternateCalendarRunner{
  private readonly controller=new AbortController();
  constructor(readonly service:AlternateCalendarService,readonly request:RunRequest,readonly emit:(event:RunEvent)=>Promise<void>,readonly approve:(tool:ExposedTool,args:Record<string,unknown>,signal:AbortSignal)=>Promise<void>){}
  cancelAll(){this.controller.abort();}
  invalidateRecord(){}
  invalidateProvider(){}
  invalidateConnector(id:string){if(this.request.connectorIds.includes(id))this.cancelAll();}
  async run(request:RunRequest){
    const context=await this.service.prepare(request),generation=await this.service.begin(context),signal=AbortSignal.any([this.controller.signal,AbortSignal.timeout(300_000)]);
    await this.emit({runId:request.runId,type:'progress',message:'Reading the explicitly selected alternate calendar week...'});
    const session=await openExternalTools([{...context.source.config,allowedTools:[context.source.profile.toolName]}],new CredentialResolver(this.service.repository),signal);let output:string;
    try{
      const selected=session.tools[0];if(!selected)throw new OperationError('OFE_ALTERNATE_CALENDAR_TOOL','The reviewed alternate read operation is unavailable.',409);
      const{tool,argumentsValue}=await resolveInvocation(selected,context.source.args,signal);
      if(!tool.readOnlyHint)throw new OperationError('OFE_ALTERNATE_CALENDAR_READ','The resolved alternate operation must be explicitly read-only.',403);
      await this.approve(tool,argumentsValue,signal);
      const live=await this.service.prepare(request);if(!isDeepStrictEqual(live.source.profile,context.source.profile)||!isDeepStrictEqual(live.source.config,context.source.config))throw new OperationError('OFE_ALTERNATE_CALENDAR_STALE','The alternate target changed while approval was pending.',409);
      output=await tool.execute(argumentsValue,signal);if(Buffer.byteLength(output)>500_000)throw new OperationError('OFE_ALTERNATE_CALENDAR_SIZE','The alternate result exceeds 500 KB. Narrow its reviewed source.',413);
    }finally{await session.close();}
    signal.throwIfAborted();await this.service.complete(request,context,generation,output);
  }
}
