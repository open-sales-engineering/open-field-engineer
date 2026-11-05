import {createHash,randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {z} from 'zod';
import type {PoolClient} from 'pg';
import {accountSchema,connectorConfigSchema,type RunRequest,type RunEvent} from '@ofe/contracts';
import {chatSettingsSchema,chatIdentitySchema,chatConnectionSchema,chatMessageSchema,chatScanRequestSchema} from '@ofe/contracts/domain';
import {WorkspaceRepository} from './repository.js';
import {requireWrite} from './database.js';
import {OperationError,appError,logFailure} from './errors.js';
import {NativeAuthorizationService,nativeOAuthConfiguration} from './native-oauth.js';
import {nativeApiRead} from './native-api.js';
import {responseJson} from './api-tools.js';
import {slackChatEvidence,teamsChatEvidence,actionableChat,type ChatEvidence} from './chat-evidence.js';
import {matchCustomers} from './discovery.js';
import {ReminderService} from './reminders.js';
import {NotificationService} from './experience.js';

const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const slackConversation=z.string().regex(/^[CDG][A-Z0-9]{4,32}$/);
type Connection=z.infer<typeof chatConnectionSchema>;
type Identity=z.infer<typeof chatIdentitySchema>;
type Read=(path:string,parameters?:Record<string,string>)=>Promise<unknown>;
type Profile={id:string;email:string;namespace?:string};
interface Observed{evidence:ChatEvidence;sender:Profile;internal:boolean;conversationId:string;conversationLabel:string;privacy:'public'|'private'|'direct'}
const sourceKey=(provider:string,self:Identity,conversationId:string,messageId:string)=>hash({provider,namespace:self.namespace,self:self.id,conversationId,messageId});
export class ChatSourceService{
  constructor(readonly repository:WorkspaceRepository){}
  private scope(){return[this.repository.principal.workspaceId,this.repository.principal.user.id];}
  authorization(){return new NativeAuthorizationService(this.repository,'chat',async(client,id)=>{
    await client.query("DELETE FROM chat_messages WHERE workspace_id=$1 AND user_id=$2 AND connection_id=$3 AND status='pending'",[...this.scope(),id]);
    await client.query('UPDATE chat_connections SET self_identity=NULL WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[...this.scope(),id]);
  });}
  private connectionRow(row:Record<string,unknown>){return chatConnectionSchema.parse({id:row.id,incarnation:row.incarnation,provider:row.provider==='outlook'?'teams':'slack',label:row.label,connected:row.is_connected,version:row.version,authorizationGeneration:row.authorization_generation,settings:row.settings,self:row.self_identity??undefined,lastScanAt:row.last_scan_at?new Date(String(row.last_scan_at)).toISOString():undefined,coverage:row.coverage??undefined});}
  private messageRow(row:Record<string,unknown>){return chatMessageSchema.parse({...z.record(z.string(),z.unknown()).parse(row.body),id:row.id,connectionId:row.connection_id,sourceId:row.source_id,status:row.status,version:row.version});}
  async list(){return this.repository.transaction(async client=>{
    const connections=(await client.query('SELECT * FROM chat_connections WHERE workspace_id=$1 AND user_id=$2 ORDER BY created_at,id',this.scope())).rows.map(row=>this.connectionRow(row));
    for(const connection of connections)await client.query("DELETE FROM chat_messages WHERE workspace_id=$1 AND user_id=$2 AND connection_id=$3 AND (body->>'occurredAt')::timestamptz<now()-make_interval(days=>$4)",[...this.scope(),connection.id,connection.settings.retentionDays]);
    return{connections,messages:(await client.query('SELECT * FROM chat_messages WHERE workspace_id=$1 AND user_id=$2 ORDER BY created_at DESC,id LIMIT 200',this.scope())).rows.map(row=>this.messageRow(row))};
  });}
  async connection(id:string){return this.repository.transaction(async client=>{const row=(await client.query('SELECT * FROM chat_connections WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[...this.scope(),id])).rows[0];if(!row)throw new OperationError('OFE_NOT_FOUND','Private native chat source not found.',404);return this.connectionRow(row);});}
  private async slackWith(client:PoolClient,id:string){
    const raw=(await client.query("SELECT body FROM configurations WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND kind='connector' FOR SHARE",[...this.scope(),id])).rows[0];
    if(!raw)throw new OperationError('OFE_NOT_FOUND','Private Slack API connection not found.',404);
    const config=connectorConfigSchema.parse(raw.body);
    if(config.kind!=='api'||!config.enabled||config.api?.service!=='slack')throw new OperationError('OFE_CHAT_CONNECTION','Native Slack reads require your enabled Slack API connection. Generic/MCP operations are not substituted.',409);
    const credential=(await client.query("SELECT ciphertext FROM credentials WHERE workspace_id=$1 AND user_id=$2 AND owner_id=$3 AND slot='api-key' FOR SHARE",[...this.scope(),id])).rows[0];
    return{config,configHash:hash(config),credentialHash:hash(credential?.ciphertext??config.keyMode)};
  }
  private consent(provider:Connection['provider'],settings:Connection['settings'],privateReadsConfirmed?:boolean){
    if(settings.allowPrivate&&!privateReadsConfirmed)throw new OperationError('OFE_CHAT_PRIVATE','Explicitly authorize private/direct native source reads separately.',403);
    if(provider==='teams'&&!settings.allowPrivate)throw new OperationError('OFE_CHAT_PRIVATE','Teams chats are private. Explicitly authorize their owner-private source cache.',403);
    if(provider==='slack')for(const id of settings.conversationIds)slackConversation.parse(id);
  }
  async create(input:unknown){
    requireWrite(this.repository.principal);
    const data=z.object({provider:z.enum(['slack','teams']),connectorId:z.uuid().optional(),label:z.string().trim().min(1).max(200),settings:chatSettingsSchema,nativeReadsConfirmed:z.literal(true),privateReadsConfirmed:z.boolean().optional()}).strict().parse(input);
    this.consent(data.provider,data.settings,data.privateReadsConfirmed);
    const id=data.provider==='slack'?data.connectorId:randomUUID();if(!id)throw new OperationError('OFE_CHAT_CONNECTION','Select the owned Slack API connection.');
    if(data.provider==='teams'){
      nativeOAuthConfiguration(this.repository.config,'outlook','chat');
    }
    await this.repository.transaction(async client=>{
      if(Number((await client.query('SELECT count(*) AS count FROM chat_connections WHERE workspace_id=$1 AND user_id=$2',this.scope())).rows[0]?.count)>=10)throw new OperationError('OFE_CHAT_LIMIT','At most ten native chat sources may be configured per workspace/user.',409);
      if((await client.query('SELECT 1 FROM chat_connections WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[...this.scope(),id])).rowCount)throw new OperationError('OFE_CHAT_EXISTS','This connection already has a native source. Edit its policy instead.',409);
      if(data.provider==='teams')await this.repository.saveConfigWith(client,'connector',{id,kind:'chat-teams',label:data.label,url:'https://graph.microsoft.com',enabled:true,allowedTools:[],keyMode:'none',authMode:'oauth'});
      const binding=data.provider==='slack'?await this.slackWith(client,id):undefined;
      await client.query('INSERT INTO chat_connections(workspace_id,user_id,id,provider,label,is_connected,settings,config_hash,credential_hash,incarnation) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',[...this.scope(),id,data.provider==='teams'?'outlook':'slack',data.label,data.provider==='slack',data.settings,binding?.configHash??null,binding?.credentialHash??null,randomUUID()]);
    },true);return{...await this.list(),createdConnectionId:id};
  }
  async settings(id:string,input:unknown){
    requireWrite(this.repository.principal);
    const data=z.object({expectedVersion:z.number().int().positive(),settings:chatSettingsSchema,nativeReadsConfirmed:z.literal(true),privateReadsConfirmed:z.boolean().optional()}).strict().parse(input),previous=await this.connection(id);
    this.consent(previous.provider,data.settings,data.privateReadsConfirmed);
    await this.repository.transaction(async client=>{
      const binding=previous.provider==='slack'?await this.slackWith(client,id):undefined;
      const updated=await client.query("UPDATE chat_connections SET settings=$5,version=version+1,config_hash=coalesce($6,config_hash),credential_hash=coalesce($7,credential_hash),self_identity=NULL,is_connected=CASE WHEN provider='slack' THEN true ELSE is_connected END,authorization_generation=authorization_generation+1,updated_at=now() WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND version=$4 RETURNING version",[...this.scope(),id,data.expectedVersion,data.settings,binding?.configHash??null,binding?.credentialHash??null]);
      if(!updated.rowCount)throw new OperationError('OFE_CHAT_STALE','The private native chat policy changed. Reload it.',409);
      await client.query("DELETE FROM chat_messages WHERE workspace_id=$1 AND user_id=$2 AND connection_id=$3 AND status='pending'",[...this.scope(),id]);
      await client.query("UPDATE task_schedules SET is_enabled=false,pending_request=NULL,last_error='Native chat policy changed. Explicitly renew automatic admission.' WHERE workspace_id=$1 AND user_id=$2 AND request->'chatSource'->>'connectionId'=$3",[...this.scope(),id]);
    },true);return this.list();
  }
  async disconnect(id:string){
    requireWrite(this.repository.principal);
    await this.repository.transaction(async client=>{
      const updated=await client.query('UPDATE chat_connections SET is_connected=false,self_identity=NULL,authorization_generation=authorization_generation+1,updated_at=now() WHERE workspace_id=$1 AND user_id=$2 AND id=$3 RETURNING provider',[...this.scope(),id]);
      if(!updated.rowCount)throw new OperationError('OFE_NOT_FOUND','Native chat source not found.',404);
      if(updated.rows[0]?.provider==='outlook')await this.repository.saveSecretWith(client,id,'chat-tokens',null);
      await client.query("DELETE FROM oauth_states WHERE workspace_id=$1 AND user_id=$2 AND owner_id=$3 AND purpose='chat'",[...this.scope(),id]);
      await client.query("DELETE FROM chat_messages WHERE workspace_id=$1 AND user_id=$2 AND connection_id=$3 AND status='pending'",[...this.scope(),id]);
      await client.query("UPDATE task_schedules SET is_enabled=false,pending_request=NULL WHERE workspace_id=$1 AND user_id=$2 AND request->'chatSource'->>'connectionId'=$3",[...this.scope(),id]);
    },true);return this.list();
  }
  async remove(id:string,input:unknown){
    requireWrite(this.repository.principal);const data=z.object({expectedVersion:z.number().int().positive(),confirm:z.literal(true)}).strict().parse(input);
    await this.repository.transaction(async client=>{
      const current=(await client.query('DELETE FROM chat_connections WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND version=$4 RETURNING provider',[...this.scope(),id,data.expectedVersion])).rows[0];
      if(!current)throw new OperationError('OFE_CHAT_STALE','The private source changed or was removed.',409);
      await client.query("DELETE FROM oauth_states WHERE workspace_id=$1 AND user_id=$2 AND owner_id=$3 AND purpose='chat'",[...this.scope(),id]);
      await client.query("DELETE FROM task_schedules WHERE workspace_id=$1 AND user_id=$2 AND request->'chatSource'->>'connectionId'=$3",[...this.scope(),id]);
      if(current.provider==='outlook')await client.query('DELETE FROM configurations WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[...this.scope(),id]);
    },true);return this.list();
  }
  async validate(request:RunRequest){
    requireWrite(this.repository.principal);
    if(!request.chatSource||request.accountId||request.connectorIds.length)throw new OperationError('OFE_CHAT_SCOPE','Native chat discovery uses one owner-private source without customer overrides or generic tools.');
    const input=chatScanRequestSchema.parse(request.chatSource),connection=await this.connection(input.connectionId);
    if(!connection.connected||connection.version!==input.expectedVersion||connection.incarnation!==input.sourceGeneration||input.expectedAuthorizationGeneration!==undefined&&connection.authorizationGeneration!==input.expectedAuthorizationGeneration)throw new OperationError('OFE_CHAT_STALE','The source disconnected, was recreated or its exact authorization/policy changed. Reload it.',409);
    await this.repository.transaction(client=>this.liveWith(client,connection));
    return connection;
  }
  private async liveWith(client:PoolClient,connection:Connection,jobId?:string){
    requireWrite(this.repository.principal);
    const binding=connection.provider==='slack'?await this.slackWith(client,connection.id):undefined;
    if(!binding&&!(await client.query("SELECT 1 FROM configurations WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND kind='connector' AND body->>'kind'='chat-teams' FOR SHARE",[...this.scope(),connection.id])).rowCount)throw new OperationError('OFE_CHAT_STALE','Native Teams configuration changed or was removed.',409);
    const raw=(await client.query('SELECT * FROM chat_connections WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND version=$4 AND authorization_generation=$5 AND incarnation=$6 AND is_connected=true FOR SHARE',[...this.scope(),connection.id,connection.version,connection.authorizationGeneration,connection.incarnation])).rows[0];
    if(!raw)throw new OperationError('OFE_CHAT_STALE','Native chat source authorization or policy changed. No stale evidence was admitted.',409);
    if(binding&&(binding.configHash!==raw.config_hash||binding.credentialHash!==raw.credential_hash))throw new OperationError('OFE_CHAT_STALE','Slack connection or credential changed. Explicitly renew its native source read policy.',409);
    if(jobId&&!(await client.query("SELECT 1 FROM jobs WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND status='running' AND cancellation_requested=false AND lease_expires_at>now() FOR SHARE",[...this.scope(),jobId])).rowCount)throw new OperationError('OFE_CANCELLED','Native chat acquisition was cancelled.',409);
  }
  private async reader(connection:Connection,signal:AbortSignal,jobId:string):Promise<Read>{
    const slack=connection.provider==='slack'?await this.repository.transaction(client=>this.slackWith(client,connection.id)):undefined,access=connection.provider==='teams'?await this.authorization().access(connection.id):undefined;
    if(access&&access.connection.authorizationGeneration!==connection.authorizationGeneration)throw new OperationError('OFE_CHAT_STALE','Native Teams authorization changed.',409);
    return async(path,parameters={})=>{
      signal.throwIfAborted();await this.repository.transaction(client=>this.liveWith(client,connection,jobId));
      let value:unknown;
      if(slack){
        value=await nativeApiRead(this.repository,slack.config,path,parameters,signal,undefined,slack.credentialHash);
        const status=z.object({ok:z.boolean(),error:z.string().max(200).optional()}).parse(value);
        if(!status.ok)throw new OperationError('OFE_CHAT_SLACK',`Native Slack rejected the source read (${status.error??'unknown vendor error'}). Check user-token scopes; MCP was not tried.`,502);
      }else{
        if(!access||!/^\/v1\.0\/(?:me(?:\/|$)|chats\/[^/]+(?:\/(?:members|messages))?$)/.test(path))throw new OperationError('OFE_CHAT_SCOPE','Native Teams reads must remain on fixed self-chat paths.',403);
        const url=new URL(path,'https://graph.microsoft.com');url.search=new URLSearchParams(parameters).toString();
        let response:Response;
        try{response=await fetch(url,{headers:{Authorization:`Bearer ${access.token}`,Accept:'application/json'},method:'GET',redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(30_000)])});}
        catch(error){signal.throwIfAborted();if(error instanceof TypeError||error instanceof Error&&error.name==='TimeoutError')throw new OperationError('OFE_CHAT_NETWORK','Native Teams read failed or redirected. No MCP retry occurred.',502);throw error;}
        value=await responseJson(response,true,signal);
      }
      await this.repository.transaction(client=>this.liveWith(client,connection,jobId));signal.throwIfAborted();return value;
    };
  }
  private async slackIdentity(read:Read){
    const auth=z.object({ok:z.literal(true),user_id:z.string().regex(/^[UW][A-Z0-9]{4,32}$/),team_id:z.string().regex(/^[TE][A-Z0-9]{4,32}$/),bot_id:z.string().optional(),url:z.url().optional()}).parse(await read('/auth.test'));
    if(auth.bot_id)throw new OperationError('OFE_CHAT_IDENTITY','Personal Slack request discovery requires a native human user token, not a bot identity.',403);
    const self=await this.slackUser(read,auth.user_id);
    if(!self||self.namespace!==auth.team_id)throw new OperationError('OFE_CHAT_IDENTITY','Slack did not prove the current native user and workspace.',502);
    const url=auth.url?URL.parse(auth.url):undefined,workspaceUrl=url?.protocol==='https:'&&url.hostname.endsWith('.slack.com')&&!url.username&&!url.password?url.origin:undefined;
    return chatIdentitySchema.parse({id:self.id,email:self.email,namespace:auth.team_id,workspaceUrl});
  }
  private async slackUser(read:Read,id:string):Promise<Profile|undefined>{
    const response=z.object({user:z.object({id:z.string(),team_id:z.string().optional(),is_bot:z.boolean(),is_app_user:z.boolean().optional(),deleted:z.boolean().optional(),profile:z.object({email:z.email().optional()})})}).parse(await read('/users.info',{user:id}));
    if(response.user.id!==id)throw new OperationError('OFE_CHAT_IDENTITY','A native Slack profile did not match the selected original user.',502);
    if(response.user.is_bot||response.user.is_app_user||response.user.deleted)return undefined;
    if(!response.user.profile.email)throw new OperationError('OFE_CHAT_EMAIL','Original requester email was not observed. Grant the appropriate native user email scope; no identity was guessed.',502);
    return{id,email:response.user.profile.email.toLowerCase(),namespace:response.user.team_id};
  }
  private async teamsIdentity(read:Read){
    const user=z.object({id:z.uuid(),mail:z.email().nullable().optional(),userPrincipalName:z.email().optional()}).parse(await read('/v1.0/me',{'$select':'id,mail,userPrincipalName'}));
    const email=user.mail??user.userPrincipalName;if(!email)throw new OperationError('OFE_CHAT_IDENTITY','Native Teams did not prove the current user email.',502);
    return chatIdentitySchema.parse({id:user.id,email:email.toLowerCase(),namespace:'microsoft-graph'});
  }
  private fatal(error:unknown,signal:AbortSignal){signal.throwIfAborted();if(error instanceof OperationError&&['OFE_CHAT_STALE','OFE_CHAT_IDENTITY','OFE_CANCELLED'].includes(error.code))throw error;}
  private async collectSlack(connection:Connection,self:Identity,read:Read,start:Date,end:Date,signal:AbortSignal){
    const settings=connection.settings,warnings:string[]=[],failures:{sourceId:string;code:string;message:string}[]=[],observed:Observed[]=[],users=new Map<string,Profile|undefined>(),ids=[...settings.conversationIds];
    if(settings.discoverConversations){
      const page=z.object({channels:z.array(z.object({id:slackConversation})).max(1000),response_metadata:z.object({next_cursor:z.string().optional()}).optional()}).parse(await read('/conversations.list',{types:settings.allowPrivate?'public_channel,private_channel,im,mpim':'public_channel',exclude_archived:'true',limit:String(settings.maxConversations)}));
      ids.push(...page.channels.map(channel=>channel.id));if(page.response_metadata?.next_cursor)warnings.push('More Slack conversations exist; this bounded discovery page is incomplete.');
    }
    const selected=[...new Set(ids)].slice(0,settings.maxConversations);if(new Set(ids).size>selected.length)warnings.push('Configured/discovered Slack conversations exceed this run limit.');
    let considered=0,successful=0,threads=0;
    for(const id of selected){
      try{
        const info=z.object({channel:z.object({id:slackConversation,name:z.string().max(500).optional(),is_private:z.boolean().optional(),is_im:z.boolean().optional(),is_mpim:z.boolean().optional(),is_member:z.boolean().optional(),context_team_id:z.string().optional(),shared_team_ids:z.array(z.string()).optional()})}).parse(await read('/conversations.info',{channel:id})).channel;
        if(info.id!==id||info.context_team_id&&info.context_team_id!==self.namespace&&!info.shared_team_ids?.includes(self.namespace))throw new OperationError('OFE_CHAT_IDENTITY','The native conversation did not prove the configured Slack workspace.',502);
        const privacy=info.is_im||info.is_mpim?'direct':info.is_private===false?'public':info.is_private===true?'private':undefined;
        if(!privacy)throw new OperationError('OFE_CHAT_PRIVACY','The native Slack response omitted conversation privacy. No public default was assumed.',502);
        if(privacy!=='public'&&!settings.allowPrivate)throw new OperationError('OFE_CHAT_PRIVATE','Private/direct history was not read because this source has no explicit private-access grant.',403);
        if(privacy!=='public'&&!info.is_im&&!info.is_member){
          const members=z.object({members:z.array(z.string()).max(1000),response_metadata:z.object({next_cursor:z.string().optional()}).optional()}).parse(await read('/conversations.members',{channel:id,limit:'100'}));
          if(!members.members.includes(self.id))throw new OperationError('OFE_CHAT_MEMBERSHIP','Native private-group membership was not proved in the bounded member page.',403);
        }
        const parameters={channel:id,limit:String(settings.maxMessages),oldest:String(start.getTime()/1000),latest:String(end.getTime()/1000),inclusive:'true'};
        const page=z.object({messages:z.array(z.unknown()).max(100),has_more:z.boolean().optional(),response_metadata:z.object({next_cursor:z.string().optional()}).optional()}).parse(await read('/conversations.history',parameters));
        if(page.has_more||page.response_metadata?.next_cursor)warnings.push(`Slack ${id}: more source messages exist beyond this bounded page.`);
        const raw=[...page.messages];
        for(const parent of page.messages){
          const thread=z.object({ts:z.string(),reply_count:z.number().int().nonnegative().optional()}).safeParse(parent);if(!thread.success||!thread.data.reply_count)continue;
          if(threads>=settings.maxThreads){warnings.push(`Slack ${id}: additional threads were not acquired within the configured budget.`);break;}threads++;
          const replies=z.object({messages:z.array(z.unknown()).max(100),has_more:z.boolean().optional(),response_metadata:z.object({next_cursor:z.string().optional()}).optional()}).parse(await read('/conversations.replies',{...parameters,ts:thread.data.ts}));
          raw.push(...replies.messages);if(replies.has_more||replies.response_metadata?.next_cursor)warnings.push(`Slack ${id}: a thread reply page is incomplete.`);
        }
        successful++;
        const seen=new Set<string>();
        for(const value of raw){
          try{
            const evidence=slackChatEvidence(value,self.id);considered++;
            if(seen.has(evidence.messageId))continue;seen.add(evidence.messageId);
            if(evidence.automatic||evidence.senderId===self.id||!evidence.text||!info.is_im&&!evidence.mentionsSelf||Date.parse(evidence.occurredAt)<start.getTime()||Date.parse(evidence.occurredAt)>end.getTime())continue;
            if(!users.has(evidence.senderId)){if(users.size>=50)throw new OperationError('OFE_CHAT_BUDGET','Native original-user lookups exceed the fifty-user budget.',413);users.set(evidence.senderId,await this.slackUser(read,evidence.senderId));}
            const sender=users.get(evidence.senderId);if(!sender)continue;
            if(self.workspaceUrl)evidence.url=`${self.workspaceUrl}/archives/${id}/p${evidence.messageId.replace('.','')}`;
            observed.push({evidence,sender,internal:sender.namespace===self.namespace,conversationId:id,conversationLabel:info.name??`Native direct conversation ${id}`,privacy});
          }catch(error){this.fatal(error,signal);logFailure('Native Slack message evidence',error);failures.push({sourceId:`${id}:message`,...appError(error)});}
        }
      }catch(error){this.fatal(error,signal);logFailure('Native Slack conversation',error);failures.push({sourceId:id,...appError(error)});}
    }
    return{observed,warnings,failures,considered,successful};
  }
  private async collectTeams(connection:Connection,self:Identity,read:Read,start:Date,end:Date,signal:AbortSignal){
    const settings=connection.settings,warnings:string[]=[],failures:{sourceId:string;code:string;message:string}[]=[],observed:Observed[]=[];
    const chatSchema=z.object({id:z.string().min(1).max(500),topic:z.string().max(500).nullable().optional(),chatType:z.enum(['oneOnOne','group','meeting'])}),chats=new Map<string,z.infer<typeof chatSchema>>();
    for(const id of settings.conversationIds){
      try{const chat=chatSchema.parse(await read(`/v1.0/chats/${encodeURIComponent(id)}`));if(chat.id!==id)throw new OperationError('OFE_CHAT_IDENTITY','The native Teams conversation did not match its selected identity.',502);chats.set(id,chat);}
      catch(error){this.fatal(error,signal);logFailure('Selected native Teams conversation',error);failures.push({sourceId:id,...appError(error)});}
    }
    if(settings.discoverConversations){
      const page=z.object({value:z.array(chatSchema).max(50),'@odata.nextLink':z.string().optional()}).parse(await read('/v1.0/me/chats',{'$top':String(settings.maxConversations),'$orderby':'lastMessagePreview/createdDateTime desc'}));
      for(const chat of page.value)if(!chats.has(chat.id))chats.set(chat.id,chat);
      if(page['@odata.nextLink'])warnings.push('More own Teams chats exist beyond the bounded discovery page.');
    }
    const selected=[...chats.values()].slice(0,settings.maxConversations);
    if(chats.size>selected.length)warnings.push('Configured/discovered Teams chats exceed this run limit.');
    let successful=0,considered=0;
    for(const chat of selected){
      try{
        if(!settings.allowPrivate)throw new OperationError('OFE_CHAT_PRIVATE','Native Teams private source access was not authorized.',403);
        const members=z.object({value:z.array(z.object({id:z.string(),userId:z.string().optional(),email:z.email().optional(),tenantId:z.uuid().optional()})).max(100),'@odata.nextLink':z.string().optional()}).parse(await read(`/v1.0/chats/${encodeURIComponent(chat.id)}/members`));
        const own=members.value.find(member=>member.userId?.toLowerCase()===self.id.toLowerCase());
        if(!own||members['@odata.nextLink'])throw new OperationError('OFE_CHAT_MEMBERSHIP','A complete native Teams chat roster with the current user was not proved.',403);
        const direct=chat.chatType==='oneOnOne'&&members.value.length===2,roster=new Map(members.value.filter(member=>member.userId).map(member=>[member.userId!.toLowerCase(),member]));
        const messages=z.object({value:z.array(z.unknown()).max(50),'@odata.nextLink':z.string().optional()}).parse(await read(`/v1.0/me/chats/${encodeURIComponent(chat.id)}/messages`,{'$top':String(settings.maxMessages),'$orderby':'createdDateTime desc','$filter':`createdDateTime lt ${end.toISOString()}`}));
        if(messages['@odata.nextLink'])warnings.push(`Teams ${chat.id}: messages beyond the bounded current page were not acquired.`);
        successful++;
        for(const value of messages.value){
          try{
            const evidence=teamsChatEvidence(value,self.id);considered++;
            if(evidence.automatic||evidence.senderId.toLowerCase()===self.id.toLowerCase()||!evidence.text||!direct&&!evidence.mentionsSelf||Date.parse(evidence.occurredAt)<start.getTime()||Date.parse(evidence.occurredAt)>end.getTime())continue;
            const sender=roster.get(evidence.senderId.toLowerCase());
            if(!sender?.email)throw new OperationError('OFE_CHAT_EMAIL','The original Teams sender did not match an observed current member email. No identity was guessed.',502);
            const url=evidence.url?URL.parse(evidence.url):undefined;
            evidence.url=url?.protocol==='https:'&&url.hostname==='teams.microsoft.com'&&!url.username&&!url.password?url.toString():undefined;
            observed.push({evidence,sender:{id:evidence.senderId,email:sender.email.toLowerCase(),namespace:sender.tenantId},internal:Boolean(own.tenantId&&sender.tenantId&&own.tenantId.toLowerCase()===sender.tenantId.toLowerCase()),conversationId:chat.id,conversationLabel:chat.topic??`Native ${chat.chatType} chat`,privacy:direct?'direct':'private'});
          }catch(error){this.fatal(error,signal);logFailure('Native Teams message evidence',error);failures.push({sourceId:`${chat.id}:message`,...appError(error)});}
        }
      }catch(error){this.fatal(error,signal);logFailure('Native Teams conversation',error);failures.push({sourceId:chat.id,...appError(error)});}
    }
    return{observed,warnings,failures,considered,successful};
  }
  async scan(request:RunRequest,signal:AbortSignal,emit:(event:RunEvent)=>Promise<void>){
    const connection=await this.validate(request),read=await this.reader(connection,signal,request.runId),self=connection.provider==='slack'?await this.slackIdentity(read):await this.teamsIdentity(read);
    if(connection.self&&(connection.self.id!==self.id||connection.self.email!==self.email||connection.self.namespace!==self.namespace))throw new OperationError('OFE_CHAT_IDENTITY','The native chat actor changed. Reconnect or explicitly renew the source policy.',409);
    const end=new Date(),start=new Date(end.getTime()-connection.settings.lookbackDays*86400_000);
    await emit({runId:request.runId,type:'progress',message:`Reading bounded original ${connection.provider} requests under the explicit native source grant...`});
    const result=connection.provider==='slack'?await this.collectSlack(connection,self,read,start,end,signal):await this.collectTeams(connection,self,read,start,end,signal);
    const after=connection.provider==='slack'?await this.slackIdentity(read):await this.teamsIdentity(read);
    if(hash(self)!==hash(after))throw new OperationError('OFE_CHAT_IDENTITY','Native identity changed during acquisition. Nothing was admitted.',409);
    if(result.failures.length&&(!connection.settings.allowPartial||!result.successful))throw new OperationError('OFE_CHAT_SOURCE',`${result.failures.length} native source failure(s). ${result.failures[0]!.message} No new candidates were committed.`,409);
    if(result.observed.length>200)throw new OperationError('OFE_CHAT_BUDGET','This run exceeds 200 eligible original messages. Narrow its conversation/message limits.',413);
    const coverage=`Native ${connection.provider}: ${result.considered} message records in ${connection.settings.lookbackDays} days, ${result.successful} bounded conversations; ${result.failures.length} source failure(s), ${result.warnings.length} coverage warning(s). Only original proved self-recipient requests are eligible. Native workspace/tenant relation, not inferred email similarity, gates internal requests. No messages are sent.`;
    await this.repository.transaction(async client=>{
      signal.throwIfAborted();await this.liveWith(client,connection,request.runId);
      await client.query("DELETE FROM chat_messages WHERE workspace_id=$1 AND user_id=$2 AND connection_id=$3 AND (body->>'occurredAt')::timestamptz<now()-make_interval(days=>$4)",[...this.scope(),connection.id,connection.settings.retentionDays]);
      const accounts=(await client.query('SELECT body FROM accounts WHERE workspace_id=$1 FOR SHARE',[this.repository.principal.workspaceId])).rows.map(row=>accountSchema.parse(row.body));
      const candidates=result.observed.map(value=>({...value,key:sourceKey(connection.provider,self,value.conversationId,value.evidence.messageId)})).sort((a,b)=>a.key.localeCompare(b.key));let saved=0;
      for(const value of candidates){
        const accountIds=matchCustomers(accounts,{title:'',participants:[value.sender.email]}).sort(),actionable=actionableChat(value.evidence.text);
        const kind=actionable&&connection.settings.customerRequests&&accountIds.length?'customer-request':actionable&&connection.settings.internalRequests&&value.internal?'internal-request':connection.settings.privateTriage?'triage':undefined;
        if(!kind)continue;
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`${this.scope().join(':')}:chat-source:${value.key}`]);
        if((await client.query('SELECT 1 FROM chat_source_receipts WHERE workspace_id=$1 AND user_id=$2 AND source_id=$3',[...this.scope(),value.key])).rowCount)continue;
        const body={connectionId:connection.id,sourceId:value.key,provider:connection.provider,messageId:value.evidence.messageId,threadId:value.evidence.threadId,conversationId:value.conversationId,conversationLabel:value.conversationLabel,sender:value.sender.email,senderId:value.sender.id,self,occurredAt:value.evidence.occurredAt,text:value.evidence.text,url:value.evidence.url,privacy:value.privacy,kind,accountIds:kind==='customer-request'?accountIds:[],authorizationGeneration:connection.authorizationGeneration,sourceVersion:connection.version,sourceGeneration:connection.incarnation};
        const existing=(await client.query("SELECT id,body,connection_id FROM chat_messages WHERE workspace_id=$1 AND user_id=$2 AND source_id=$3 AND status='pending' FOR UPDATE",[...this.scope(),value.key])).rows[0];
        if(existing){if(!isDeepStrictEqual(existing.body,JSON.parse(JSON.stringify(body)))){await client.query('UPDATE chat_messages SET body=$4,connection_id=$5,version=version+1 WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[...this.scope(),existing.id,body,connection.id]);saved++;}}
        else{await client.query('INSERT INTO chat_messages(workspace_id,user_id,id,connection_id,source_id,body) VALUES($1,$2,$3,$4,$5,$6)',[...this.scope(),randomUUID(),connection.id,value.key,body]);saved++;}
      }
      await client.query('UPDATE chat_connections SET self_identity=$4,last_scan_at=now(),coverage=$5 WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[...this.scope(),connection.id,self,coverage]);
      if(result.failures.length||result.warnings.length)await new NotificationService(this.repository).addWith(client,{level:'warning',code:'OFE_CHAT_PARTIAL',message:coverage,view:'discovery',groupKey:connection.id});
      const complete=await client.query("UPDATE jobs SET status='completed',result=$4,progress=$5,updated_at=now() WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND status='running' AND cancellation_requested=false AND lease_expires_at>now()",[...this.scope(),request.runId,{considered:result.considered,saved,failures:result.failures,warnings:result.warnings,partial:Boolean(result.failures.length||result.warnings.length),coverage},'Native chat sources ready for owner-private review']);
      if(!complete.rowCount)throw new OperationError('OFE_CANCELLED','Native chat acquisition was cancelled. No new candidates were committed.',409);
    });
  }
  async review(id:string,input:unknown){
    requireWrite(this.repository.principal);
    const data=z.object({expectedVersion:z.number().int().positive(),action:z.enum(['followup','reminder','ignore']),accountId:z.uuid().optional(),confirmSharePrivateCustomerSource:z.boolean().default(false)}).strict().parse(input);
    await this.repository.transaction(async client=>{
      const hint=(await client.query("SELECT connection_id,source_id FROM chat_messages WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND version=$4 AND status='pending'",[...this.scope(),id,data.expectedVersion])).rows[0];
      if(!hint)throw new OperationError('OFE_CHAT_STALE','The native source was reviewed or changed. Reload it.',409);
      const raw=(await client.query('SELECT * FROM chat_connections WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[...this.scope(),hint.connection_id])).rows[0];
      if(!raw)throw new OperationError('OFE_CHAT_STALE','The native source was removed.',409);
      const connection=this.connectionRow(raw);await this.liveWith(client,connection);
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`${this.scope().join(':')}:chat-source:${hint.source_id}`]);
      const row=(await client.query("SELECT * FROM chat_messages WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND version=$4 AND status='pending' AND connection_id=$5 FOR UPDATE",[...this.scope(),id,data.expectedVersion,connection.id])).rows[0];
      if(!row)throw new OperationError('OFE_CHAT_STALE','The original message changed during review.',409);
      const message=this.messageRow(row);
      if(connection.version!==message.sourceVersion||connection.incarnation!==message.sourceGeneration||connection.authorizationGeneration!==message.authorizationGeneration||hash(connection.self)!==hash(message.self))throw new OperationError('OFE_CHAT_STALE','Native identity or read scope changed after discovery. Acquire its current scope again.',409);
      if((await client.query('SELECT 1 FROM chat_source_receipts WHERE workspace_id=$1 AND user_id=$2 AND source_id=$3',[...this.scope(),message.sourceId])).rowCount)throw new OperationError('OFE_CHAT_PROCESSED','This original native source was already reviewed.',409);
      let targetId:string|undefined;
      if(data.action==='followup'){
        const accountId=data.accountId??(message.accountIds.length===1?message.accountIds[0]:undefined);
        if(message.kind!=='customer-request'||!accountId||!message.accountIds.includes(accountId))throw new OperationError('OFE_CHAT_CUSTOMER','Choose one observed customer for this original request. Private/internal triage is never promoted into customer work.',409);
        if(message.privacy!=='public'&&!data.confirmSharePrivateCustomerSource)throw new OperationError('OFE_CHAT_PRIVATE_SHARE','Explicitly confirm sharing this selected private/direct source in the customer follow-up.',403);
        const account=(await client.query('SELECT body FROM accounts WHERE workspace_id=$1 AND id=$2 FOR SHARE',[this.repository.principal.workspaceId,accountId])).rows[0];
        if(!account||!accountSchema.parse(account.body).emailDomains?.some(domain=>domain.toLowerCase()===message.sender.split('@')[1]))throw new OperationError('OFE_CHAT_CUSTOMER','The original sender no longer matches the selected current customer domain.',409);
        targetId=randomUUID();const title=Array.from(message.text.replace(/\s+/g,' ')).slice(0,90).join('');
        await client.query('INSERT INTO customer_followups(workspace_id,id,account_id,body,source_quote,source_fingerprint,created_by) VALUES($1,$2,$3,$4,$5,$6,$7)',[this.repository.principal.workspaceId,targetId,accountId,{title,body:'',status:'pending',channel:message.provider==='slack'?'slack':'teams',tasks:[],sourceRef:message.url??`native-chat:${message.sourceId}`,requester:message.sender,recipient:message.sender},message.text,message.sourceId,this.repository.principal.user.id]);
      }else if(data.action==='reminder'){
        const result=await new ReminderService(this.repository).captureSourceWith(client,{sourceRef:`native-chat:${message.sourceId}`,title:Array.from(message.text.replace(/\s+/g,' ')).slice(0,90).join(''),description:`${message.sender} / ${message.conversationLabel}\n${Array.from(message.text).slice(0,1500).join('')}`,priority:'medium'});
        if(result.skipped==='forgotten')throw new OperationError('OFE_CHAT_FORGOTTEN','This original reminder source was deliberately deleted. It was not recreated; ignore the pending source or explicitly manage its suppression.',409);
        targetId=result.id;
      }
      await client.query('INSERT INTO chat_source_receipts(workspace_id,user_id,source_id,action,target_id) VALUES($1,$2,$3,$4,$5)',[...this.scope(),message.sourceId,data.action,targetId??null]);
      await client.query('UPDATE chat_messages SET status=$4,version=version+1 WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[...this.scope(),id,data.action==='ignore'?'ignored':'applied']);
    },data.action==='followup');return this.list();
  }
}
export class ChatSourceRunner{
  private readonly controller=new AbortController();
  constructor(readonly service:ChatSourceService,readonly request:RunRequest,readonly emit:(event:RunEvent)=>Promise<void>){}
  cancelAll(){this.controller.abort();}
  invalidateRecord(){}
  invalidateProvider(){}
  invalidateConnector(id:string){if(id===this.request.chatSource?.connectionId)this.cancelAll();}
  async run(request:RunRequest){await this.service.scan(request,AbortSignal.any([this.controller.signal,AbortSignal.timeout(180_000)]),this.emit);}
}
