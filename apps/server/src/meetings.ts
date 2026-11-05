import {createHash,randomUUID} from 'node:crypto';
import {Temporal} from '@js-temporal/polyfill';
import {z} from 'zod';
import {accountSchema,engagementSchema,engagementKindSchema,type RunRequest,type RunEvent} from '@ofe/contracts';
import {calendarEventSchema,meetingInventorySchema,normalizeCustomerName,topicDataSchema} from '@ofe/contracts/domain';
import {WorkspaceRepository} from './repository.js';
import {CalendarService,calendarMeetingKey} from './calendars.js';
import {CatalogService,resolveCallTopic} from './catalog.js';
import {matchCustomers} from './discovery.js';
import {requireWrite} from './database.js';
import {OperationError} from './errors.js';

const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const publicMail=new Set(['gmail.com','outlook.com','hotmail.com','yahoo.com','icloud.com','proton.me','protonmail.com']);
export class MeetingService{
  constructor(readonly repository:WorkspaceRepository){}
  async validate(request:RunRequest){
    requireWrite(this.repository.principal);
    if(!request.inventory||request.accountId||request.connectorIds.length)throw new OperationError('OFE_MEETING_SCOPE','Calendar inventory requires a private week, no customer override and no generic tools.');
    try{Temporal.PlainDate.from(request.inventory.start).toZonedDateTime({timeZone:request.inventory.timezone,plainTime:'00:00'});}catch{throw new OperationError('OFE_TIMEZONE','Choose a valid week and IANA timezone.');}
    if(!(await new CalendarService(this.repository).list()).some(connection=>connection.connected))throw new OperationError('OFE_MEETING_SOURCE','Connect a native calendar in Work Week before discovering customer meetings.',409);
  }
  async list(){
    return this.repository.transaction(async client=>(await client.query('SELECT body FROM meeting_inventories WHERE workspace_id=$1 AND user_id=$2 AND expires_at>now() ORDER BY created_at DESC LIMIT 20',[this.repository.principal.workspaceId,this.repository.principal.user.id])).rows.map(row=>meetingInventorySchema.parse(row.body)));
  }
  async discover(request:RunRequest,signal:AbortSignal,emit:(event:RunEvent)=>Promise<void>){
    await this.validate(request);const inventory=request.inventory!;
    const calendars=new CalendarService(this.repository);
    const connections=(await calendars.list()).filter(connection=>connection.connected);
    await emit({runId:request.runId,type:'progress',message:'Reading the selected native calendar week...'});
    await calendars.week(inventory,true,signal);
    const workspace=await this.repository.snapshot();const topics=(await this.repository.state()).catalog.filter(row=>row.kind==='topic').map(row=>({...row,data:topicDataSchema.parse(row.data)})).filter(row=>!row.data.retired);
    const rows:z.infer<typeof meetingInventorySchema>['rows']=[];
    for(const connection of connections){
      signal.throwIfAborted();
      const selfEmail=await calendars.ownerEmail(connection.id,signal);
      if((await calendars.list()).find(row=>row.id===connection.id)?.authorizationGeneration!==connection.authorizationGeneration)throw new OperationError('OFE_MEETING_STALE','The calendar identity changed during discovery. No preview was saved.',409);
      const events=await this.repository.transaction(async client=>(await client.query('SELECT * FROM calendar_events WHERE workspace_id=$1 AND user_id=$2 AND connection_id=$3',[this.repository.principal.workspaceId,this.repository.principal.user.id,connection.id])).rows.map(row=>calendarEventSchema.parse({id:row.id,connectionId:row.connection_id,...row.body,sourceHash:hash(row.body)})));
      for(const event of events){
        if(event.allDay||event.status==='cancelled')continue;
        const date=Temporal.Instant.from(event.start).toZonedDateTimeISO(inventory.timezone).toPlainDate().toString();
        if(date<inventory.start||date>=Temporal.PlainDate.from(inventory.start).add({days:7}).toString())continue;
        const external=event.participants.filter(email=>email.toLowerCase().split('@')[1]!==selfEmail.toLowerCase().split('@')[1]);
        if(!external.length)continue;
        const matches=matchCustomers(workspace.accounts,{title:event.title,participants:external});
        const domains=[...new Set(external.map(email=>email.toLowerCase().split('@')[1]!))];
        const unknownDomains=domains.filter(domain=>!publicMail.has(domain)&&!workspace.accounts.some(account=>account.emailDomains?.includes(domain)));
        const sourceKey=calendarMeetingKey(event,connection.provider);
        const imported=await this.repository.transaction(async client=>(await client.query('SELECT 1 FROM call_source_links WHERE workspace_id=$1 AND source_key=$2',[this.repository.principal.workspaceId,sourceKey])).rowCount!==0);
        const kind=engagementKindSchema.options.find(kind=>new RegExp(`\\b${kind}\\b`,'i').test(event.title))??'discovery';
        const suggestions=topics.filter(topic=>event.title.toLowerCase().includes(topic.data.name.toLowerCase()));
        rows.push({event,sourceKey,selfEmail,matches,unknownDomains,topics:suggestions.map(topic=>topic.data.name),topicIds:suggestions.map(topic=>topic.id),imported,kind});
      }
    }
    const now=new Date().toISOString();const result=meetingInventorySchema.parse({id:randomUUID(),createdAt:now,expiresAt:new Date(Date.now()+1800_000).toISOString(),...inventory,rows});
    await this.repository.transaction(async client=>{
      signal.throwIfAborted();
      const job=await client.query("SELECT 1 FROM jobs WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND status='running' AND cancellation_requested=false AND lease_expires_at>now() FOR UPDATE",[this.repository.principal.workspaceId,this.repository.principal.user.id,request.runId]);
      if(!job.rowCount)throw new OperationError('OFE_CANCELLED','Meeting discovery was cancelled. No import preview was saved.',409);
      await client.query('INSERT INTO meeting_inventories(workspace_id,user_id,id,body,expires_at) VALUES($1,$2,$3,$4,$5)',[this.repository.principal.workspaceId,this.repository.principal.user.id,result.id,result,result.expiresAt]);
      await client.query("UPDATE jobs SET status='completed',result=$4,progress=$5 WHERE workspace_id=$1 AND user_id=$2 AND id=$3",[this.repository.principal.workspaceId,this.repository.principal.user.id,request.runId,{inventoryId:result.id,count:rows.length},`${rows.length} calendar meetings ready for review`]);
    },true);
  }
  async import(id:string,input:unknown){
    requireWrite(this.repository.principal);
    const decision=z.object({
      sourceKey:z.string().regex(/^[a-f0-9]{64}$/),kind:engagementKindSchema,topic:z.string().max(200).default(''),topicId:z.uuid().nullable().optional(),topicVersion:z.number().int().positive().optional(),allowSameDay:z.boolean().default(false),
      customer:z.discriminatedUnion('type',[z.object({type:z.literal('existing'),id:z.uuid()}).strict(),z.object({type:z.literal('new'),name:z.string().trim().min(1).max(200),domain:z.string().min(1).max(200)}).strict()]),
    }).strict().parse(input);
    const selection=decision.customer;
    await this.repository.transaction(async client=>{
      const inventory=await client.query('SELECT body FROM meeting_inventories WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND expires_at>now() FOR UPDATE',[this.repository.principal.workspaceId,this.repository.principal.user.id,id]);
      if(!inventory.rowCount)throw new OperationError('OFE_MEETING_STALE','The meeting preview expired. Discover this week again.',409);
      const preview=meetingInventorySchema.parse(inventory.rows[0]?.body);const row=preview.rows.find(row=>row.sourceKey===decision.sourceKey);
      if(!row)throw new OperationError('OFE_MEETING_SELECTION','Choose one meeting from this preview.');
      const source=await client.query('SELECT e.body,c.is_connected FROM calendar_events e JOIN calendar_connections c ON c.workspace_id=e.workspace_id AND c.user_id=e.user_id AND c.id=e.connection_id WHERE e.workspace_id=$1 AND e.user_id=$2 AND e.connection_id=$3 AND e.source_id=$4 FOR SHARE OF e,c',[this.repository.principal.workspaceId,this.repository.principal.user.id,row.event.connectionId,row.event.sourceId]);
      if(!source.rowCount||!source.rows[0]?.is_connected||hash(source.rows[0]?.body)!==row.event.sourceHash)throw new OperationError('OFE_MEETING_STALE','The calendar source changed or disconnected. Discover current evidence before importing.',409);
      if((await client.query('SELECT 1 FROM call_source_links WHERE workspace_id=$1 AND source_key=$2',[this.repository.principal.workspaceId,decision.sourceKey])).rowCount)throw new OperationError('OFE_CALL_DUPLICATE','This source meeting was already imported.',409);
      const accounts=(await client.query('SELECT body FROM accounts WHERE workspace_id=$1 FOR UPDATE',[this.repository.principal.workspaceId])).rows.map(row=>accountSchema.parse(row.body));
      const external=row.event.participants.filter(email=>email.toLowerCase().split('@')[1]!==row.selfEmail.toLowerCase().split('@')[1]);
      let account=selection.type==='existing'?accounts.find(account=>account.id===selection.id):undefined;
      const now=new Date().toISOString();
      if(selection.type==='existing'){
        if(!account||!row.matches.includes(account.id)||!matchCustomers(accounts,{title:row.event.title,participants:external}).includes(account.id))throw new OperationError('OFE_MEETING_CUSTOMER','Choose one currently observed customer match; identities are never guessed.',409);
      }else{
        const customer=selection;
        if(!row.unknownDomains.includes(customer.domain)||!external.some(email=>email.toLowerCase().endsWith(`@${customer.domain}`)))throw new OperationError('OFE_MEETING_DOMAIN','Choose an original external meeting domain for the new customer.');
        if(accounts.some(account=>[account.name,...account.aliases??[]].some(name=>normalizeCustomerName(name)===normalizeCustomerName(customer.name))))throw new OperationError('OFE_MEETING_AMBIGUOUS','A customer with that name/alias already exists. Review its domain association instead of silently duplicating it.',409);
        account=accountSchema.parse({id:randomUUID(),name:customer.name,industry:'',website:'',notes:'',emailDomains:[customer.domain],status:'draft',createdAt:now,updatedAt:now});
        await client.query('INSERT INTO accounts(workspace_id,id,body,created_by) VALUES($1,$2,$3,$4)',[this.repository.principal.workspaceId,account.id,account,this.repository.principal.user.id]);
      }
      if(!account)throw new OperationError('OFE_MEETING_CUSTOMER','The reviewed customer is unavailable.',409);
      const date=Temporal.Instant.from(row.event.start).toZonedDateTimeISO(preview.timezone).toPlainDate().toString();
      if(!decision.allowSameDay&&(await client.query("SELECT 1 FROM entries WHERE workspace_id=$1 AND kind='engagement' AND account_id=$2 AND body->>'date'=$3",[this.repository.principal.workspaceId,account.id,date])).rowCount)throw new OperationError('OFE_CALL_DUPLICATE','This customer already has a same-day call. Review it or explicitly allow a distinct call.',409);
      const selectedTopic=await resolveCallTopic(client,this.repository.principal.workspaceId,decision);
      const callId=randomUUID();const call=engagementSchema.parse({id:callId,accountId:account.id,title:row.event.title,kind:decision.kind,...selectedTopic,date,status:Date.parse(row.event.end)<Date.now()?'completed':'scheduled',notes:'',durationMinutes:Math.min(1440,Math.round((Date.parse(row.event.end)-Date.parse(row.event.start))/60000)),attendees:row.event.participants.map(email=>({name:email,email})),meetingUrl:row.event.meetingUrl??row.event.url,calendarSource:{key:row.sourceKey,meetingIdentity:row.event.meetingIdentity??row.event.sourceId,start:Temporal.Instant.from(row.event.start).toString(),end:Temporal.Instant.from(row.event.end).toString(),timezone:preview.timezone},createdAt:now,updatedAt:now});
      await client.query("INSERT INTO entries(workspace_id,id,kind,account_id,body,created_by) VALUES($1,$2,'engagement',$3,$4,$5)",[this.repository.principal.workspaceId,callId,account.id,call,this.repository.principal.user.id]);
      await client.query('INSERT INTO call_source_links(workspace_id,source_key,account_id,call_id,created_by) VALUES($1,$2,$3,$4,$5)',[this.repository.principal.workspaceId,row.sourceKey,account.id,callId,this.repository.principal.user.id]);
      await new CatalogService(this.repository).assignActivityWith(client,account.id,date);
      await client.query("INSERT INTO audit_events(workspace_id,user_id,action,target_id) VALUES($1,$2,'meeting.imported',$3)",[this.repository.principal.workspaceId,this.repository.principal.user.id,callId]);
      await client.query('UPDATE meeting_inventories SET body=$4 WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[this.repository.principal.workspaceId,this.repository.principal.user.id,id,{...preview,rows:preview.rows.map(candidate=>candidate.sourceKey===row.sourceKey?{...candidate,imported:true}:candidate)}]);
    },true);
  }
}
export class MeetingRunner{
  private readonly controller=new AbortController();
  constructor(readonly service:MeetingService,readonly emit:(event:RunEvent)=>Promise<void>){}
  cancelAll(){this.controller.abort();}
  invalidateRecord(){this.cancelAll();}
  invalidateProvider(){}
  invalidateConnector(){this.cancelAll();}
  run(request:RunRequest){return this.service.discover(request,AbortSignal.any([this.controller.signal,AbortSignal.timeout(600_000)]),this.emit);}
}
