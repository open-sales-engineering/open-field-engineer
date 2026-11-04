import {createHash,randomUUID} from 'node:crypto';
import {Temporal} from '@js-temporal/polyfill';
import {z} from 'zod';
import type {RunRequest,RunEvent} from '@ofe/contracts';
import {calendarAnalysisRequestSchema,calendarAnalysisSchema,calendarWeekSchema} from '@ofe/contracts/domain';
import {WorkspaceRepository} from './repository.js';
import {CalendarService} from './calendars.js';
import {OperationError} from './errors.js';

const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export function analysisWeek(input:z.infer<typeof calendarAnalysisRequestSchema>){
  try{
    const today=Temporal.Now.plainDateISO(input.timezone),start=input.mode==='selected-week'?Temporal.PlainDate.from(input.start!):today.subtract({days:today.dayOfWeek-1}).add({days:7});
    if(start.dayOfWeek!==1)throw new OperationError('OFE_CALENDAR_WEEK','Calendar analysis starts on a Monday.');
    return start.toString();
  }catch(error){if(error instanceof OperationError)throw error;throw new OperationError('OFE_TIMEZONE','Choose a valid calendar analysis date and IANA timezone.');}
}
export function summarizeWeek(week:z.infer<typeof calendarWeekSchema>){
  const active=week.events.filter(event=>!event.localDeleted),busy=active.filter(event=>event.busy&&!event.allDay);
  const firstDay=Temporal.PlainDate.from(week.start),from=firstDay.toZonedDateTime({timeZone:week.timezone,plainTime:'00:00'}).epochMilliseconds,through=firstDay.add({days:7}).toZonedDateTime({timeZone:week.timezone,plainTime:'00:00'}).epochMilliseconds;
  const intervals=busy.map(event=>({start:Math.max(from,Date.parse(event.start)),end:Math.min(through,Date.parse(event.end))})).filter(interval=>interval.start<interval.end).sort((a,b)=>a.start-b.start);
  let busyMinutes=0,end=-Infinity;
  for(const interval of intervals){busyMinutes+=Math.max(0,interval.end-Math.max(interval.start,end))/60_000;end=Math.max(end,interval.end);}
  const unique=[...new Map(busy.map(event=>[event.meetingIdentity?`${event.meetingIdentity}:${event.start}:${event.end}`:`${event.connectionId}:${event.sourceId}`,event])).values()];
  const conflicts:{first:string;second:string;start:string;end:string}[]=[];
  for(let first=0;first<unique.length;first++)for(let second=first+1;second<unique.length;second++){
    const a=unique[first]!,b=unique[second]!,start=Math.max(from,Date.parse(a.start),Date.parse(b.start)),end=Math.min(through,Date.parse(a.end),Date.parse(b.end));
    if(start<end){if(conflicts.length>=200)throw new OperationError('OFE_CALENDAR_ANALYSIS_LIMIT','This week has over 200 conflict pairs. Narrow/review the native calendar sources.',413);conflicts.push({first:a.title,second:b.title,start:new Date(start).toISOString(),end:new Date(end).toISOString()});}
  }
  const workdays=week.days.filter(day=>day.workday).length;
  return{eventRecords:active.length,workdays,busyMinutes,focusGaps:week.suggestions,conflicts,summary:`${active.length} native event records across ${workdays} recorded workdays; ${Math.round(busyMinutes)} non-overlapping busy minutes, ${conflicts.length} observed overlap pairs and ${week.suggestions.length} suggested 45-minute focus gaps. Calendar records are not proof of attendance or completed work.`,coverage:'Fresh native authorized calendars and private local corrections only. Duplicate observed meeting identities do not create false overlap pairs. Focus gaps are read-only suggestions; no calendar write was made.'};
}
export class CalendarAnalysisService{
  constructor(readonly repository:WorkspaceRepository){}
  async list(){
    return this.repository.transaction(async client=>(await client.query('SELECT * FROM calendar_analyses WHERE workspace_id=$1 AND user_id=$2 ORDER BY updated_at DESC LIMIT 30',[this.repository.principal.workspaceId,this.repository.principal.user.id])).rows.map(row=>calendarAnalysisSchema.parse({...row.body,id:row.id,version:row.version,acknowledged:row.is_acknowledged,createdAt:new Date(row.updated_at).toISOString()})));
  }
  async validate(request:RunRequest){
    if(!request.weekAnalysis||request.accountId||request.connectorIds.length)throw new OperationError('OFE_CALENDAR_ANALYSIS_SCOPE','Week analysis uses native private calendars and no customer or generic tool override.');
    const input=calendarAnalysisRequestSchema.parse(request.weekAnalysis);analysisWeek(input);
    if(!(await new CalendarService(this.repository).list()).some(connection=>connection.connected))throw new OperationError('OFE_CALENDAR_DISCONNECTED','Connect at least one native calendar before analysis.',409);
    return input;
  }
  async run(request:RunRequest,signal:AbortSignal){
    const input=await this.validate(request),start=analysisWeek(input),calendars=new CalendarService(this.repository),sources=(await calendars.list()).filter(connection=>connection.connected);
    const week=await calendars.week({start,timezone:input.timezone},true,signal),summary=summarizeWeek(week);
    const current=(await calendars.list()).filter(connection=>connection.connected);
    if(hash(sources)!==hash(current))throw new OperationError('OFE_CALENDAR_STALE','Native calendar authorization changed during analysis.',409);
    await this.repository.transaction(async client=>{
      signal.throwIfAborted();const job=await client.query("SELECT 1 FROM jobs WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND status='running' AND cancellation_requested=false AND lease_expires_at>now() FOR UPDATE",[this.repository.principal.workspaceId,this.repository.principal.user.id,request.runId]);if(!job.rowCount)throw new OperationError('OFE_CANCELLED','Calendar analysis was cancelled.',409);
      const scope=await client.query('SELECT generation FROM calendar_sync_state WHERE workspace_id=$1 AND user_id=$2 FOR SHARE',[this.repository.principal.workspaceId,this.repository.principal.user.id]);if(scope.rows[0]?.generation!==week.revision)throw new OperationError('OFE_CALENDAR_STALE','A newer native week sync superseded this analysis. Review its current scope.',409);
      for(const source of sources)if(!(await client.query('SELECT 1 FROM calendar_connections WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND is_connected AND authorization_generation=$4 FOR SHARE',[this.repository.principal.workspaceId,this.repository.principal.user.id,source.id,source.authorizationGeneration])).rowCount)throw new OperationError('OFE_CALENDAR_STALE','A native source disconnected before the analysis could be saved.',409);
      const body={start,timezone:input.timezone,...summary},fingerprint=hash(body),id=randomUUID();
      const saved=await client.query('INSERT INTO calendar_analyses(workspace_id,user_id,id,week_start,timezone,body,content_hash) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(workspace_id,user_id,week_start,timezone) DO UPDATE SET body=excluded.body,content_hash=excluded.content_hash,is_acknowledged=CASE WHEN calendar_analyses.content_hash=excluded.content_hash THEN calendar_analyses.is_acknowledged ELSE false END,version=CASE WHEN calendar_analyses.content_hash=excluded.content_hash THEN calendar_analyses.version ELSE calendar_analyses.version+1 END,updated_at=now() RETURNING id',[this.repository.principal.workspaceId,this.repository.principal.user.id,id,start,input.timezone,body,fingerprint]);
      await client.query("UPDATE jobs SET status='completed',result=$4,progress='Native week analysis ready for acknowledgement',updated_at=now() WHERE workspace_id=$1 AND user_id=$2 AND id=$3",[this.repository.principal.workspaceId,this.repository.principal.user.id,request.runId,{analysisId:saved.rows[0].id,start,timezone:input.timezone}]);
    });return this.list();
  }
  async acknowledge(id:string,input:unknown){
    const data=z.object({expectedVersion:z.number().int().positive(),acknowledged:z.literal(true)}).strict().parse(input);
    await this.repository.transaction(async client=>{
      const result=await client.query('UPDATE calendar_analyses SET is_acknowledged=true WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND version=$4',[this.repository.principal.workspaceId,this.repository.principal.user.id,id,data.expectedVersion]);if(!result.rowCount)throw new OperationError('OFE_CALENDAR_ANALYSIS_STALE','The private analysis changed. Review its current version before acknowledging.',409);
    });return this.list();
  }
}
export class CalendarAnalysisRunner{
  private readonly controller=new AbortController();
  constructor(readonly service:CalendarAnalysisService,readonly emit:(event:RunEvent)=>Promise<void>){}
  cancelAll(){this.controller.abort();}
  invalidateRecord(){}
  invalidateProvider(){}
  invalidateConnector(){this.cancelAll();}
  async run(request:RunRequest){await this.emit({runId:request.runId,type:'progress',message:'Analyzing the scoped native calendar week...'});await this.service.run(request,AbortSignal.any([this.controller.signal,AbortSignal.timeout(600_000)]));}
}
