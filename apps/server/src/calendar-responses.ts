import {createHash,randomUUID} from 'node:crypto';
import {z} from 'zod';
import {invitationResponseInputSchema,invitationResponseSchema} from '@ofe/contracts/domain';
import {WorkspaceRepository} from './repository.js';
import {NativeAuthorizationService} from './native-oauth.js';
import {CalendarService,normalizeCalendarEvent} from './calendars.js';
import {requestJson} from './providers.js';
import {OperationError,logFailure} from './errors.js';

const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const bodySchema=invitationResponseInputSchema.extend({
  title:z.string(),selfEmail:z.email(),organizerEmail:z.email(),sourceVersion:z.string().min(1).max(1000).refine(value=>!/[\r\n]/.test(value)),
  nativeHash:z.string(),authorizationGeneration:z.number().int().nonnegative(),otherAttendees:z.array(z.email()).max(100),
  start:z.iso.datetime({offset:true}),end:z.iso.datetime({offset:true}),
});
export class CalendarResponseService{
  private readonly authorization:NativeAuthorizationService;
  constructor(readonly repository:WorkspaceRepository){this.authorization=new NativeAuthorizationService(repository,'calendar');}
  private scope(){return[this.repository.principal.workspaceId,this.repository.principal.user.id];}
  private row(row:Record<string,unknown>){return invitationResponseSchema.parse({...bodySchema.parse(row.body),id:row.id,status:row.status,version:row.version,expiresAt:new Date(String(row.expires_at)).toISOString(),error:row.error??undefined,verification:row.verification??undefined});}
  async list(){
    return this.repository.transaction(async client=>{
      await client.query("UPDATE calendar_responses SET status='unknown',version=version+1,error='The response dispatch was interrupted. Verify the provider; never resend this action automatically.' WHERE workspace_id=$1 AND user_id=$2 AND status='dispatched' AND updated_at<now()-interval '2 minutes'",this.scope());
      return(await client.query('SELECT * FROM calendar_responses WHERE workspace_id=$1 AND user_id=$2 ORDER BY created_at DESC LIMIT 100',this.scope())).rows.map(row=>this.row(row));
    });
  }
  private url(provider:'google'|'outlook',sourceId:string){
    if(['.','..'].includes(sourceId))throw new OperationError('OFE_INVITATION_ID','Use a real native invitation identity.');
    return provider==='google'?`https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(sourceId)}`:`https://graph.microsoft.com/v1.0/me/events/${encodeURIComponent(sourceId)}`;
  }
  private async native(provider:'google'|'outlook',token:string,sourceId:string,selfEmail:string,signal:AbortSignal){
    const raw=z.record(z.string(),z.unknown()).parse(await requestJson(this.url(provider,sourceId),{headers:{Authorization:`Bearer ${token}`,...provider==='outlook'?{Prefer:'outlook.timezone="UTC", IdType="ImmutableId"'}:{}}},signal));
    const event=normalizeCalendarEvent(raw,provider,'UTC');
    const attendees=z.array(z.record(z.string(),z.unknown())).max(100).parse(raw.attendees);
    const email=(row:Record<string,unknown>)=>provider==='google'?z.email().parse(row.email).toLowerCase():z.object({address:z.email()}).parse(row.emailAddress).address.toLowerCase();
    const own=attendees.filter(row=>email(row)===selfEmail.toLowerCase()&&(provider!=='google'||row.self===true));
    if(event.sourceId!==sourceId||own.length!==1||raw.status==='cancelled'||raw.isCancelled===true||raw.isOrganizer===true||event.organizerEmail?.toLowerCase()===selfEmail.toLowerCase())throw new OperationError('OFE_INVITATION_SCOPE','Native evidence must prove one self attendee on an active invitation organized by someone else. Own events or ambiguous identities cannot be answered.',409);
    const sourceVersion=z.string().min(1).max(1000).refine(value=>!/[\r\n]/.test(value)).parse(event.sourceVersion);
    const organizerEmail=z.email().parse(event.organizerEmail);
    const response=provider==='google'?z.string().parse(own[0]!.responseStatus):z.object({response:z.string()}).parse(raw.responseStatus).response;
    return{event,sourceVersion,response,organizerEmail,otherAttendees:attendees.filter(row=>email(row)!==selfEmail.toLowerCase()).map(email),nativeHash:hash({id:sourceId,version:sourceVersion,title:event.title,start:event.start,end:event.end,organizerEmail,selfEmail,response})};
  }
  async preview(input:unknown,signal=AbortSignal.timeout(90_000)){
    const data=invitationResponseInputSchema.parse(input);
    const access=await this.authorization.access(data.connectionId);
    if(!access.connection.writeEnabled)throw new OperationError('OFE_INVITATION_WRITE','Reconnect this native calendar with explicit response/write scope before answering invitations.',403);
    const cached=await this.repository.transaction(async client=>(await client.query('SELECT body FROM calendar_events WHERE workspace_id=$1 AND user_id=$2 AND connection_id=$3 AND source_id=$4',[...this.scope(),data.connectionId,data.sourceId])).rows[0]);
    if(!cached||hash(cached.body)!==data.expectedSourceHash)throw new OperationError('OFE_INVITATION_STALE','The cached invitation changed. Sync and inspect the current native event before previewing a response.',409);
    const selfEmail=(await new CalendarService(this.repository).ownerEmail(data.connectionId,signal)).toLowerCase();
    const current=await this.native(access.connection.provider,access.token,data.sourceId,selfEmail,signal);
    if(cached.body.sourceVersion!==current.sourceVersion)throw new OperationError('OFE_INVITATION_STALE','The native invitation changed after the displayed snapshot. Sync it before responding.',409);
    const id=randomUUID();
    await this.repository.transaction(async client=>{
      const live=await client.query('SELECT 1 FROM calendar_connections WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND is_connected AND write_enabled AND authorization_generation=$4 FOR SHARE',[...this.scope(),data.connectionId,access.connection.authorizationGeneration]);if(!live.rowCount)throw new OperationError('OFE_INVITATION_STALE','Calendar authorization changed during response preview.',409);
      const pending=await client.query("SELECT 1 FROM calendar_responses WHERE workspace_id=$1 AND user_id=$2 AND connection_id=$3 AND source_id=$4 AND status IN ('dispatched','unknown')",[...this.scope(),data.connectionId,data.sourceId]);
      if(pending.rowCount)throw new OperationError('OFE_INVITATION_PENDING','A response for this invitation is unresolved. Verify its native outcome instead of sending another.',409);
      await client.query("INSERT INTO calendar_responses(workspace_id,user_id,id,connection_id,source_id,body,expires_at) VALUES($1,$2,$3,$4,$5,$6,now()+interval '10 minutes')",[...this.scope(),id,data.connectionId,data.sourceId,{...data,title:current.event.title,start:current.event.start,end:current.event.end,selfEmail,organizerEmail:current.organizerEmail,sourceVersion:current.sourceVersion,nativeHash:current.nativeHash,otherAttendees:current.otherAttendees,authorizationGeneration:access.connection.authorizationGeneration}]);
    });return(await this.list()).find(row=>row.id===id)!;
  }
  async confirm(id:string,input:unknown,signal=AbortSignal.timeout(120_000)){
    const decision=z.object({expectedVersion:z.number().int().positive(),confirmed:z.literal(true)}).strict().parse(input);
    const row=await this.repository.transaction(async client=>(await client.query('SELECT * FROM calendar_responses WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[...this.scope(),id])).rows[0]);
    if(!row||row.status!=='preview'||row.version!==decision.expectedVersion||new Date(row.expires_at).getTime()<=Date.now())throw new OperationError('OFE_INVITATION_STALE','This response preview was consumed, changed or expired.',409);
    const saved=bodySchema.parse(row.body),access=await this.authorization.access(saved.connectionId);
    if(!access.connection.writeEnabled||access.connection.authorizationGeneration!==saved.authorizationGeneration)throw new OperationError('OFE_INVITATION_STALE','Calendar response authorization changed after preview.',409);
    const selfEmail=(await new CalendarService(this.repository).ownerEmail(saved.connectionId,signal)).toLowerCase();
    if(selfEmail!==saved.selfEmail)throw new OperationError('OFE_INVITATION_IDENTITY','The native calendar owner changed after preview.',409);
    const fresh=await this.native(access.connection.provider,access.token,saved.sourceId,selfEmail,signal);
    if(fresh.nativeHash!==saved.nativeHash)throw new OperationError('OFE_INVITATION_STALE','The native invitation changed after preview. No response was sent.',409);
    await this.repository.transaction(async client=>{
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`${this.scope().join(':')}:rsvp:${saved.connectionId}:${saved.sourceId}`]);
      const live=await client.query('SELECT 1 FROM calendar_connections WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND is_connected AND write_enabled AND authorization_generation=$4 FOR SHARE',[...this.scope(),saved.connectionId,saved.authorizationGeneration]);if(!live.rowCount)throw new OperationError('OFE_INVITATION_STALE','Native response authorization was revoked before dispatch.',409);
      if((await client.query("SELECT 1 FROM calendar_responses WHERE workspace_id=$1 AND user_id=$2 AND connection_id=$3 AND source_id=$4 AND id<>$5 AND (status IN ('dispatched','unknown') OR status='completed' AND body->>'sourceVersion'=$6)",[...this.scope(),saved.connectionId,saved.sourceId,id,saved.sourceVersion])).rowCount)throw new OperationError('OFE_INVITATION_PENDING','Another response for this invitation is in flight, uncertain or already completed against this source version.',409);
      const consumed=await client.query("UPDATE calendar_responses SET status='dispatched',version=version+1,updated_at=now() WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND status='preview' AND version=$4 AND expires_at>now() RETURNING id",[...this.scope(),id,decision.expectedVersion]);
      if(!consumed.rowCount)throw new OperationError('OFE_INVITATION_STALE','This exact response preview was already consumed.',409);
      await client.query("INSERT INTO audit_events(workspace_id,user_id,action,target_id,metadata) VALUES($1,$2,'calendar.response.dispatched',$3,$4)",[...this.scope(),id,{sourceId:saved.sourceId,response:saved.response,sendResponse:saved.sendResponse}]);
    });
    try{
      const google=access.connection.provider==='google',url=new URL(this.url(access.connection.provider,saved.sourceId));
      if(google)url.searchParams.set('sendUpdates',saved.sendResponse?'all':'none');else url.pathname+=`/${saved.response==='accepted'?'accept':saved.response==='tentative'?'tentativelyAccept':'decline'}`;
      const payload=google?{attendees:[{email:selfEmail,responseStatus:saved.response,...saved.comment?{comment:saved.comment}:{}}],attendeesOmitted:true}:{comment:saved.comment,sendResponse:saved.sendResponse};
      const response=await fetch(url,{method:google?'PATCH':'POST',headers:{Authorization:`Bearer ${access.token}`,'Content-Type':'application/json',...google?{'If-Match':saved.sourceVersion}:{}},body:JSON.stringify(payload),redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(30_000)])});
      await response.body?.cancel();if(!response.ok)throw new OperationError('OFE_INVITATION_HTTP','The native provider did not confirm the response dispatch.',502);
      const observed=await this.native(access.connection.provider,access.token,saved.sourceId,selfEmail,signal);
      if(observed.response!==saved.response||google&&saved.otherAttendees.some(email=>!observed.otherAttendees.includes(email)))throw new OperationError('OFE_INVITATION_PROOF','The native response or preserved guest identities could not be verified.',409);
      await this.repository.transaction(async client=>{
        const live=await client.query('SELECT 1 FROM calendar_connections WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND is_connected AND authorization_generation=$4 FOR SHARE',[...this.scope(),saved.connectionId,saved.authorizationGeneration]);if(!live.rowCount)throw new OperationError('OFE_INVITATION_STALE','The response returned after native authorization changed.',409);
        const result=await client.query("UPDATE calendar_responses SET status='completed',version=version+1,verification='Native self response and guest preservation observed',updated_at=now() WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND status='dispatched' RETURNING id",[...this.scope(),id]);if(!result.rowCount)throw new OperationError('OFE_INVITATION_STALE','The dispatched response state changed before verification.',409);
        await client.query("INSERT INTO audit_events(workspace_id,user_id,action,target_id,metadata) VALUES($1,$2,'calendar.response.confirmed',$3,$4)",[...this.scope(),id,{response:saved.response,selfEmail,organizerEmail:saved.organizerEmail,sendResponse:saved.sendResponse}]);
      });
    }catch(error){
      logFailure('Native invitation response',error);
      await this.repository.transaction(client=>client.query("UPDATE calendar_responses SET status='unknown',version=version+1,error='The invitation response was dispatched but its outcome could not be proven. Verify the provider; this action cannot be replayed.',updated_at=now() WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND status='dispatched'",[...this.scope(),id]));
      throw new OperationError('OFE_INVITATION_UNKNOWN','The native invitation response is uncertain. Check the provider before another action; nothing was automatically repeated.',409);
    }
    return this.list();
  }
  async reconcile(id:string,input:unknown){
    const data=z.object({expectedVersion:z.number().int().positive(),outcome:z.enum(['provider-response-verified','provider-response-absent']),confirmed:z.literal(true)}).strict().parse(input);
    await this.repository.transaction(async client=>{
      const changed=await client.query("UPDATE calendar_responses SET status=$5,version=version+1,error=NULL,verification='Explicit owner observation after checking the native provider',updated_at=now() WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND version=$4 AND status='unknown' RETURNING id",[...this.scope(),id,data.expectedVersion,data.outcome==='provider-response-verified'?'completed':'failed']);
      if(!changed.rowCount)throw new OperationError('OFE_INVITATION_STALE','Only the current uncertain native response can be reconciled.',409);
      await client.query('INSERT INTO audit_events(workspace_id,user_id,action,target_id) VALUES($1,$2,$3,$4)',[...this.scope(),`calendar.response.${data.outcome}`,id]);
    });return this.list();
  }
}
