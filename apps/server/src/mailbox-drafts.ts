import {createHash,randomUUID} from 'node:crypto';
import {z} from 'zod';
import type {PoolClient} from 'pg';
import {accountSchema} from '@ofe/contracts';
import {mailboxDraftInputSchema,mailboxDraftSchema} from '@ofe/contracts/domain';
import {WorkspaceRepository} from './repository.js';
import {MailboxService} from './mailboxes.js';
import {googleMailEvidence} from './mailbox-evidence.js';
import {requireWrite} from './database.js';
import {OperationError,logFailure} from './errors.js';

const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const canonical=(text:string)=>text.normalize('NFC').replace(/\r\n/g,'\n').trim();
const payloadSchema=mailboxDraftInputSchema.safeExtend({
  authorizationGeneration:z.number().int().nonnegative(),selfEmail:z.email(),selfId:z.string().min(1),followupHash:z.string(),effectHash:z.string(),sourceApplied:z.boolean().optional(),
});
export class MailboxDraftService{
  private readonly mailboxes:MailboxService;
  constructor(readonly repository:WorkspaceRepository){this.mailboxes=new MailboxService(repository);}
  private scope(){return[this.repository.principal.workspaceId,this.repository.principal.user.id];}
  private row(row:Record<string,unknown>){const data=payloadSchema.parse(row.body);return mailboxDraftSchema.parse({...data,id:row.id,status:row.status,version:row.version,accountId:row.account_id,expiresAt:new Date(String(row.expires_at)).toISOString(),providerDraftId:row.provider_draft_id??undefined,error:row.error??undefined});}
  async list(){
    return this.repository.transaction(async client=>{
      await client.query("UPDATE mailbox_drafts SET status='unknown',version=version+1,error='Draft dispatch was interrupted. Reconcile native evidence; do not create another copy.',updated_at=now() WHERE workspace_id=$1 AND user_id=$2 AND status='dispatched' AND updated_at<now()-interval '2 minutes'",this.scope());
      return(await client.query('SELECT * FROM mailbox_drafts WHERE workspace_id=$1 AND user_id=$2 ORDER BY created_at DESC LIMIT 100',this.scope())).rows.map(row=>this.row(row));
    });
  }
  private async sourceWith(client:PoolClient,id:string,version:number){
    const row=(await client.query("SELECT * FROM customer_followups WHERE workspace_id=$1 AND id=$2 AND version=$3 AND reviewed_by=$4 AND body->>'channel'='email' AND body->>'status'='pending' FOR SHARE",[this.repository.principal.workspaceId,id,version,this.repository.principal.user.id])).rows[0];
    if(!row)throw new OperationError('OFE_MAILBOX_REVIEW','First explicitly review/save this pending email follow-up as yourself, then reload its current version before creating a mailbox draft.',409);
    const account=(await client.query('SELECT body FROM accounts WHERE workspace_id=$1 AND id=$2 FOR SHARE',[this.repository.principal.workspaceId,row.account_id])).rows[0];
    if(!account)throw new OperationError('OFE_NOT_FOUND','Follow-up customer not found.',404);
    return{row,account:accountSchema.parse(account.body),fingerprint:hash({id:row.id,version:row.version,body:row.body,account:account.body})};
  }
  async preview(input:unknown,signal=AbortSignal.timeout(120_000)){
    requireWrite(this.repository.principal);
    const data=mailboxDraftInputSchema.parse(input),connection=await this.mailboxes.connection(data.connectionId);
    if(!connection.connected||!connection.writeEnabled)throw new OperationError('OFE_MAILBOX_DRAFT_SCOPE','Connect a mailbox with explicitly requested draft permission. Read-only mailbox access cannot create drafts.',403);
    const access=await this.mailboxes.authorization().access(connection.id),self=await this.mailboxes.identity(connection,access.token,signal);
    if(connection.authorizationGeneration!==access.connection.authorizationGeneration)throw new OperationError('OFE_MAILBOX_STALE','Mailbox authorization changed before draft preview.',409);
    const id=randomUUID();
    await this.repository.transaction(async client=>{
      signal.throwIfAborted();const source=await this.sourceWith(client,data.followupId,data.expectedFollowupVersion);
      if(data.to.some(email=>email.toLowerCase()===self.email||!source.account.emailDomains?.some(domain=>domain.toLowerCase()===email.split('@')[1]!.toLowerCase())))throw new OperationError('OFE_MAILBOX_RECIPIENT','Every recipient must match this saved customer’s current email domains and cannot be the mailbox owner. No recipient is inferred from draft text.',403);
      const current=await client.query('SELECT 1 FROM mailbox_connections WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND authorization_generation=$4 AND is_connected AND write_enabled FOR SHARE',[...this.scope(),connection.id,connection.authorizationGeneration]);
      if(!current.rowCount)throw new OperationError('OFE_MAILBOX_STALE','Mailbox authorization changed before saving the preview.',409);
      const effectHash=hash({connectionId:connection.id,self:self.email,to:data.to.map(email=>email.toLowerCase()).sort(),subject:data.subject,body:data.body});
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`${this.scope().join(':')}:mail-draft:${data.followupId}`]);
      if((await client.query("SELECT 1 FROM mailbox_drafts WHERE workspace_id=$1 AND user_id=$2 AND followup_id=$3 AND (status IN ('unknown','dispatched') OR status='completed' AND body->>'effectHash'=$4) LIMIT 1",[...this.scope(),data.followupId,effectHash])).rowCount)throw new OperationError('OFE_MAILBOX_DRAFT_DUPLICATE','This draft is already confirmed, or a previous dispatch is unresolved. Inspect/reconcile the native draft before creating another copy.',409);
      await client.query("INSERT INTO mailbox_drafts(workspace_id,user_id,id,connection_id,followup_id,account_id,body,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,now()+interval '10 minutes')",[...this.scope(),id,connection.id,data.followupId,source.account.id,{...data,to:data.to.map(email=>email.toLowerCase()),selfEmail:self.email,selfId:self.id,authorizationGeneration:connection.authorizationGeneration,followupHash:source.fingerprint,effectHash}]);
    });return this.list();
  }
  private async proof(id:string,connection:Awaited<ReturnType<MailboxService['connection']>>,token:string,providerId:string,expected:z.infer<typeof payloadSchema>,signal:AbortSignal){
    if(connection.provider==='google'){
      const result=z.object({id:z.string(),message:z.unknown()}).parse(await this.mailboxes.request(connection,token,`/gmail/v1/users/me/drafts/${encodeURIComponent(providerId)}?format=full`,signal));
      const message=googleMailEvidence(result.message);
      if(result.id!==providerId||message.sender!==expected.selfEmail||message.subject!==expected.subject||canonical(message.text)!==canonical(expected.body)||hash(message.recipients.toSorted())!==hash(expected.to.toSorted())||message.internetMessageId!==`<ofe-${id}@open-field-engineer.invalid>`)throw new OperationError('OFE_MAILBOX_DRAFT_PROOF','Native Gmail did not confirm the exact owned draft, recipients, subject, body and reconciliation identity.',409);
      return{providerDraftId:result.id,threadId:message.threadId};
    }
    const result=z.object({id:z.string(),isDraft:z.literal(true),conversationId:z.string(),subject:z.string(),body:z.object({contentType:z.enum(['text','html']),content:z.string()}),toRecipients:z.array(z.object({emailAddress:z.object({address:z.email()})})),internetMessageHeaders:z.array(z.object({name:z.string(),value:z.string()}))}).parse(await this.mailboxes.request(connection,token,`/v1.0/me/messages/${encodeURIComponent(providerId)}?$select=id,isDraft,conversationId,subject,body,toRecipients,internetMessageHeaders`,signal));
    const header=result.internetMessageHeaders.find(header=>header.name.toLowerCase()==='x-open-field-engineer-action')?.value;
    if(result.id!==providerId||result.subject!==expected.subject||result.body.contentType!=='text'||canonical(result.body.content)!==canonical(expected.body)||hash(result.toRecipients.map(recipient=>recipient.emailAddress.address.toLowerCase()).toSorted())!==hash(expected.to.toSorted())||header!==id)throw new OperationError('OFE_MAILBOX_DRAFT_PROOF','Native Outlook did not confirm the exact owned draft and reconciliation marker.',409);
    return{providerDraftId:result.id,threadId:result.conversationId};
  }
  async confirm(id:string,input:unknown,signal=AbortSignal.timeout(180_000),reconcile=false){
    requireWrite(this.repository.principal);const decision=z.object({expectedVersion:z.number().int().positive(),confirmed:z.literal(true)}).strict().parse(input);
    const saved=await this.repository.transaction(async client=>{
      const row=(await client.query('SELECT * FROM mailbox_drafts WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[...this.scope(),id])).rows[0];
      if(!row||row.status!==(reconcile?'unknown':'preview')||row.version!==decision.expectedVersion||!reconcile&&new Date(row.expires_at).getTime()<=Date.now())throw new OperationError('OFE_MAILBOX_DRAFT_STALE','This draft preview was changed, consumed or expired. Unknown writes are never replayed.',409);
      return{row,data:payloadSchema.parse(row.body)};
    });
    const connection=await this.mailboxes.connection(saved.data.connectionId);
    if(!connection.connected||!connection.writeEnabled||!reconcile&&connection.authorizationGeneration!==saved.data.authorizationGeneration)throw new OperationError('OFE_MAILBOX_STALE','The authorized mailbox changed after preview. No draft was dispatched.',409);
    const access=await this.mailboxes.authorization().access(connection.id),self=await this.mailboxes.identity(connection,access.token,signal);
    if(self.email!==saved.data.selfEmail||self.id!==saved.data.selfId)throw new OperationError('OFE_MAILBOX_IDENTITY','The native mailbox owner changed after confirmation.',409);
    let dispatched=false,providerId:unknown=saved.row.provider_draft_id;
    try{
      if(!reconcile){
        await this.repository.transaction(async client=>{
          signal.throwIfAborted();const current=await this.sourceWith(client,saved.data.followupId,saved.data.expectedFollowupVersion);
          if(current.fingerprint!==saved.data.followupHash)throw new OperationError('OFE_MAILBOX_DRAFT_STALE','The selected source/customer changed after preview.',409);
          const live=await client.query('SELECT 1 FROM mailbox_connections WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND is_connected AND write_enabled AND authorization_generation=$4 FOR SHARE',[...this.scope(),connection.id,saved.data.authorizationGeneration]);if(!live.rowCount)throw new OperationError('OFE_MAILBOX_STALE','Mailbox authorization changed before dispatch.',409);
          const result=await client.query("UPDATE mailbox_drafts SET status='dispatched',version=version+1,updated_at=now() WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND version=$4 AND status='preview' AND expires_at>now() RETURNING id",[...this.scope(),id,decision.expectedVersion]);
          if(!result.rowCount)throw new OperationError('OFE_MAILBOX_DRAFT_STALE','The single-use draft preview was already consumed.',409);
          await client.query("INSERT INTO audit_events(workspace_id,user_id,action,target_id,metadata) VALUES($1,$2,'mailbox.draft.dispatched',$3,$4)",[...this.scope(),id,{accountId:current.account.id,connectionId:connection.id}]);
        });dispatched=true;
        await this.mailboxes.live(connection);
        const subject=Buffer.from(saved.data.subject).toString('base64');
        const mime=`From: ${saved.data.selfEmail}\r\nTo: ${saved.data.to.join(', ')}\r\nSubject: =?UTF-8?B?${subject}?=\r\nMessage-ID: <ofe-${id}@open-field-engineer.invalid>\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${Buffer.from(saved.data.body).toString('base64').match(/.{1,76}/g)?.join('\r\n')??''}\r\n`;
        const payload=connection.provider==='google'?{message:{raw:Buffer.from(mime).toString('base64url')}}:{subject:saved.data.subject,body:{contentType:'Text',content:saved.data.body},toRecipients:saved.data.to.map(address=>({emailAddress:{address}})),internetMessageHeaders:[{name:'X-Open-Field-Engineer-Action',value:id}]};
        const created=z.object({id:z.string().min(1).max(500)}).parse(await this.mailboxes.request(connection,access.token,connection.provider==='google'?'/gmail/v1/users/me/drafts':'/v1.0/me/messages',signal,'POST',payload));providerId=created.id;
        await this.repository.transaction(client=>client.query("UPDATE mailbox_drafts SET provider_draft_id=$4 WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND status='dispatched'",[...this.scope(),id,providerId]));
      }else if(!providerId){
        if(connection.provider==='google'){
          const query=new URLSearchParams({q:`rfc822msgid:ofe-${id}@open-field-engineer.invalid`,maxResults:'50'});
          const found=z.object({drafts:z.array(z.object({id:z.string()})).max(50).default([])}).parse(await this.mailboxes.request(connection,access.token,`/gmail/v1/users/me/drafts?${query}`,signal));
          if(found.drafts.length!==1)throw new OperationError('OFE_MAILBOX_DRAFT_UNKNOWN','No unique native draft with this reconciliation identity was observed. Nothing was resent.',409);providerId=found.drafts[0]!.id;
        }else{
          const found=z.object({value:z.array(z.object({id:z.string(),internetMessageHeaders:z.array(z.object({name:z.string(),value:z.string()})).default([])})).max(50)}).parse(await this.mailboxes.request(connection,access.token,'/v1.0/me/mailFolders/drafts/messages?$top=50&$select=id,internetMessageHeaders',signal));
          const matches=found.value.filter(message=>message.internetMessageHeaders.some(header=>header.name.toLowerCase()==='x-open-field-engineer-action'&&header.value===id));
          if(matches.length!==1)throw new OperationError('OFE_MAILBOX_DRAFT_UNKNOWN','No unique native draft marker was observed in the bounded page. Nothing was resent.',409);providerId=matches[0]!.id;
        }
      }
      const proof=await this.proof(id,connection,access.token,z.string().parse(providerId),saved.data,signal);
      await this.mailboxes.live(connection);
      await this.repository.transaction(async client=>{
        signal.throwIfAborted();
        const row=await client.query("UPDATE mailbox_drafts SET status='completed',provider_draft_id=$4,error=NULL,version=version+1,updated_at=now() WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND status=$5 AND version=$6 RETURNING id",[...this.scope(),id,proof.providerDraftId,reconcile?'unknown':'dispatched',reconcile?decision.expectedVersion:decision.expectedVersion+1]);
        if(!row.rowCount)throw new OperationError('OFE_MAILBOX_DRAFT_STALE','The native outcome returned after local draft state changed. Verify its external outcome.',409);
        const linked=await client.query("UPDATE customer_followups SET body=body||$4::jsonb,version=version+1,updated_at=now() WHERE workspace_id=$1 AND id=$2 AND version=$3 AND reviewed_by=$5",[this.repository.principal.workspaceId,saved.data.followupId,saved.data.expectedFollowupVersion,JSON.stringify({mailbox:{connectionId:connection.id,provider:connection.provider,threadId:proof.threadId,selfEmail:self.email,requesters:saved.data.to},mailboxDraft:{id,providerId:proof.providerDraftId,createdAt:new Date().toISOString(),sent:false}}),this.repository.principal.user.id]);
        await client.query("UPDATE mailbox_drafts SET body=jsonb_set(body,'{sourceApplied}',to_jsonb($4::boolean)) WHERE workspace_id=$1 AND user_id=$2 AND id=$3",[...this.scope(),id,Boolean(linked.rowCount)]);
        await client.query("INSERT INTO audit_events(workspace_id,user_id,action,target_id,metadata) VALUES($1,$2,'mailbox.draft.confirmed-not-sent',$3,$4)",[...this.scope(),id,{providerDraftId:proof.providerDraftId,followupId:saved.data.followupId,reconciled:reconcile}]);
      });
    }catch(error){
      logFailure('Native mailbox draft',error);
      if(dispatched)await this.repository.transaction(client=>client.query("UPDATE mailbox_drafts SET status='unknown',error='Native draft dispatch is uncertain. Reconcile the provider; never resend this action automatically.',version=version+1,updated_at=now() WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND status='dispatched'",[...this.scope(),id]));
      if(dispatched||reconcile)throw new OperationError('OFE_MAILBOX_DRAFT_UNKNOWN','The native draft outcome could not be proven. Inspect/reconcile its private history and provider draft; nothing was sent or automatically repeated.',409);
      throw error instanceof OperationError?error:new OperationError('OFE_MAILBOX_DRAFT_UNKNOWN','Native draft verification failed. Check its private action history before retrying.',409);
    }
    return this.list();
  }
}
