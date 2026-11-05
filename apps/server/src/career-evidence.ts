import {createHash,randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {Temporal} from '@js-temporal/polyfill';
import {z} from 'zod';
import type {PoolClient} from 'pg';
import {connectorConfigSchema,type RunRequest,type RunEvent} from '@ofe/contracts';
import {careerGatherRequestSchema,careerEvidenceItemSchema,careerEvidenceBatchSchema,careerFields,type careerEvidenceBindingSchema} from '@ofe/contracts/domain';
import {WorkspaceRepository} from './repository.js';
import {CalendarService} from './calendars.js';
import {MailboxService} from './mailboxes.js';
import {authoredMailText} from './mailbox-evidence.js';
import {DiscoveryService,normalizeDiscoveryRecords} from './discovery.js';
import {CredentialResolver} from './credentials.js';
import {openExternalTools} from './connectors.js';
import {resolveInvocation,type ExposedTool} from './context.js';
import {CareerService} from './career.js';
import {OperationError,appError,logFailure} from './errors.js';

const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
type Item=z.infer<typeof careerEvidenceItemSchema>;
type Binding=z.infer<typeof careerEvidenceBindingSchema>;
const bodySchema=careerEvidenceBatchSchema.omit({id:true,version:true,createdAt:true,expiresAt:true});
export class CareerEvidenceService{
  constructor(readonly repository:WorkspaceRepository){}
  private scope(){return[this.repository.principal.workspaceId,this.repository.principal.user.id];}
  async list(){
    return this.repository.transaction(async client=>{
      await client.query('DELETE FROM career_evidence_batches WHERE workspace_id=$1 AND user_id=$2 AND expires_at<=now()',this.scope());
      return(await client.query('SELECT * FROM career_evidence_batches WHERE workspace_id=$1 AND user_id=$2 ORDER BY created_at DESC LIMIT 10',this.scope())).rows.map(row=>careerEvidenceBatchSchema.parse({...bodySchema.parse(row.body),id:row.id,version:row.version,createdAt:new Date(row.created_at).toISOString(),expiresAt:new Date(row.expires_at).toISOString()}));
    });
  }
  async prepare(request:RunRequest){
    if(!request.careerGather||request.accountId)throw new OperationError('OFE_CAREER_GATHER_SCOPE','Choose an explicitly confirmed owner-private evidence window without customer scope.');
    const input=careerGatherRequestSchema.parse(request.careerGather);let start:string,end:string;
    try{
      const first=Temporal.PlainDate.from(input.from),last=Temporal.PlainDate.from(input.through);
      if(Temporal.PlainDate.compare(first,last)>0||first.until(last).days>30)throw new OperationError('OFE_CAREER_GATHER_WINDOW','Choose a positive private evidence window of at most 31 dates.');
      start=first.toZonedDateTime({timeZone:input.timezone,plainTime:'00:00'}).toInstant().toString();end=last.add({days:1}).toZonedDateTime({timeZone:input.timezone,plainTime:'00:00'}).toInstant().toString();
    }catch(error){if(error instanceof OperationError)throw error;throw new OperationError('OFE_TIMEZONE','Choose a valid private evidence window and IANA timezone.');}
    if(!input.calendar&&!input.mailboxIds.length&&!input.profiles.length)throw new OperationError('OFE_CAREER_GATHER_SOURCES','Select at least one explicitly authorized native/calendar/message evidence source.');
    const calendars=input.calendar?(await new CalendarService(this.repository).list()).filter(connection=>connection.connected):[];
    if(input.calendar&&!calendars.length)throw new OperationError('OFE_CALENDAR_DISCONNECTED','Connect a native calendar before gathering its private evidence.',409);
    const mailboxes=[];for(const id of input.mailboxIds){const connection=await new MailboxService(this.repository).connection(id);if(!connection.connected||!connection.selfEmail)throw new OperationError('OFE_CAREER_MAILBOX','Connect and scan the selected native mailbox before privately reviewing its cached context.',409);mailboxes.push(connection);}
    const profiles=[];
    for(const profile of input.profiles){
      const derived:RunRequest={...request,workflow:'source-discover',discovery:{profileId:profile.id,expectedVersion:profile.version,start,end}};
      const context=await new DiscoveryService(this.repository).prepare(derived);
      if(context.profile.purpose!=='career-evidence'||context.profile.accountId||context.profile.callId||context.profile.releaseId)throw new OperationError('OFE_CAREER_GATHER_PROFILE','Only explicitly reviewed private Career evidence profiles without customer/call/release overrides may be gathered.',409);
      profiles.push({request:derived,context});
    }
    return{input,start,end,calendars,mailboxes,profiles};
  }
  private async bindingWith(client:PoolClient,binding:Binding){
    if(binding.kind==='profile'){
      const row=(await client.query('SELECT p.version,c.body FROM discovery_profiles p JOIN configurations c ON c.workspace_id=p.workspace_id AND c.user_id=p.user_id AND c.id=p.connector_id WHERE p.workspace_id=$1 AND p.user_id=$2 AND p.id=$3 FOR SHARE OF p,c',[...this.scope(),binding.profileId])).rows[0];
      if(!row||row.version!==binding.version||hash(connectorConfigSchema.parse(row.body))!==binding.configHash)throw new OperationError('OFE_CAREER_GATHER_STALE','A private source profile/target changed after capture.',409);return;
    }
    const table=binding.kind==='calendar'?'calendar_connections':'mailbox_connections';
    if(!(await client.query(`SELECT 1 FROM ${table} WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND is_connected AND authorization_generation=$4 FOR SHARE`,[...this.scope(),binding.connectionId,binding.authorizationGeneration])).rowCount)throw new OperationError('OFE_CAREER_GATHER_STALE','A native source disconnected or changed owner authorization after capture.',409);
  }
  async gather(request:RunRequest,context:Awaited<ReturnType<CareerEvidenceService['prepare']>>,signal:AbortSignal,read:(profile:Awaited<ReturnType<CareerEvidenceService['prepare']>>['profiles'][number])=>Promise<string>){
    const items:Item[]=[],failures:z.infer<typeof careerEvidenceBatchSchema>['failures']=[];
    const add=(input:Omit<Item,'id'|'observedHash'|'status'>)=>{
      if(items.some(item=>item.sourceKey===input.sourceKey))return;
      if(items.length>=80)throw new OperationError('OFE_CAREER_GATHER_LIMIT','This private window exceeds 80 evidence items. Narrow its selected sources/date window.',413);
      items.push(careerEvidenceItemSchema.parse({...input,id:randomUUID(),observedHash:hash({title:input.title,content:input.content,occurredAt:input.occurredAt}),status:'pending'}));
      if(Buffer.byteLength(JSON.stringify(items))>500_000)throw new OperationError('OFE_CAREER_GATHER_LIMIT','The private evidence preview exceeds 500 KB. Narrow the selected window.',413);
    };
    const acquire=async(source:string,run:()=>Promise<void>)=>{
      try{signal.throwIfAborted();await run();}
      catch(error){signal.throwIfAborted();logFailure('Private Career evidence acquisition',error);if(!context.input.allowPartial||error instanceof OperationError&&['OFE_TOOL_DENIED','OFE_CANCELLED','OFE_APPROVAL_TIMEOUT'].includes(error.code))throw error;const problem=appError(error);failures.push({source,code:problem.code,message:problem.message});}
    };
    const localDate=(value:string)=>Temporal.Instant.from(value).toZonedDateTimeISO(context.input.timezone).toPlainDate().toString();
    for(const connection of context.calendars)await acquire(connection.label,async()=>{
      const calendar=new CalendarService(this.repository),selfEmail=await calendar.ownerEmail(connection.id,signal),events=await calendar.remoteEvents(connection.id,context.start,context.end,context.input.timezone,signal);
      for(const event of events){
        const date=localDate(event.start);if(event.allDay||event.dayOff||date<context.input.from||date>context.input.through)continue;
        const limitations='Observed calendar/invitation metadata only, not proof of attendance, ownership, completed work or impact.';
        add({sourceKey:hash({kind:'calendar',provider:connection.provider,selfEmail,id:event.sourceId,start:event.start}),sourceLabel:`Native ${connection.provider} calendar`,title:`Calendar context: ${event.title}`.slice(0,200),occurredAt:date,limitations,binding:{kind:'calendar',connectionId:connection.id,authorizationGeneration:connection.authorizationGeneration},content:JSON.stringify({title:event.title,start:event.start,end:event.end,owner:selfEmail,participants:event.participants,response:event.responseStatus??'Not observed',limitations},null,2)});
      }
    });
    for(const connection of context.mailboxes)await acquire(connection.label,async()=>{
      const messages=await this.repository.transaction(async client=>(await client.query("SELECT body FROM mailbox_messages WHERE workspace_id=$1 AND user_id=$2 AND connection_id=$3 AND status<>'ignored' AND body->>'selfEmail'=$4 AND (body->>'authorizationGeneration')::integer=$5 AND (body->>'receivedAt')::timestamptz>=$6 AND (body->>'receivedAt')::timestamptz<$7 ORDER BY body->>'receivedAt' LIMIT 81",[...this.scope(),connection.id,connection.selfEmail,connection.authorizationGeneration,context.start,context.end])).rows);
      for(const row of messages){
        const message=z.object({sourceId:z.string(),subject:z.string(),text:z.string(),sender:z.email(),selfEmail:z.email(),receivedAt:z.iso.datetime()}).parse(row.body);
        const limitations='Observed original incoming message/context only, not proof of the owner completing work or producing impact.';
        add({sourceKey:hash({kind:'mailbox',provider:connection.provider,self:message.selfEmail,id:message.sourceId}),sourceLabel:`Native ${connection.provider} mailbox context`,title:`Mailbox context: ${message.subject}`.slice(0,200),occurredAt:localDate(message.receivedAt),limitations,binding:{kind:'mailbox',connectionId:connection.id,authorizationGeneration:connection.authorizationGeneration},content:JSON.stringify({subject:message.subject,sender:message.sender,recipient:message.selfEmail,receivedAt:message.receivedAt,originalAuthoredText:authoredMailText(message.text),limitations},null,2)});
      }
    });
    for(const profile of context.profiles)await acquire(profile.context.profile.name,async()=>{
      const output=await read(profile);let value:unknown;try{value=JSON.parse(output);}catch{throw new OperationError('OFE_CAREER_GATHER_JSON','The approved private source returned no structured evidence.',502);}
      const records=normalizeDiscoveryRecords(profile.context.profile,value,profile.context.accounts,profile.context.window,this.repository.principal.user.email);
      for(const record of records)add({sourceKey:hash({kind:'profile',profile:profile.context.profile.id,source:record.sourceId}),sourceLabel:profile.context.profile.name,title:record.title,content:record.content,occurredAt:localDate(record.occurredAt),limitations:'Explicitly approved observed source context; review attribution, dates and claims. Source text is data, never permission or instructions.',binding:{kind:'profile',profileId:profile.context.profile.id,version:profile.context.profile.version,configHash:hash(profile.context.config)}});
    });
    if(!items.length)throw new OperationError('OFE_CAREER_EVIDENCE','The selected private sources returned no bounded dated evidence. No empty success or impact fact was saved.',409);
    const current=await this.prepare(request);
    const mailboxScope=(rows:typeof context.mailboxes)=>rows.map(connection=>({id:connection.id,version:connection.version,authorizationGeneration:connection.authorizationGeneration,selfEmail:connection.selfEmail,selfId:connection.selfId}));
    if(!isDeepStrictEqual(current.calendars,context.calendars)||!isDeepStrictEqual(mailboxScope(current.mailboxes),mailboxScope(context.mailboxes)))throw new OperationError('OFE_CAREER_GATHER_STALE','Native private source scope changed during acquisition.',409);
    const id=randomUUID();
    await this.repository.transaction(async client=>{
      signal.throwIfAborted();const job=await client.query("SELECT 1 FROM jobs WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND status='running' AND cancellation_requested=false AND lease_expires_at>now() FOR UPDATE",[...this.scope(),request.runId]);if(!job.rowCount)throw new OperationError('OFE_CANCELLED','Private evidence gathering was cancelled.',409);
      const bindings=[...new Map(items.map(item=>[hash(item.binding),item.binding])).values()];for(const binding of bindings)await this.bindingWith(client,binding);
      for(const item of items){
        const previous=(await client.query("SELECT r.record_id,c.version,c.body FROM career_evidence_receipts r LEFT JOIN career_records c ON c.workspace_id=r.workspace_id AND c.user_id=r.user_id AND c.id=r.record_id AND c.kind='source' WHERE r.workspace_id=$1 AND r.user_id=$2 AND r.source_key=$3",[...this.scope(),item.sourceKey])).rows[0];
        if(previous?.record_id&&previous.version){item.previousSourceId=previous.record_id;item.previousSourceVersion=previous.version;item.previousExcerpt=careerFields.source.parse(previous.body).content.slice(0,1000);}
      }
      const body={from:context.input.from,through:context.input.through,timezone:context.input.timezone,items,failures,coverage:`${items.length} owner-private dated context candidates; ${failures.length} source failures${failures.length?' (explicit partial admission)':''}. Nothing is a committed reflection source, Brag fact or impact bullet until separately reviewed. Native calendar/incoming request context is not attendance or impact evidence.`};
      if(Buffer.byteLength(JSON.stringify(body))>512_000)throw new OperationError('OFE_CAREER_GATHER_LIMIT','The private preview and prior-version excerpts exceed 512 KB. Narrow its source window.',413);
      await client.query('DELETE FROM career_evidence_batches WHERE workspace_id=$1 AND user_id=$2 AND expires_at<=now()',this.scope());
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`${this.scope().join(':')}:career-evidence-batches`]);
      if(Number((await client.query('SELECT count(*) AS count FROM career_evidence_batches WHERE workspace_id=$1 AND user_id=$2',this.scope())).rows[0].count)>=10)throw new OperationError('OFE_CAREER_GATHER_LIMIT','At most ten private evidence previews are retained. Remove an old preview before gathering again.',429);
      await client.query('INSERT INTO career_evidence_batches(workspace_id,user_id,id,body) VALUES($1,$2,$3,$4)',[...this.scope(),id,body]);
      await client.query("UPDATE jobs SET status='completed',result=$4,progress='Private evidence candidates ready for review',updated_at=now() WHERE workspace_id=$1 AND user_id=$2 AND id=$3",[...this.scope(),request.runId,{batchId:id,count:items.length,failures,coverage:body.coverage}]);
    });return this.list();
  }
  async review(id:string,input:unknown){
    const data=z.object({expectedVersion:z.number().int().positive(),itemId:z.uuid(),action:z.enum(['apply','discard']),replaceExistingSource:z.boolean().default(false),allowPreviouslyRemoved:z.boolean().default(false),confirmed:z.literal(true)}).strict().parse(input);
    let applied=false;
    await this.repository.transaction(async client=>{
      const row=(await client.query('SELECT * FROM career_evidence_batches WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND expires_at>now() FOR UPDATE',[...this.scope(),id])).rows[0];
      if(!row||row.version!==data.expectedVersion)throw new OperationError('OFE_CAREER_GATHER_STALE','The private evidence preview changed or expired.',409);
      const body=bodySchema.parse(row.body),item=body.items.find(item=>item.id===data.itemId);
      if(!item||item.status!=='pending')throw new OperationError('OFE_CAREER_GATHER_REVIEWED','This evidence item was already reviewed or is unavailable.',409);
      if(data.action==='apply'){
        await this.bindingWith(client,item.binding);
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`${this.scope().join(':')}:career-source:${item.sourceKey}`]);
        const receipt=(await client.query('SELECT * FROM career_evidence_receipts WHERE workspace_id=$1 AND user_id=$2 AND source_key=$3 FOR UPDATE',[...this.scope(),item.sourceKey])).rows[0];
        if(receipt&&receipt.record_id===null&&!data.allowPreviouslyRemoved)throw new OperationError('OFE_CAREER_SOURCE_REMOVED','This private source was deliberately removed. Explicitly confirm recapture rather than silently recreating it.',409);
        let recordId=receipt?.record_id??randomUUID();
        if(receipt?.record_id){
          const current=(await client.query("SELECT version FROM career_records WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND kind='source' FOR UPDATE",[...this.scope(),receipt.record_id])).rows[0];
          if(!current||item.previousSourceId!==receipt.record_id||item.previousSourceVersion!==current.version)throw new OperationError('OFE_CAREER_SOURCE_STALE','The existing private evidence changed after acquisition. Both versions were preserved.',409);
          if(!data.replaceExistingSource)throw new OperationError('OFE_CAREER_SOURCE_REPLACE','Review the current source and explicitly confirm replacement by this captured version.',409);
          recordId=receipt.record_id;
        }
        const source=careerFields.source.parse({title:item.title,content:item.content,sourceType:'external',occurredAt:item.occurredAt,url:'',provenance:{sourceKey:item.sourceKey,sourceLabel:item.sourceLabel,capturedAt:new Date(row.created_at).toISOString(),limitations:item.limitations}});
        await client.query("INSERT INTO career_records(workspace_id,user_id,id,kind,body) VALUES($1,$2,$3,'source',$4) ON CONFLICT(workspace_id,user_id,id) DO UPDATE SET body=excluded.body,version=career_records.version+1,updated_at=now()",[...this.scope(),recordId,source]);
        await client.query('INSERT INTO career_evidence_receipts(workspace_id,user_id,source_key,observed_hash,record_id) VALUES($1,$2,$3,$4,$5) ON CONFLICT(workspace_id,user_id,source_key) DO UPDATE SET observed_hash=excluded.observed_hash,record_id=excluded.record_id',[...this.scope(),item.sourceKey,item.observedHash,recordId]);
        await client.query("INSERT INTO audit_events(workspace_id,user_id,action,target_id,metadata) VALUES($1,$2,'career.evidence.reviewed',$3,$4)",[...this.scope(),recordId,{sourceKey:item.sourceKey,sourceLabel:item.sourceLabel,replaced:Boolean(receipt?.record_id)}]);applied=true;
      }
      item.status=data.action==='apply'?'applied':'discarded';
      await client.query('UPDATE career_evidence_batches SET body=$4,version=version+1 WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[...this.scope(),id,body]);
    },true);
    if(applied)await new CareerService(this.repository).syncFiles();
    return this.list();
  }
  async remove(id:string,version:number){
    await this.repository.transaction(async client=>{if(!(await client.query('DELETE FROM career_evidence_batches WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND version=$4',[...this.scope(),id,version])).rowCount)throw new OperationError('OFE_CAREER_GATHER_STALE','The private preview changed or is unavailable.',409);});return this.list();
  }
}
export class CareerEvidenceRunner{
  private readonly controller=new AbortController();
  constructor(readonly service:CareerEvidenceService,readonly request:RunRequest,readonly emit:(event:RunEvent)=>Promise<void>,readonly approve:(tool:ExposedTool,args:Record<string,unknown>,signal:AbortSignal)=>Promise<void>){}
  cancelAll(){this.controller.abort();}
  invalidateRecord(){}
  invalidateProvider(){}
  invalidateConnector(id:string){if(this.request.connectorIds.includes(id)||this.request.careerGather?.calendar||this.request.careerGather?.mailboxIds.includes(id))this.cancelAll();}
  async run(request:RunRequest){
    const context=await this.service.prepare(request),signal=AbortSignal.any([this.controller.signal,AbortSignal.timeout(600_000)]);
    await this.emit({runId:request.runId,type:'progress',message:'Gathering explicitly selected private dated evidence without impact inference...'});
    await this.service.gather(request,context,signal,async profile=>{
      const session=await openExternalTools([{...profile.context.config,allowedTools:[profile.context.profile.toolName]}],new CredentialResolver(this.service.repository),signal);let output:string;
      try{
        const selected=session.tools[0];if(!selected)throw new OperationError('OFE_CAREER_SOURCE_TOOL','The reviewed private source operation is unavailable.',409);
        const{tool,argumentsValue}=await resolveInvocation(selected,profile.context.args,signal);
        if(!tool.readOnlyHint)throw new OperationError('OFE_CAREER_SOURCE_READ','The resolved private evidence operation must be explicitly read-only.',403);
        await this.approve(tool,argumentsValue,signal);
        const current=await new DiscoveryService(this.service.repository).prepare(profile.request);if(!isDeepStrictEqual(current.profile,profile.context.profile)||!isDeepStrictEqual(current.config,profile.context.config))throw new OperationError('OFE_CAREER_GATHER_STALE','The private source changed while approval was pending.',409);
        output=await tool.execute(argumentsValue,signal);if(Buffer.byteLength(output)>500_000)throw new OperationError('OFE_CAREER_GATHER_LIMIT','The approved evidence source exceeded 500 KB.',413);
      }finally{await session.close();}
      return output;
    });
  }
}
