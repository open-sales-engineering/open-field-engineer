import {randomUUID,createHash} from 'node:crypto';
import * as oauth from 'openid-client';
import {Temporal} from '@js-temporal/polyfill';
import {z} from 'zod';
import {calendarConnectionSchema,calendarEventSchema,calendarActionInputSchema,calendarActionSchema} from '@ofe/contracts/domain';
import {WorkspaceRepository} from './repository.js';
import {opaqueToken,tokenHash} from './cryptography.js';
import {OperationError} from './errors.js';
import {requestJson} from './providers.js';

type Provider='google'|'outlook';
const tokensSchema=z.object({access_token:z.string(),refresh_token:z.string().optional(),expires_at:z.number()});
export class CalendarService{
  constructor(readonly repository:WorkspaceRepository){}
  private oauth(provider:Provider,write=false){
    const config=this.repository.config;
    const id=provider==='google'?config.OFE_GOOGLE_CLIENT_ID:config.OFE_MICROSOFT_CLIENT_ID;
    const secret=provider==='google'?config.OFE_GOOGLE_CLIENT_SECRET:config.OFE_MICROSOFT_CLIENT_SECRET;
    if(!id||!secret)throw new OperationError('OFE_CALENDAR_CONFIG',`The server administrator must register and configure the ${provider==='google'?'Google':'Microsoft'} calendar OAuth client first.`,503);
    const issuer=provider==='google'?'https://accounts.google.com':`https://login.microsoftonline.com/${config.OFE_MICROSOFT_TENANT}/v2.0`;
    const configuration=new oauth.Configuration({
      issuer,authorization_endpoint:provider==='google'?'https://accounts.google.com/o/oauth2/v2/auth':`https://login.microsoftonline.com/${config.OFE_MICROSOFT_TENANT}/oauth2/v2.0/authorize`,
      token_endpoint:provider==='google'?'https://oauth2.googleapis.com/token':`https://login.microsoftonline.com/${config.OFE_MICROSOFT_TENANT}/oauth2/v2.0/token`,
      token_endpoint_auth_methods_supported:['client_secret_post'],
    },id,secret);
    configuration.timeout=20;
    const scope=provider==='google'
      ?`https://www.googleapis.com/auth/calendar.readonly${write?' https://www.googleapis.com/auth/calendar.events':''}`
      :`offline_access User.Read ${write?'Calendars.ReadWrite':'Calendars.Read'}`;
    return{configuration,scope};
  }
  async list(){
    return this.repository.transaction(async(client)=>(await client.query('SELECT * FROM calendar_connections WHERE workspace_id=$1 AND user_id=$2 ORDER BY created_at,id',[this.repository.principal.workspaceId,this.repository.principal.user.id])).rows.map((row)=>calendarConnectionSchema.parse({id:row.id,provider:row.provider,label:row.label,connected:row.is_connected,writeEnabled:row.write_enabled})));
  }
  async actions(){
    return this.repository.transaction(async(client)=>{
      const interrupted=await client.query("UPDATE calendar_actions SET status='unknown',updated_at=now() WHERE workspace_id=$1 AND user_id=$2 AND status='dispatched' AND updated_at<now()-interval '2 minutes' RETURNING id",[this.repository.principal.workspaceId,this.repository.principal.user.id]);
      for(const row of interrupted.rows)await client.query("INSERT INTO audit_events(workspace_id,user_id,action,target_id) VALUES($1,$2,'calendar.interrupted',$3)",[this.repository.principal.workspaceId,this.repository.principal.user.id,row.id]);
      return(await client.query('SELECT * FROM calendar_actions WHERE workspace_id=$1 AND user_id=$2 ORDER BY updated_at DESC,id LIMIT 100',[this.repository.principal.workspaceId,this.repository.principal.user.id])).rows.map((row)=>calendarActionSchema.parse({...row.body,id:row.id,status:row.status,expiresAt:new Date(row.expires_at).toISOString(),providerEventId:row.provider_event_id??undefined}));
    });
  }
  async reconcile(id:string,outcome:'observed-completed'|'observed-absent'){
    await this.repository.transaction(async(client)=>{
      const result=await client.query("UPDATE calendar_actions SET status=$4,updated_at=now() WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND status='unknown' RETURNING id",[this.repository.principal.workspaceId,this.repository.principal.user.id,id,outcome==='observed-completed'?'completed':'failed']);
      if(!result.rowCount)throw new OperationError('OFE_CALENDAR_STALE','Only an uncertain action can be manually reconciled.',409);
      await client.query("INSERT INTO audit_events(workspace_id,user_id,action,target_id) VALUES($1,$2,$3,$4)",[this.repository.principal.workspaceId,this.repository.principal.user.id,`calendar.${outcome}`,id]);
    });return this.actions();
  }
  private async conflicts(start:string,end:string,timezone:string){
    const conflicts:string[]=[];
    for(const connection of(await this.list()).filter((row)=>row.connected)){
      const events=await this.remoteEvents(connection.id,start,end,timezone);
      for(const row of events)if(row.busy&&Temporal.Instant.compare(Temporal.Instant.from(row.start),Temporal.Instant.from(end))<0&&Temporal.Instant.compare(Temporal.Instant.from(row.end),Temporal.Instant.from(start))>0)conflicts.push(`${connection.label}: ${row.title}`);
    }return conflicts;
  }
  private async connection(id:string){
    const result=(await this.list()).find((row)=>row.id===id);
    if(!result)throw new OperationError('OFE_NOT_FOUND','Calendar connection not found.',404);
    return result;
  }
  async create(input:unknown){
    const data=z.object({provider:z.enum(['google','outlook']),label:z.string().trim().min(1).max(200),writeEnabled:z.boolean()}).strict().parse(input);
    this.oauth(data.provider,data.writeEnabled);
    const id=randomUUID();
    await this.repository.saveConfig('connector',{id,label:data.label,kind:data.provider==='google'?'calendar-google':'calendar-outlook',url:data.provider==='google'?'https://www.googleapis.com':'https://graph.microsoft.com',keyMode:'none',authMode:'oauth',allowedTools:[],enabled:true});
    await this.repository.transaction((client)=>client.query('INSERT INTO calendar_connections(workspace_id,user_id,id,provider,label,write_enabled) VALUES($1,$2,$3,$4,$5,$6)',[this.repository.principal.workspaceId,this.repository.principal.user.id,id,data.provider,data.label,data.writeEnabled]),true);
    return this.list();
  }
  async authorize(id:string,sessionHash:string){
    const connection=await this.connection(id);
    const {configuration,scope}=this.oauth(connection.provider,connection.writeEnabled);
    const state=opaqueToken();const browser=opaqueToken();const verifier=oauth.randomPKCECodeVerifier();
    const hash=tokenHash(state);
    await this.repository.transaction(async(client)=>{
      const generation=await client.query('UPDATE calendar_connections SET authorization_generation=authorization_generation+1 WHERE workspace_id=$1 AND user_id=$2 AND id=$3 RETURNING authorization_generation',[this.repository.principal.workspaceId,this.repository.principal.user.id,id]);
      if(!generation.rowCount)throw new OperationError('OFE_NOT_FOUND','Calendar connection not found.',404);
      await client.query("DELETE FROM oauth_states WHERE workspace_id=$1 AND user_id=$2 AND owner_id=$3 AND purpose='calendar'",[this.repository.principal.workspaceId,this.repository.principal.user.id,id]);
      await client.query("INSERT INTO oauth_states(state_hash,browser_hash,purpose,user_id,workspace_id,owner_id,encrypted_payload,expires_at) VALUES($1,$2,'calendar',$3,$4,$5,$6,now()+interval '10 minutes')",[hash,tokenHash(browser),this.repository.principal.user.id,this.repository.principal.workspaceId,id,this.repository.secrets.encrypt(JSON.stringify({verifier,sessionHash,provider:connection.provider,writeEnabled:connection.writeEnabled,generation:generation.rows[0].authorization_generation}),`calendar:${this.repository.principal.user.id}:${hash}`)]);
    });
    const parameters:Record<string,string>={redirect_uri:`${this.repository.config.publicOrigin}/api/v1/calendars/oauth/callback`,response_type:'code',scope,state,code_challenge_method:'S256',code_challenge:await oauth.calculatePKCECodeChallenge(verifier)};
    if(connection.provider==='google'){parameters.access_type='offline';parameters.prompt='consent';}
    return{url:oauth.buildAuthorizationUrl(configuration,parameters).toString(),browserToken:browser};
  }
  async callback(id:string,state:string,encrypted:string,currentUrl:URL,sessionHash:string){
    const connection=await this.connection(id);
    const saved=z.object({verifier:z.string(),sessionHash:z.string(),provider:z.enum(['google','outlook']),writeEnabled:z.boolean(),generation:z.number().int().positive()}).parse(JSON.parse(this.repository.secrets.decrypt(encrypted,`calendar:${this.repository.principal.user.id}:${tokenHash(state)}`)));
    if(saved.sessionHash!==sessionHash||saved.provider!==connection.provider||saved.writeEnabled!==connection.writeEnabled)throw new OperationError('OFE_CALENDAR_STATE','The session or calendar configuration changed. Start authorization again.',409);
    const {configuration}=this.oauth(connection.provider,connection.writeEnabled);
    let tokens;
    try{tokens=await oauth.authorizationCodeGrant(configuration,currentUrl,{expectedState:state,pkceCodeVerifier:saved.verifier});}
    catch{throw new OperationError('OFE_CALENDAR_OAUTH','Calendar authorization could not be verified. Reconnect and check the registered callback URL.',401);}
    await this.repository.transaction(async(client)=>{
      const current=await client.query('UPDATE calendar_connections SET is_connected=true,updated_at=now() WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND authorization_generation=$4 RETURNING id',[this.repository.principal.workspaceId,this.repository.principal.user.id,id,saved.generation]);
      if(!current.rowCount)throw new OperationError('OFE_CALENDAR_STATE','Calendar authorization was superseded or disconnected. Start sign-in again.',409);
      await this.repository.saveSecretWith(client,id,'calendar-tokens',JSON.stringify({access_token:tokens.access_token,refresh_token:tokens.refresh_token,expires_at:Date.now()+Number(tokens.expires_in??3600)*1000}));
    },true);
    return this.list();
  }
  private async access(id:string){
    const connection=await this.connection(id);
    if(!connection.connected)throw new OperationError('OFE_CALENDAR_DISCONNECTED','Connect this calendar before syncing.',409);
    const secret=await this.repository.secret(id,'calendar-tokens');
    if(!secret)throw new OperationError('OFE_CALENDAR_DISCONNECTED','Calendar credentials are unavailable. Reconnect.',409);
    let tokens=tokensSchema.parse(JSON.parse(secret));
    if(tokens.expires_at>Date.now()+60_000)return{connection,token:tokens.access_token};
    await this.repository.transaction(async(client)=>{
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`${this.repository.principal.user.id}:${id}:calendar-refresh`]);
      const current=await this.repository.secretWith(client,id,'calendar-tokens');
      if(!current)throw new OperationError('OFE_CALENDAR_DISCONNECTED','Calendar credentials were removed.',409);
      tokens=tokensSchema.parse(JSON.parse(current));if(tokens.expires_at>Date.now()+60_000)return;
      if(!tokens.refresh_token)throw new OperationError('OFE_CALENDAR_RECONNECT','The calendar needs a new interactive sign-in.',409);
      try{
        const refreshed=await oauth.refreshTokenGrant(this.oauth(connection.provider,connection.writeEnabled).configuration,tokens.refresh_token);
        tokens={access_token:refreshed.access_token,refresh_token:refreshed.refresh_token??tokens.refresh_token,expires_at:Date.now()+Number(refreshed.expires_in??3600)*1000};
        await this.repository.saveSecretWith(client,id,'calendar-tokens',JSON.stringify(tokens));
      }catch(error){if(error instanceof OperationError)throw error;throw new OperationError('OFE_CALENDAR_REFRESH','Calendar access could not refresh. Reconnect in Work Week.',401);}
    });
    return{connection,token:tokens.access_token};
  }
  async remoteEvents(id:string,start:string,end:string,timezone:string){
    const {connection,token}=await this.access(id);
    const url=new URL(connection.provider==='google'?'https://www.googleapis.com/calendar/v3/calendars/primary/events':'https://graph.microsoft.com/v1.0/me/calendarView');
    if(connection.provider==='google'){url.searchParams.set('timeMin',start);url.searchParams.set('timeMax',end);url.searchParams.set('singleEvents','true');url.searchParams.set('maxResults','250');}
    else{url.searchParams.set('startDateTime',start);url.searchParams.set('endDateTime',end);url.searchParams.set('$top','250');}
    const rows:unknown[]=[];let next:string|undefined=url.toString();
    for(let page=0;page<10&&next;page++){
      if(new URL(next).origin!==url.origin)throw new OperationError('OFE_CALENDAR_ORIGIN','Calendar pagination changed API origin.',502);
      const body=z.record(z.string(),z.unknown()).parse(await requestJson(next,{headers:{Authorization:`Bearer ${token}`,Prefer:'outlook.timezone="UTC"'}},AbortSignal.timeout(30_000)));
      const items=connection.provider==='google'?body.items:body.value;
      rows.push(...z.array(z.unknown()).parse(items));
      next=connection.provider==='google'?(typeof body.nextPageToken==='string'?(()=>{const pageUrl=new URL(url);pageUrl.searchParams.set('pageToken',body.nextPageToken);return pageUrl.toString();})():undefined):typeof body['@odata.nextLink']==='string'?body['@odata.nextLink']:undefined;
    }
    if(next)throw new OperationError('OFE_CALENDAR_LIMIT','Calendar results exceeded ten pages. Narrow the date range.',413);
    return rows.map((raw)=>{
      const row=z.record(z.string(),z.unknown()).parse(raw);
      const from=z.record(z.string(),z.unknown()).parse(row.start);
      const to=z.record(z.string(),z.unknown()).parse(row.end);
      const allDay=connection.provider==='google'?typeof from.date==='string':row.isAllDay===true;
      const instant=(part:Record<string,unknown>)=>{
        if(typeof part.date==='string')return Temporal.PlainDate.from(part.date).toZonedDateTime({timeZone:timezone,plainTime:'00:00'}).toInstant().toString();
        const value=z.string().parse(part.dateTime);
        return connection.provider==='outlook'&&!/[zZ]|[+-]\d\d:\d\d$/.test(value)?`${value}Z`:value;
      };
      const event={
        sourceId:z.string().parse(row.id),title:typeof row.summary==='string'?row.summary:typeof row.subject==='string'?row.subject:'Untitled meeting',
        start:instant(from),end:instant(to),allDay,busy:row.transparency!=='transparent'&&row.showAs!=='free'&&row.status!=='cancelled'&&row.isCancelled!==true,
        url:typeof row.htmlLink==='string'?row.htmlLink:typeof row.webLink==='string'?row.webLink:undefined,status:typeof row.status==='string'?row.status:typeof row.showAs==='string'?row.showAs:'confirmed',
      };
      const checked=calendarEventSchema.omit({id:true,connectionId:true}).safeParse(event);
      if(!checked.success||Temporal.Instant.compare(Temporal.Instant.from(event.end),Temporal.Instant.from(event.start))<=0)throw new OperationError('OFE_CALENDAR_RESPONSE','The calendar returned an invalid event date range. No events from this response were cached.',502);
      return checked.data;
    });
  }
  async week(input:unknown,sync=false){
    const data=z.object({start:z.iso.date(),timezone:z.string().max(100)}).parse(input);
    let date:Temporal.PlainDate;
    try{date=Temporal.PlainDate.from(data.start);date.toZonedDateTime({timeZone:data.timezone,plainTime:'00:00'});}
    catch{throw new OperationError('OFE_TIMEZONE','Choose a valid date and IANA timezone.');}
    const start=date.toZonedDateTime({timeZone:data.timezone,plainTime:'00:00'}).toInstant().toString();
    const end=date.add({days:7}).toZonedDateTime({timeZone:data.timezone,plainTime:'00:00'}).toInstant().toString();
    if(sync)for(const connection of(await this.list()).filter((row)=>row.connected)){
      const events=await this.remoteEvents(connection.id,start,end,data.timezone);
      await this.repository.transaction(async(client)=>{
        const current=await client.query('SELECT id FROM calendar_connections WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND is_connected=true FOR SHARE',[this.repository.principal.workspaceId,this.repository.principal.user.id,connection.id]);
        if(!current.rowCount)throw new OperationError('OFE_CALENDAR_DISCONNECTED','The calendar was disconnected during synchronization. No events were cached.',409);
        await client.query("DELETE FROM calendar_events WHERE workspace_id=$1 AND user_id=$2 AND connection_id=$3 AND (body->>'start')::timestamptz<$5::timestamptz AND (body->>'end')::timestamptz>$4::timestamptz",[this.repository.principal.workspaceId,this.repository.principal.user.id,connection.id,start,end]);
        for(const event of events)await client.query(`
          INSERT INTO calendar_events(workspace_id,user_id,id,connection_id,source_id,body) VALUES($1,$2,$3,$4,$5,$6)
          ON CONFLICT(workspace_id,user_id,connection_id,source_id) DO UPDATE SET body=excluded.body,updated_at=now()
        `,[this.repository.principal.workspaceId,this.repository.principal.user.id,randomUUID(),connection.id,event.sourceId,event]);
      });
    }
    const events=await this.repository.transaction(async(client)=>(await client.query("SELECT * FROM calendar_events WHERE workspace_id=$1 AND user_id=$2 AND (body->>'start')::timestamptz<$4::timestamptz AND (body->>'end')::timestamptz>$3::timestamptz ORDER BY body->>'start'",[this.repository.principal.workspaceId,this.repository.principal.user.id,start,end])).rows.map((row)=>calendarEventSchema.parse({id:row.id,connectionId:row.connection_id,...row.body})));
    const suggestions:{start:string;end:string;label:string}[]=[];
    for(let offset=0;offset<7;offset++){
      const day=date.add({days:offset});if(day.dayOfWeek>5)continue;
      let cursor=day.toZonedDateTime({timeZone:data.timezone,plainTime:'09:00'}).toInstant();
      const finish=day.toZonedDateTime({timeZone:data.timezone,plainTime:'17:00'}).toInstant();
      const busy=events.filter((event)=>event.busy&&Temporal.Instant.compare(Temporal.Instant.from(event.end),cursor)>0&&Temporal.Instant.compare(Temporal.Instant.from(event.start),finish)<0).toSorted((a,b)=>Temporal.Instant.compare(Temporal.Instant.from(a.start),Temporal.Instant.from(b.start)));
      const addGap=(until:Temporal.Instant)=>{if(until.epochMilliseconds-cursor.epochMilliseconds>=45*60_000)suggestions.push({start:cursor.toString(),end:cursor.add({minutes:45}).toString(),label:'Suggested focus block'});};
      for(const event of busy){const from=Temporal.Instant.from(event.start);const to=Temporal.Instant.from(event.end);if(Temporal.Instant.compare(from,cursor)>0)addGap(from);if(Temporal.Instant.compare(to,cursor)>0)cursor=to;}
      if(Temporal.Instant.compare(cursor,finish)<0)addGap(finish);
    }
    return{start:data.start,timezone:data.timezone,events,suggestions};
  }
  async preview(input:unknown){
    const data=calendarActionInputSchema.parse(input);
    const start=Temporal.Instant.from(data.start);const end=Temporal.Instant.from(data.end);
    if(Temporal.Instant.compare(end,start)<=0||end.epochMilliseconds-start.epochMilliseconds>12*3600_000)throw new OperationError('OFE_CALENDAR_RANGE','Calendar blocks must have a positive duration of at most 12 hours.');
    try{start.toZonedDateTimeISO(data.timezone);}catch{throw new OperationError('OFE_TIMEZONE','Use a valid IANA timezone.');}
    const connection=await this.connection(data.connectionId);if(!connection.writeEnabled)throw new OperationError('OFE_CALENDAR_WRITE','Reconnect this calendar with explicit write permission before creating blocks.',403);
    if(!connection.connected)throw new OperationError('OFE_CALENDAR_DISCONNECTED','Connect the calendar before preparing an action.',409);
    const conflicts=await this.conflicts(data.start,data.end,data.timezone);
    const id=randomUUID();const expiresAt=new Date(Date.now()+600_000).toISOString();
    await this.repository.transaction((client)=>client.query("INSERT INTO calendar_actions(workspace_id,user_id,id,connection_id,status,body,expires_at) VALUES($1,$2,$3,$4,'preview',$5,$6)",[this.repository.principal.workspaceId,this.repository.principal.user.id,id,data.connectionId,{...data,conflicts},expiresAt]));
    return calendarActionSchema.parse({...data,id,status:'preview',expiresAt,conflicts});
  }
  async confirm(id:string){
    const rows=await this.repository.transaction(async(client)=>(await client.query("SELECT * FROM calendar_actions WHERE workspace_id=$1 AND user_id=$2 AND id=$3",[this.repository.principal.workspaceId,this.repository.principal.user.id,id])).rows);
    if(!rows.length)throw new OperationError('OFE_NOT_FOUND','Calendar action not found.',404);
    const saved=z.object({status:z.string(),body:calendarActionInputSchema.passthrough(),expires_at:z.coerce.date()}).parse(rows[0]);
    if(saved.status!=='preview'||saved.expires_at.getTime()<Date.now())throw new OperationError('OFE_CALENDAR_STALE','This preview expired or was already dispatched. Create a fresh preview.',409);
    const conflicts=await this.conflicts(saved.body.start,saved.body.end,saved.body.timezone);
    if(conflicts.length)throw new OperationError('OFE_CALENDAR_CONFLICT','The fresh calendar check found an overlap. Choose another slot and preview again.',409);
    const {connection,token}=await this.access(saved.body.connectionId);
    await this.repository.transaction(async(client)=>{
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`${this.repository.principal.workspaceId}:${this.repository.principal.user.id}:calendar-dispatch`]);
      const reserved=await client.query("SELECT id FROM calendar_actions WHERE workspace_id=$1 AND user_id=$2 AND id<>$3 AND (status IN ('dispatched','unknown') OR (status='completed' AND updated_at>now()-interval '2 minutes')) AND (body->>'start')::timestamptz<$5::timestamptz AND (body->>'end')::timestamptz>$4::timestamptz LIMIT 1",[this.repository.principal.workspaceId,this.repository.principal.user.id,id,saved.body.start,saved.body.end]);
      if(reserved.rowCount)throw new OperationError('OFE_CALENDAR_PENDING','An overlapping write is in flight, uncertain or completed within the last two minutes. Review the calendar/action history before creating another.',409);
      const connected=await client.query('SELECT id FROM calendar_connections WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND is_connected=true AND write_enabled=true FOR SHARE',[this.repository.principal.workspaceId,this.repository.principal.user.id,saved.body.connectionId]);
      if(!connected.rowCount)throw new OperationError('OFE_CALENDAR_DISCONNECTED','The writable calendar was disconnected. No action was dispatched.',409);
      const result=await client.query("UPDATE calendar_actions SET status='dispatched',updated_at=now() WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND status='preview' AND expires_at>now() RETURNING id",[this.repository.principal.workspaceId,this.repository.principal.user.id,id]);
      if(!result.rowCount)throw new OperationError('OFE_CALENDAR_STALE','This action was already consumed.',409);
      await client.query("INSERT INTO audit_events(workspace_id,user_id,action,target_id) VALUES($1,$2,'calendar.dispatched',$3)",[this.repository.principal.workspaceId,this.repository.principal.user.id,id]);
    });
    try{
      const sourceId=createHash('sha256').update(id).digest('hex').slice(0,40);
      const body=connection.provider==='google'?{id:sourceId,summary:saved.body.title,description:saved.body.description,start:{dateTime:saved.body.start,timeZone:saved.body.timezone},end:{dateTime:saved.body.end,timeZone:saved.body.timezone},attendees:[]}:
        {transactionId:id,subject:saved.body.title,body:{contentType:'text',content:saved.body.description},start:{dateTime:Temporal.Instant.from(saved.body.start).toString().replace(/Z$/,''),timeZone:'UTC'},end:{dateTime:Temporal.Instant.from(saved.body.end).toString().replace(/Z$/,''),timeZone:'UTC'},attendees:[]};
      const value=z.object({id:z.string()}).parse(await requestJson(connection.provider==='google'?'https://www.googleapis.com/calendar/v3/calendars/primary/events':'https://graph.microsoft.com/v1.0/me/events',{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify(body)},AbortSignal.timeout(30_000)));
      await this.repository.transaction(async(client)=>{await client.query("UPDATE calendar_actions SET status='completed',provider_event_id=$4,updated_at=now() WHERE workspace_id=$1 AND user_id=$2 AND id=$3",[this.repository.principal.workspaceId,this.repository.principal.user.id,id,value.id]);await client.query("INSERT INTO audit_events(workspace_id,user_id,action,target_id) VALUES($1,$2,'calendar.completed',$3)",[this.repository.principal.workspaceId,this.repository.principal.user.id,id]);});
      return{id,status:'completed',providerEventId:value.id};
    }catch{
      await this.repository.transaction((client)=>client.query("UPDATE calendar_actions SET status='unknown',updated_at=now() WHERE workspace_id=$1 AND user_id=$2 AND id=$3",[this.repository.principal.workspaceId,this.repository.principal.user.id,id]));
      throw new OperationError('OFE_CALENDAR_UNKNOWN','The provider result is uncertain. Check your calendar before retrying; this action will not be automatically repeated.',502);
    }
  }
  async disconnect(id:string){
    await this.connection(id);
    await this.repository.transaction(async(client)=>{
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`${this.repository.principal.user.id}:${id}:calendar-refresh`]);
      await this.repository.saveSecretWith(client,id,'calendar-tokens',null);
      await client.query('UPDATE calendar_connections SET is_connected=false,authorization_generation=authorization_generation+1,updated_at=now() WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[this.repository.principal.workspaceId,this.repository.principal.user.id,id]);
      await client.query('DELETE FROM calendar_events WHERE workspace_id=$1 AND user_id=$2 AND connection_id=$3',[this.repository.principal.workspaceId,this.repository.principal.user.id,id]);
      await client.query("UPDATE calendar_actions SET status='cancelled',updated_at=now() WHERE workspace_id=$1 AND user_id=$2 AND connection_id=$3 AND status='preview'",[this.repository.principal.workspaceId,this.repository.principal.user.id,id]);
      await client.query("DELETE FROM oauth_states WHERE workspace_id=$1 AND user_id=$2 AND owner_id=$3 AND purpose='calendar'",[this.repository.principal.workspaceId,this.repository.principal.user.id,id]);
    });
    return this.list();
  }
}
