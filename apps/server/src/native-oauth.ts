import * as oauth from 'openid-client';
import {z} from 'zod';
import type {PoolClient} from 'pg';
import type {ServerConfig} from './config.js';
import type {WorkspaceRepository} from './repository.js';
import {opaqueToken,tokenHash} from './cryptography.js';
import {OperationError} from './errors.js';

type Domain='calendar'|'mailbox'|'chat';
type Provider='google'|'outlook';
const tokensSchema=z.object({access_token:z.string().min(1),refresh_token:z.string().min(1).optional(),expires_at:z.number().finite()});
const connectionSchema=z.object({id:z.uuid(),provider:z.enum(['google','outlook']),label:z.string(),connected:z.boolean(),writeEnabled:z.boolean(),authorizationGeneration:z.number().int().nonnegative()});
export function nativeOAuthConfiguration(config:ServerConfig,provider:Provider,domain:Domain,write=false){
  if(domain==='chat'&&(provider!=='outlook'||write))throw new OperationError('OFE_CHAT_CONFIG','Native Teams chat uses separate read-only Microsoft scopes.',403);
  const id=provider==='google'?config.OFE_GOOGLE_CLIENT_ID:config.OFE_MICROSOFT_CLIENT_ID;
  const secret=provider==='google'?config.OFE_GOOGLE_CLIENT_SECRET:config.OFE_MICROSOFT_CLIENT_SECRET;
  if(!id||!secret)throw new OperationError(`OFE_${domain.toUpperCase()}_CONFIG`,`The server administrator must register and configure the ${provider==='google'?'Google':'Microsoft'} ${domain} OAuth client first.`,503);
  const issuer=provider==='google'?'https://accounts.google.com':`https://login.microsoftonline.com/${config.OFE_MICROSOFT_TENANT}/v2.0`;
  const configuration=new oauth.Configuration({
    issuer,authorization_endpoint:provider==='google'?'https://accounts.google.com/o/oauth2/v2/auth':`https://login.microsoftonline.com/${config.OFE_MICROSOFT_TENANT}/oauth2/v2.0/authorize`,
    token_endpoint:provider==='google'?'https://oauth2.googleapis.com/token':`https://login.microsoftonline.com/${config.OFE_MICROSOFT_TENANT}/oauth2/v2.0/token`,
    token_endpoint_auth_methods_supported:['client_secret_post'],
  },id,secret);
  configuration.timeout=20;
  const scope=domain==='chat'?'offline_access User.Read Chat.Read':domain==='calendar'?(provider==='google'
    ?`https://www.googleapis.com/auth/calendar.readonly${write?' https://www.googleapis.com/auth/calendar.events':''}`
    :`offline_access User.Read ${write?'Calendars.ReadWrite':'Calendars.Read'}`):(provider==='google'
    ?`https://www.googleapis.com/auth/gmail.readonly${write?' https://www.googleapis.com/auth/gmail.compose':''}`
    :`offline_access User.Read ${write?'Mail.ReadWrite':'Mail.Read'}`);
  return{configuration,scope};
}
export class NativeAuthorizationService{
  private readonly table:'calendar_connections'|'mailbox_connections'|'chat_connections';
  constructor(readonly repository:WorkspaceRepository,readonly domain:Domain,readonly clearAuthorizedCache?:(client:PoolClient,id:string)=>Promise<void>){this.table=domain==='calendar'?'calendar_connections':domain==='mailbox'?'mailbox_connections':'chat_connections';}
  private scope(){return[this.repository.principal.workspaceId,this.repository.principal.user.id];}
  private error(code:string,message:string,status=409){return new OperationError(`OFE_${this.domain.toUpperCase()}_${code}`,message,status);}
  private async connectionWith(client:PoolClient,id:string,lock=false){
    const row=(await client.query(`SELECT * FROM ${this.table} WHERE workspace_id=$1 AND user_id=$2 AND id=$3 ${lock?'FOR UPDATE':''}`,[...this.scope(),id])).rows[0];
    if(!row)throw new OperationError('OFE_NOT_FOUND',`${this.domain} connection not found.`,404);
    return connectionSchema.parse({id:row.id,provider:row.provider,label:row.label,connected:row.is_connected,writeEnabled:row.write_enabled,authorizationGeneration:row.authorization_generation});
  }
  async connection(id:string){return this.repository.transaction(client=>this.connectionWith(client,id));}
  async authorize(id:string,sessionHash:string){
    const connection=await this.connection(id),{configuration,scope}=nativeOAuthConfiguration(this.repository.config,connection.provider,this.domain,connection.writeEnabled);
    const state=opaqueToken(),browser=opaqueToken(),verifier=oauth.randomPKCECodeVerifier(),hash=tokenHash(state);
    await this.repository.transaction(async client=>{
      const current=await this.connectionWith(client,id,true);
      if(current.provider!==connection.provider||current.writeEnabled!==connection.writeEnabled)throw this.error('STATE','Native authorization settings changed. Start sign-in again.');
      const generation=await client.query(`UPDATE ${this.table} SET authorization_generation=authorization_generation+1 WHERE workspace_id=$1 AND user_id=$2 AND id=$3 RETURNING authorization_generation`,[...this.scope(),id]);
      await client.query('DELETE FROM oauth_states WHERE workspace_id=$1 AND user_id=$2 AND owner_id=$3 AND purpose=$4',[...this.scope(),id,this.domain]);
      await client.query("INSERT INTO oauth_states(state_hash,browser_hash,purpose,user_id,workspace_id,owner_id,encrypted_payload,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,now()+interval '10 minutes')",[hash,tokenHash(browser),this.domain,this.repository.principal.user.id,this.repository.principal.workspaceId,id,this.repository.secrets.encrypt(JSON.stringify({verifier,sessionHash,provider:connection.provider,writeEnabled:connection.writeEnabled,generation:generation.rows[0].authorization_generation}),`${this.domain}:${this.repository.principal.user.id}:${hash}`)]);
    });
    const parameters:Record<string,string>={redirect_uri:`${this.repository.config.publicOrigin}/api/v1/${this.domain==='calendar'?'calendars':this.domain==='mailbox'?'mailboxes':'chat-sources'}/oauth/callback`,response_type:'code',scope,state,code_challenge_method:'S256',code_challenge:await oauth.calculatePKCECodeChallenge(verifier)};
    if(connection.provider==='google'){parameters.access_type='offline';parameters.prompt='consent';}
    return{url:oauth.buildAuthorizationUrl(configuration,parameters).toString(),browserToken:browser};
  }
  async callback(id:string,state:string,encrypted:string,currentUrl:URL,sessionHash:string){
    const connection=await this.connection(id);
    const saved=z.object({verifier:z.string(),sessionHash:z.string(),provider:z.enum(['google','outlook']),writeEnabled:z.boolean(),generation:z.number().int().positive()}).parse(JSON.parse(this.repository.secrets.decrypt(encrypted,`${this.domain}:${this.repository.principal.user.id}:${tokenHash(state)}`)));
    if(saved.sessionHash!==sessionHash||saved.provider!==connection.provider||saved.writeEnabled!==connection.writeEnabled)throw this.error('STATE','The session or native connection changed. Start authorization again.');
    let tokens;
    try{tokens=await oauth.authorizationCodeGrant(nativeOAuthConfiguration(this.repository.config,connection.provider,this.domain,connection.writeEnabled).configuration,currentUrl,{expectedState:state,pkceCodeVerifier:saved.verifier});}
    catch{throw this.error('OAUTH',`${this.domain} authorization could not be verified. Reconnect and check the registered callback URL.`,401);}
    await this.repository.transaction(async client=>{
      const updated=await client.query(`UPDATE ${this.table} SET is_connected=true,authorization_generation=authorization_generation+1,updated_at=now() WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND authorization_generation=$4 RETURNING id`,[...this.scope(),id,saved.generation]);
      if(!updated.rowCount)throw this.error('STATE','Native authorization was superseded or disconnected. Start sign-in again.');
      await this.clearAuthorizedCache?.(client,id);
      await this.repository.saveSecretWith(client,id,`${this.domain}-tokens`,JSON.stringify({access_token:tokens.access_token,refresh_token:tokens.refresh_token,expires_at:Date.now()+Number(tokens.expires_in??3600)*1000}));
    },true);
  }
  async access(id:string){
    const connection=await this.connection(id);
    if(!connection.connected)throw this.error('DISCONNECTED',`Connect this ${this.domain} before reading it.`);
    const secret=await this.repository.secret(id,`${this.domain}-tokens`);
    if(!secret)throw this.error('DISCONNECTED',`Native ${this.domain} credentials are unavailable. Reconnect.`);
    let tokens=tokensSchema.parse(JSON.parse(secret));
    if(tokens.expires_at>Date.now()+60_000)return{connection,token:tokens.access_token};
    await this.repository.transaction(async client=>{
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`${this.scope().join(':')}:${id}:${this.domain}-refresh`]);
      const current=await this.connectionWith(client,id,true);
      if(!current.connected||current.authorizationGeneration!==connection.authorizationGeneration)throw this.error('STATE','Native authorization changed during refresh.');
      const secret=await this.repository.secretWith(client,id,`${this.domain}-tokens`);
      if(!secret)throw this.error('DISCONNECTED',`Native ${this.domain} credentials were removed.`);
      tokens=tokensSchema.parse(JSON.parse(secret));if(tokens.expires_at>Date.now()+60_000)return;
      if(!tokens.refresh_token)throw this.error('RECONNECT',`The ${this.domain} needs a new interactive sign-in.`);
      try{
        const refreshed=await oauth.refreshTokenGrant(nativeOAuthConfiguration(this.repository.config,connection.provider,this.domain,connection.writeEnabled).configuration,tokens.refresh_token);
        tokens={access_token:refreshed.access_token,refresh_token:refreshed.refresh_token??tokens.refresh_token,expires_at:Date.now()+Number(refreshed.expires_in??3600)*1000};
        await this.repository.saveSecretWith(client,id,`${this.domain}-tokens`,JSON.stringify(tokens));
      }catch(error){if(error instanceof OperationError)throw error;throw this.error('REFRESH',`Native ${this.domain} access could not refresh. Reconnect its source.`,401);}
    });
    return{connection,token:tokens.access_token};
  }
}
