import {createHash,randomUUID} from 'node:crypto';
import {z} from 'zod';
import type {PoolClient} from 'pg';
import {accountSchema,type RunRequest,type RunEvent} from '@ofe/contracts';
import {mailboxConnectionSchema,mailboxMessageSchema,mailboxSettingsSchema,mailboxScanRequestSchema} from '@ofe/contracts/domain';
import {WorkspaceRepository} from './repository.js';
import {NativeAuthorizationService,nativeOAuthConfiguration} from './native-oauth.js';
import {requestJson} from './providers.js';
import {requireWrite} from './database.js';
import {OperationError,appError,logFailure} from './errors.js';
import {googleMailEvidence,outlookMailEvidence,actionableMail,authoredMailText,type MailEvidence} from './mailbox-evidence.js';
import {NotificationService} from './experience.js';

const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const publicMail=new Set(['gmail.com','outlook.com','hotmail.com','yahoo.com','icloud.com','proton.me','protonmail.com']);
export class MailboxService{
  constructor(readonly repository:WorkspaceRepository){}
  private scope(){return[this.repository.principal.workspaceId,this.repository.principal.user.id];}
  authorization(){return new NativeAuthorizationService(this.repository,'mailbox',async(client,id)=>{
    await client.query("DELETE FROM mailbox_messages WHERE workspace_id=$1 AND user_id=$2 AND connection_id=$3 AND status='pending'",[...this.scope(),id]);
    await client.query('UPDATE mailbox_connections SET self_email=NULL,self_id=NULL WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[...this.scope(),id]);
  });}
  private connectionRow(row:Record<string,unknown>){return mailboxConnectionSchema.parse({id:row.id,provider:row.provider,label:row.label,connected:row.is_connected,writeEnabled:row.write_enabled,authorizationGeneration:row.authorization_generation,version:row.version,settings:row.settings,selfEmail:row.self_email??undefined,selfId:row.self_id??undefined,lastScanAt:row.last_scan_at?new Date(String(row.last_scan_at)).toISOString():undefined,coverage:row.coverage??undefined});}
  private messageRow(row:Record<string,unknown>){return mailboxMessageSchema.parse({...z.record(z.string(),z.unknown()).parse(row.body),id:row.id,connectionId:row.connection_id,sourceId:row.source_id,version:row.version,status:row.status});}
  async list(){
    return this.repository.transaction(async client=>({
      connections:(await client.query('SELECT * FROM mailbox_connections WHERE workspace_id=$1 AND user_id=$2 ORDER BY created_at,id',this.scope())).rows.map(row=>this.connectionRow(row)),
      messages:(await client.query('SELECT * FROM mailbox_messages WHERE workspace_id=$1 AND user_id=$2 ORDER BY created_at DESC LIMIT 200',this.scope())).rows.map(row=>this.messageRow(row)),
    }));
  }
  async connection(id:string){return this.repository.transaction(async client=>{const row=(await client.query('SELECT * FROM mailbox_connections WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[...this.scope(),id])).rows[0];if(!row)throw new OperationError('OFE_NOT_FOUND','Private mailbox connection not found.',404);return this.connectionRow(row);});}
  async create(input:unknown){
    requireWrite(this.repository.principal);
    const data=z.object({provider:z.enum(['google','outlook']),label:z.string().trim().min(1).max(200),writeEnabled:z.boolean().default(false),settings:mailboxSettingsSchema}).strict().parse(input);
    nativeOAuthConfiguration(this.repository.config,data.provider,'mailbox',data.writeEnabled);
    const id=randomUUID();await this.repository.saveConfig('connector',{id,kind:data.provider==='google'?'mail-google':'mail-outlook',label:data.label,url:data.provider==='google'?'https://gmail.googleapis.com':'https://graph.microsoft.com',enabled:true,allowedTools:[],keyMode:'none',authMode:'oauth'});
    await this.repository.transaction(client=>client.query('INSERT INTO mailbox_connections(workspace_id,user_id,id,provider,label,write_enabled,settings) VALUES($1,$2,$3,$4,$5,$6,$7)',[...this.scope(),id,data.provider,data.label,data.writeEnabled,data.settings]),true);
    return this.list();
  }
  async settings(id:string,input:unknown){
    requireWrite(this.repository.principal);
    const data=z.object({expectedVersion:z.number().int().positive(),settings:mailboxSettingsSchema}).strict().parse(input);
    await this.repository.transaction(async client=>{
      const current=await client.query('UPDATE mailbox_connections SET settings=$5,version=version+1,updated_at=now() WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND version=$4 RETURNING version',[...this.scope(),id,data.expectedVersion,data.settings]);
      if(!current.rowCount)throw new OperationError('OFE_MAILBOX_STALE','The private mailbox settings changed. Reload before saving.',409);
      await client.query("UPDATE task_schedules SET request=jsonb_set(request,'{mailbox,expectedVersion}',to_jsonb($4::integer)),pending_request=NULL,is_enabled=CASE WHEN $5 THEN is_enabled ELSE false END WHERE workspace_id=$1 AND user_id=$2 AND request->'mailbox'->>'connectionId'=$3",[...this.scope(),id,current.rows[0].version,data.settings.automatic]);
    },true);return this.list();
  }
  async disconnect(id:string){
    requireWrite(this.repository.principal);
    await this.repository.transaction(async client=>{
      const result=await client.query('UPDATE mailbox_connections SET is_connected=false,authorization_generation=authorization_generation+1,self_email=NULL,self_id=NULL,updated_at=now() WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[...this.scope(),id]);
      if(!result.rowCount)throw new OperationError('OFE_NOT_FOUND','Mailbox connection not found.',404);
      await this.repository.saveSecretWith(client,id,'mailbox-tokens',null);
      await client.query("DELETE FROM oauth_states WHERE workspace_id=$1 AND user_id=$2 AND owner_id=$3 AND purpose='mailbox'",[...this.scope(),id]);
      await client.query("DELETE FROM mailbox_messages WHERE workspace_id=$1 AND user_id=$2 AND connection_id=$3 AND status='pending'",[...this.scope(),id]);
      await client.query("UPDATE task_schedules SET is_enabled=false,pending_request=NULL WHERE workspace_id=$1 AND user_id=$2 AND request->'mailbox'->>'connectionId'=$3",[...this.scope(),id]);
    },true);return this.list();
  }
  async request(connection:z.infer<typeof mailboxConnectionSchema>,token:string,path:string,signal:AbortSignal,method='GET',body?:unknown){
    const base=connection.provider==='google'?'https://gmail.googleapis.com':'https://graph.microsoft.com',url=new URL(path,base);
    const allowed=connection.provider==='google'?url.pathname.startsWith('/gmail/v1/users/me/'):url.pathname==='/v1.0/me'||url.pathname.startsWith('/v1.0/me/');
    if(url.origin!==base||!allowed||url.username||url.password)throw new OperationError('OFE_MAILBOX_SCOPE','Native mailbox requests must remain on the authorized self-only provider path.',403);
    if(/\/(?:send|sendMail|messages\/[^/]+\/send)(?:\/|$)/i.test(url.pathname))throw new OperationError('OFE_MAILBOX_SEND','Sending mail is not implemented or permitted by this workbench.',403);
    return requestJson(url.toString(),{method,headers:{Authorization:`Bearer ${token}`,Accept:'application/json',...(connection.provider==='outlook'?{Prefer:'outlook.body-content-type="text", IdType="ImmutableId"'}:{}),...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})},AbortSignal.any([signal,AbortSignal.timeout(30_000)]));
  }
  async identity(connection:z.infer<typeof mailboxConnectionSchema>,token:string,signal:AbortSignal){
    if(connection.provider==='google'){const result=z.object({emailAddress:z.email()}).parse(await this.request(connection,token,'/gmail/v1/users/me/profile',signal));return{email:result.emailAddress.toLowerCase(),id:result.emailAddress.toLowerCase()};}
    const result=z.object({id:z.string().min(1).max(500),mail:z.email().nullable().optional(),userPrincipalName:z.email().optional()}).parse(await this.request(connection,token,'/v1.0/me?$select=id,mail,userPrincipalName',signal));
    const email=result.mail??result.userPrincipalName;if(!email)throw new OperationError('OFE_MAILBOX_IDENTITY','The native mailbox did not prove its owner email. No identity was guessed.',502);
    return{email:email.toLowerCase(),id:result.id};
  }
  async validate(request:RunRequest){
    requireWrite(this.repository.principal);
    if(!request.mailbox||request.accountId||request.connectorIds.length)throw new OperationError('OFE_MAILBOX_REQUEST','Native scans use one private mailbox, no customer override and no generic tool permissions.');
    const input=mailboxScanRequestSchema.parse(request.mailbox),connection=await this.connection(input.connectionId);
    if(!connection.connected||connection.version!==input.expectedVersion||input.expectedAuthorizationGeneration!==undefined&&connection.authorizationGeneration!==input.expectedAuthorizationGeneration)throw new OperationError('OFE_MAILBOX_STALE','The mailbox disconnected or its exact authorization/source settings changed. Reload before scanning.',409);
    return connection;
  }
  private async liveWith(client:PoolClient,connection:z.infer<typeof mailboxConnectionSchema>,runId?:string){
    const current=await client.query('SELECT 1 FROM mailbox_connections WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND version=$4 AND authorization_generation=$5 AND is_connected=true FOR SHARE',[...this.scope(),connection.id,connection.version,connection.authorizationGeneration]);
    if(!current.rowCount)throw new OperationError('OFE_MAILBOX_STALE','Native mailbox authorization or source scope changed. No stale message was admitted.',409);
    if(runId&&!(await client.query("SELECT 1 FROM jobs WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND status='running' AND cancellation_requested=false AND lease_expires_at>now() FOR UPDATE",[...this.scope(),runId])).rowCount)throw new OperationError('OFE_CANCELLED','Native mailbox scanning was cancelled.',409);
  }
  async live(connection:z.infer<typeof mailboxConnectionSchema>){return this.repository.transaction(client=>this.liveWith(client,connection));}
  private async admit(connection:z.infer<typeof mailboxConnectionSchema>,selfEmail:string,message:MailEvidence,runId:string,signal:AbortSignal){
    const settings=connection.settings;
    if(message.automatic||message.copied||!message.recipients.includes(selfEmail))return;
    const selfDomain=selfEmail.split('@')[1]!,senderDomain=message.sender.split('@')[1]!;
    if(message.sender===selfEmail)return;
    await this.repository.transaction(async client=>{
      signal.throwIfAborted();await this.liveWith(client,connection,runId);
      const sourceId=hash({provider:connection.provider,self:selfEmail,source:message.sourceId});
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`${this.scope().join(':')}:mail-source:${sourceId}`]);
      if((await client.query('SELECT 1 FROM mailbox_messages WHERE workspace_id=$1 AND user_id=$2 AND source_id=$3 LIMIT 1',[...this.scope(),sourceId])).rowCount)return;
      const accounts=(await client.query('SELECT body FROM accounts WHERE workspace_id=$1 FOR SHARE',[this.repository.principal.workspaceId])).rows.map(row=>accountSchema.parse(row.body));
      const accountIds=accounts.filter(account=>account.emailDomains?.some(domain=>domain.toLowerCase()===senderDomain)).map(account=>account.id);
      const internal=settings.internalRequests&&!publicMail.has(selfDomain)&&senderDomain===selfDomain;
      if(!accountIds.length&&!internal)return;
      let kind:z.infer<typeof mailboxMessageSchema>['kind']=accountIds.length?'customer-request':'internal-request';
      if(settings.detectReplies&&accountIds.length){
        const followups=await client.query("SELECT id,account_id,body,version,updated_at FROM customer_followups WHERE workspace_id=$1 AND created_by=$2 AND reviewed_by=$2 AND body->>'status'='sent' AND body->'mailbox'->>'provider'=$3 AND body->'mailbox'->>'threadId'=$4 AND body->'mailbox'->>'selfEmail'=$5 FOR UPDATE",[...this.scope(),connection.provider,message.threadId,selfEmail]);
        for(const row of followups.rows){
          const recipients=z.array(z.email()).safeParse(row.body.mailbox?.requesters);
          if(!accountIds.includes(row.account_id)||!recipients.success||!recipients.data.map(value=>value.toLowerCase()).includes(message.sender)||Date.parse(message.receivedAt)<=new Date(row.updated_at).getTime())continue;
          await client.query("UPDATE customer_followups SET body=body||$4::jsonb,version=version+1,updated_at=now() WHERE workspace_id=$1 AND id=$2 AND body->>'status'='sent' AND version=$3",[this.repository.principal.workspaceId,row.id,row.version,JSON.stringify({status:'replied',replyEvidence:{connectionId:connection.id,messageId:message.sourceId,receivedAt:message.receivedAt,sender:message.sender}})]);
          kind='reply';
        }
      }
      if(kind!=='reply'&&!actionableMail(message.text)){if(!settings.privateTriage)return;kind='triage';}
      const data={...message,sourceId,threadId:message.threadId,selfEmail,accountIds,kind,authorizationGeneration:connection.authorizationGeneration};
      await client.query('INSERT INTO mailbox_messages(workspace_id,user_id,id,connection_id,source_id,body) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(workspace_id,user_id,connection_id,source_id) DO NOTHING',[...this.scope(),randomUUID(),connection.id,sourceId,{...data,externalId:message.sourceId}]);
    },true);
  }
  async scan(request:RunRequest,signal:AbortSignal,emit:(event:RunEvent)=>Promise<void>){
    const connection=await this.validate(request),access=await this.authorization().access(connection.id),self=await this.identity(connection,access.token,signal);
    if(connection.authorizationGeneration!==access.connection.authorizationGeneration||connection.selfEmail&&connection.selfEmail!==self.email||connection.selfId&&connection.selfId!==self.id)throw new OperationError('OFE_MAILBOX_IDENTITY','Mailbox identity changed without a fresh reviewed authorization. Reconnect.',409);
    const end=new Date(),start=new Date(end.getTime()-connection.settings.lookbackDays*86400_000);
    const failures:{sourceId:string;error:ReturnType<typeof appError>}[]=[];let considered=0,partial=false;
    await emit({runId:request.runId,type:'progress',message:`Reading ${connection.provider} inbox evidence with its native OAuth grant...`});
    const messages:unknown[]=[];
    if(connection.provider==='google'){
      const query=new URLSearchParams({q:`in:inbox after:${Math.floor(start.getTime()/1000)} before:${Math.floor(end.getTime()/1000)}`,maxResults:String(connection.settings.maxMessages)});
      const page=z.object({messages:z.array(z.object({id:z.string().min(1).max(500)})).max(50).optional(),resultSizeEstimate:z.number().int().nonnegative(),nextPageToken:z.string().optional()}).parse(await this.request(connection,access.token,`/gmail/v1/users/me/messages?${query}`,signal));
      if(page.resultSizeEstimate>0&&!page.messages)throw new OperationError('OFE_MAILBOX_RESPONSE','The native inbox reported messages but omitted their identities.',502);
      partial=Boolean(page.nextPageToken);
      for(const row of page.messages??[]){
        try{signal.throwIfAborted();messages.push(await this.request(connection,access.token,`/gmail/v1/users/me/messages/${encodeURIComponent(row.id)}?format=full`,signal));}
        catch(error){signal.throwIfAborted();logFailure('Native Gmail message read',error);failures.push({sourceId:row.id,error:appError(error)});}
      }
    }else{
      const query=new URLSearchParams({'$filter':`receivedDateTime ge ${start.toISOString()} and receivedDateTime lt ${end.toISOString()}`,'$orderby':'receivedDateTime desc','$top':String(connection.settings.maxMessages),'$select':'id,conversationId,subject,from,toRecipients,ccRecipients,body,receivedDateTime,webLink,internetMessageId,internetMessageHeaders'});
      const page=z.object({value:z.array(z.unknown()).max(50),'@odata.nextLink':z.string().optional()}).parse(await this.request(connection,access.token,`/v1.0/me/mailFolders/inbox/messages?${query}`,signal));messages.push(...page.value);partial=Boolean(page['@odata.nextLink']);
    }
    for(const raw of messages){
      try{
        signal.throwIfAborted();const message=connection.provider==='google'?googleMailEvidence(raw):outlookMailEvidence(raw);
        considered++;if(Date.parse(message.receivedAt)<start.getTime()||Date.parse(message.receivedAt)>=end.getTime())continue;
        await this.admit(connection,self.email,message,request.runId,signal);
      }catch(error){signal.throwIfAborted();if(error instanceof OperationError&&['OFE_CANCELLED','OFE_MAILBOX_STALE'].includes(error.code))throw error;logFailure('Native mailbox evidence admission',error);failures.push({sourceId:typeof raw==='object'&&raw!==null&&'id'in raw&&typeof raw.id==='string'?raw.id:'unparsed-message',error:appError(error)});}
    }
    const coverage=`Native ${connection.provider} inbox: ${considered} messages considered in ${connection.settings.lookbackDays} days; limit ${connection.settings.maxMessages}. ${partial?'More provider results exist; this is a bounded partial window.':'The returned page is complete.'} ${failures.length} source failures. Only original explicit self-recipient requests from saved customer domains${connection.settings.internalRequests?' or explicitly enabled same-business-domain senders':''} are admitted. No message is sent.`;
    if(partial||failures.length)await new NotificationService(this.repository).add({code:'OFE_MAILBOX_PARTIAL',message:coverage,level:'warning',view:'discovery',groupKey:`mailbox:${connection.id}`});
    await this.repository.transaction(async client=>{
      signal.throwIfAborted();await this.liveWith(client,connection,request.runId);
      await client.query('UPDATE mailbox_connections SET self_email=$4,self_id=$6,last_scan_at=now(),coverage=$5 WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[...this.scope(),connection.id,self.email,coverage,self.id]);
      await client.query("UPDATE jobs SET status='completed',result=$4,progress=$5,updated_at=now() WHERE workspace_id=$1 AND user_id=$2 AND id=$3",[...this.scope(),request.runId,{considered,partial:partial||failures.length>0,failures,coverage},partial||failures.length?'Native mailbox scan completed with partial-source diagnostics':'Native mailbox scan ready for review']);
    });
  }
  async review(id:string,input:unknown){
    requireWrite(this.repository.principal);
    const data=z.object({expectedVersion:z.number().int().positive(),action:z.enum(['followup','reminder','ignore']),accountId:z.uuid().optional()}).strict().parse(input);
    await this.repository.transaction(async client=>{
      const row=(await client.query("SELECT * FROM mailbox_messages WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND status='pending' AND version=$4 FOR UPDATE",[...this.scope(),id,data.expectedVersion])).rows[0];
      if(!row)throw new OperationError('OFE_MAILBOX_MESSAGE_STALE','The private source was already reviewed or changed.',409);
      const message=this.messageRow(row),connection=await client.query('SELECT self_email,provider FROM mailbox_connections WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND is_connected=true AND authorization_generation=$4 FOR SHARE',[...this.scope(),message.connectionId,message.authorizationGeneration]);
      if(connection.rows[0]?.self_email!==message.selfEmail)throw new OperationError('OFE_MAILBOX_IDENTITY','The mailbox identity changed after discovery. Scan its current scope again.',409);
      if(data.action==='followup'){
        const accountId=data.accountId??(message.accountIds.length===1?message.accountIds[0]:undefined);
        if(!accountId||!message.accountIds.includes(accountId)||message.kind!=='customer-request')throw new OperationError('OFE_MAILBOX_CUSTOMER','Choose one observed customer for this original customer request. Private/internal triage is never promoted into customer work.',409);
        const account=(await client.query('SELECT body FROM accounts WHERE workspace_id=$1 AND id=$2 FOR SHARE',[this.repository.principal.workspaceId,accountId])).rows[0];
        if(!account||!accountSchema.parse(account.body).emailDomains?.some(domain=>domain.toLowerCase()===message.sender.split('@')[1]))throw new OperationError('OFE_MAILBOX_CUSTOMER','The source sender no longer matches the saved customer domain.',409);
        await client.query("INSERT INTO customer_followups(workspace_id,id,account_id,body,source_quote,source_fingerprint,created_by) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING",[this.repository.principal.workspaceId,randomUUID(),accountId,{title:message.subject||'Reviewed customer mailbox request',body:'',status:'pending',channel:'email',tasks:[],requester:message.sender,recipient:message.sender,sourceRef:`mailbox:${message.connectionId}:${message.sourceId}`,mailbox:{connectionId:message.connectionId,provider:connection.rows[0].provider,threadId:message.threadId,selfEmail:message.selfEmail,requesters:[message.sender]}},authoredMailText(message.text).slice(0,4000),hash({provider:connection.rows[0].provider,self:message.selfEmail,source:row.body.externalId,account:accountId}),this.repository.principal.user.id]);
      }else if(data.action==='reminder'){
        const sourceRef=`mailbox:${message.connectionId}:${message.sourceId}`;
        if((await client.query('SELECT 1 FROM reminder_tombstones WHERE workspace_id=$1 AND user_id=$2 AND source_ref=$3',[...this.scope(),sourceRef])).rowCount)throw new OperationError('OFE_REMINDER_FORGOTTEN','This source remains deliberately suppressed.',409);
        await client.query("INSERT INTO internal_reminders(workspace_id,user_id,id,body,priority,status,position,source_ref) VALUES($1,$2,$3,$4,'medium','open',0,$5) ON CONFLICT DO NOTHING",[...this.scope(),randomUUID(),{title:message.subject||'Reviewed mailbox reminder',description:authoredMailText(message.text).slice(0,4000),status:'open',priority:'medium',sourceRef},sourceRef]);
      }
      await client.query('UPDATE mailbox_messages SET status=$4,version=version+1 WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[...this.scope(),id,data.action==='ignore'?'ignored':'applied']);
      await client.query('INSERT INTO audit_events(workspace_id,user_id,action,target_id,metadata) VALUES($1,$2,$3,$4,$5)',[...this.scope(),`mailbox.source.${data.action}`,id,{accountId:data.accountId}]);
    },true);return this.list();
  }
}
export class MailboxRunner{
  private readonly controller=new AbortController();
  constructor(readonly service:MailboxService,readonly request:RunRequest,readonly emit:(event:RunEvent)=>Promise<void>){}
  cancelAll(){this.controller.abort();}
  invalidateRecord(){this.cancelAll();}
  invalidateProvider(){}
  invalidateConnector(id:string){if(id===this.request.mailbox?.connectionId)this.cancelAll();}
  async run(request:RunRequest){await this.service.scan(request,AbortSignal.any([this.controller.signal,AbortSignal.timeout(300_000)]),this.emit);}
}
