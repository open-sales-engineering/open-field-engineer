import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {runRequestSchema,type RunRequest} from '@ofe/contracts';
import {reminderInputSchema,reminderSchema,scheduleSchema} from '@ofe/contracts/domain';
import {WorkspaceRepository} from './repository.js';
import {OperationError,appError,logFailure} from './errors.js';
import {withOperationalContext} from '../../../packages/platform/src/operational-log.js';
import {JobService} from './jobs.js';
import {AuthService,userSummary} from './auth.js';
import {Temporal} from '@js-temporal/polyfill';
import {analysisWeek} from './calendar-analysis.js';
import type {PoolClient} from 'pg';

const scheduleInputSchema=z.object({id:z.uuid().optional(),name:z.string().trim().min(1).max(200),intervalMinutes:z.number().int().min(15).max(10080),enabled:z.boolean(),request:runRequestSchema,runOnce:z.boolean().default(false),startDelayMinutes:z.number().int().min(0).max(10080).optional()}).strict();
export class ReminderService{
  constructor(readonly repository:WorkspaceRepository){}
  async captureSourceWith(client:PoolClient,input:{sourceRef:string;title:string;description:string;priority:'urgent'|'high'|'medium'|'low';snoozedUntil?:string}){
    const data=reminderInputSchema.parse({...input,status:'open'});
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`${this.repository.principal.user.id}:reminders`]);
    const forgotten=await client.query('SELECT 1 FROM reminder_tombstones WHERE workspace_id=$1 AND user_id=$2 AND source_ref=$3',[this.repository.principal.workspaceId,this.repository.principal.user.id,data.sourceRef]);
    if(forgotten.rowCount)return{skipped:'forgotten' as const};
    const existing=await client.query('SELECT id FROM internal_reminders WHERE workspace_id=$1 AND user_id=$2 AND source_ref=$3',[this.repository.principal.workspaceId,this.repository.principal.user.id,data.sourceRef]);
    if(existing.rowCount)return{id:z.uuid().parse(existing.rows[0]?.id),skipped:'existing' as const};
    const id=randomUUID(),position=(await client.query("SELECT coalesce(max(position),0)+1 AS position FROM internal_reminders WHERE workspace_id=$1 AND user_id=$2 AND priority=$3 AND status='open'",[this.repository.principal.workspaceId,this.repository.principal.user.id,data.priority])).rows[0]?.position;
    await client.query("INSERT INTO internal_reminders(workspace_id,user_id,id,body,priority,status,position,source_ref) VALUES($1,$2,$3,$4,$5,'open',$6,$7)",[this.repository.principal.workspaceId,this.repository.principal.user.id,id,{...input,status:'open'},data.priority,position,data.sourceRef]);
    return{id};
  }
  async list(showClosed=false){
    return this.repository.transaction(async(client)=>(await client.query(`
      SELECT * FROM internal_reminders WHERE workspace_id=$1 AND user_id=$2 AND ($3 OR status='open')
      ORDER BY CASE priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,position,updated_at,id LIMIT 1000
    `,[this.repository.principal.workspaceId,this.repository.principal.user.id,showClosed])).rows.map((row)=>reminderSchema.parse({...row.body,id:row.id,position:row.position,version:row.version,updatedAt:new Date(row.updated_at).toISOString()})));
  }
  async save(input:unknown){
    const data=reminderInputSchema.parse(input);const id=data.id??randomUUID();
    await this.repository.transaction(async(client)=>{
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`${this.repository.principal.user.id}:reminders`]);
      const current=await client.query('SELECT * FROM internal_reminders WHERE workspace_id=$1 AND user_id=$2 AND id=$3 FOR UPDATE',[this.repository.principal.workspaceId,this.repository.principal.user.id,id]);
      if((current.rowCount&&current.rows[0]?.version!==data.expectedVersion)||(!current.rowCount&&data.expectedVersion))throw new OperationError('OFE_REMINDER_STALE','The reminder changed. Reload before saving.',409);
      if(current.rowCount&&current.rows[0]?.source_ref!==(data.sourceRef??null))throw new OperationError('OFE_REMINDER_SOURCE','A discovered reminder must retain its original source identity.',409);
      if(data.sourceRef){
        const forgotten=await client.query('SELECT 1 FROM reminder_tombstones WHERE workspace_id=$1 AND user_id=$2 AND source_ref=$3',[this.repository.principal.workspaceId,this.repository.principal.user.id,data.sourceRef]);
        if(forgotten.rowCount)throw new OperationError('OFE_REMINDER_FORGOTTEN','This source was deliberately deleted and will not be recreated.',409);
      }
      let position=current.rowCount?Number(current.rows[0]?.position):0;
      if(!current.rowCount||current.rows[0]?.priority!==data.priority||current.rows[0]?.status!==data.status){
        const last=await client.query('SELECT coalesce(max(position),0)+1 AS position FROM internal_reminders WHERE workspace_id=$1 AND user_id=$2 AND priority=$3 AND status=$4',[this.repository.principal.workspaceId,this.repository.principal.user.id,data.priority,data.status]);position=Number(last.rows[0]?.position);
      }
      await client.query(`
        INSERT INTO internal_reminders(workspace_id,user_id,id,body,priority,status,position,source_ref) VALUES($1,$2,$3,$4,$5,$6,$7,$8)
        ON CONFLICT(workspace_id,user_id,id) DO UPDATE SET body=excluded.body,priority=excluded.priority,status=excluded.status,position=excluded.position,version=internal_reminders.version+1,updated_at=now()
      `,[this.repository.principal.workspaceId,this.repository.principal.user.id,id,{title:data.title,description:data.description,priority:data.priority,status:data.status,dueDate:data.dueDate,snoozedUntil:data.snoozeDays?new Date(Date.now()+data.snoozeDays*86400_000).toISOString():data.snoozedUntil,sourceRef:data.sourceRef},data.priority,data.status,position,data.sourceRef??null]);
    });
    return this.list(true);
  }
  async move(id:string,direction:'up'|'down'){
    await this.repository.transaction(async(client)=>{
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`${this.repository.principal.user.id}:reminders`]);
      const rows=await client.query('SELECT * FROM internal_reminders WHERE workspace_id=$1 AND user_id=$2 AND id=$3 FOR UPDATE',[this.repository.principal.workspaceId,this.repository.principal.user.id,id]);
      if(!rows.rowCount)throw new OperationError('OFE_NOT_FOUND','Reminder not found.',404);
      const row=rows.rows[0];
      const other=await client.query(`SELECT id,position FROM internal_reminders WHERE workspace_id=$1 AND user_id=$2 AND status=$3 AND priority=$4 AND position ${direction==='up'?'<':'>'} $5 ORDER BY position ${direction==='up'?'DESC':'ASC'},id LIMIT 1 FOR UPDATE`,[this.repository.principal.workspaceId,this.repository.principal.user.id,row.status,row.priority,row.position]);
      if(!other.rowCount)throw new OperationError('OFE_REMINDER_BOUNDARY','The reminder is already at this ordering boundary.',409);
      await client.query('UPDATE internal_reminders SET position=$4,version=version+1,updated_at=now() WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[this.repository.principal.workspaceId,this.repository.principal.user.id,id,other.rows[0]?.position]);
      await client.query('UPDATE internal_reminders SET position=$4,version=version+1,updated_at=now() WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[this.repository.principal.workspaceId,this.repository.principal.user.id,other.rows[0]?.id,row.position]);
    });
    return this.list(true);
  }
  async bulk(input:unknown){
    const data=z.object({action:z.enum(['complete-all','clear-completed','reset']),confirm:z.literal(true),allowRecapture:z.boolean().default(false)}).strict().parse(input);
    await this.repository.transaction(async client=>{
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`${this.repository.principal.user.id}:reminders`]);
      if(data.action==='complete-all')await client.query("UPDATE internal_reminders SET status='completed',body=body||'{\"status\":\"completed\"}'::jsonb,version=version+1,updated_at=now() WHERE workspace_id=$1 AND user_id=$2 AND status='open'",[this.repository.principal.workspaceId,this.repository.principal.user.id]);
      else{
        const removed=await client.query("DELETE FROM internal_reminders WHERE workspace_id=$1 AND user_id=$2 AND ($3 OR status='completed') RETURNING source_ref",[this.repository.principal.workspaceId,this.repository.principal.user.id,data.action==='reset']);
        for(const row of removed.rows)if(row.source_ref)await client.query('INSERT INTO reminder_tombstones(workspace_id,user_id,source_ref) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[this.repository.principal.workspaceId,this.repository.principal.user.id,row.source_ref]);
        if(data.action==='reset'&&data.allowRecapture){
          await client.query('DELETE FROM reminder_tombstones WHERE workspace_id=$1 AND user_id=$2',[this.repository.principal.workspaceId,this.repository.principal.user.id]);
          await client.query("UPDATE discovery_candidates SET status='pending',target_id=NULL,version=version+1 WHERE workspace_id=$1 AND user_id=$2 AND body->>'purpose' IN ('reminder','issue-work')",[this.repository.principal.workspaceId,this.repository.principal.user.id]);
        }
      }
    });return this.list(true);
  }
  async remove(id:string,version:number){
    await this.repository.transaction(async(client)=>{
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`${this.repository.principal.user.id}:reminders`]);
      const row=await client.query('DELETE FROM internal_reminders WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND version=$4 RETURNING source_ref',[this.repository.principal.workspaceId,this.repository.principal.user.id,id,version]);
      if(!row.rowCount)throw new OperationError('OFE_REMINDER_STALE','The reminder changed or was removed.',409);
      if(row.rows[0]?.source_ref)await client.query('INSERT INTO reminder_tombstones(workspace_id,user_id,source_ref) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[this.repository.principal.workspaceId,this.repository.principal.user.id,row.rows[0].source_ref]);
    });return this.list(true);
  }
}
export class ScheduleService{
  constructor(readonly repository:WorkspaceRepository,private readonly jobs:JobService){}
  async list(){
    return this.repository.transaction(async(client)=>(await client.query('SELECT * FROM task_schedules WHERE workspace_id=$1 AND user_id=$2 ORDER BY order_position,next_run_at,id',[this.repository.principal.workspaceId,this.repository.principal.user.id])).rows.map((row)=>scheduleSchema.parse({id:row.id,name:row.name,intervalMinutes:row.interval_minutes,enabled:row.is_enabled,nextRunAt:new Date(row.next_run_at).toISOString(),lastJobId:row.last_job_id??undefined,error:row.last_error??undefined,runOnce:row.run_once,position:row.order_position})));
  }
  async save(input:unknown){
    const data=scheduleInputSchema.parse(input);
    if(data.request.workflow==='mcp-tool'||data.request.workflow==='crm-enrich'||data.request.workflow==='zendesk-tickets'||data.request.workflow==='native-action'||data.request.workflow==='native-source')throw new OperationError('OFE_SCHEDULE_INTERACTIVE','Direct native actions, external tool, CRM and ticket lookups require interactive approval and cannot be scheduled.');
    const request=await this.jobs.validate(this.repository,data.request);
    await this.repository.transaction(client=>this.saveWith(client,data,request));
    return this.list();
  }
  async saveWith(client:PoolClient,input:unknown,request:RunRequest){
      const data=scheduleInputSchema.parse(input);
      if(['mcp-tool','crm-enrich','zendesk-tickets','native-action','native-source'].includes(request.workflow??''))throw new OperationError('OFE_SCHEDULE_INTERACTIVE','Direct external/native actions cannot be automatically scheduled.');
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`${this.repository.principal.workspaceId}:${this.repository.principal.user.id}:schedule-order`]);
      const id=data.id??randomUUID();
      const existing=await client.query('SELECT order_position FROM task_schedules WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[this.repository.principal.workspaceId,this.repository.principal.user.id,id]);
      const last=await client.query('SELECT coalesce(max(order_position),0)+1 AS position FROM task_schedules WHERE workspace_id=$1 AND user_id=$2',[this.repository.principal.workspaceId,this.repository.principal.user.id]);
      const position=existing.rows[0]?.order_position??last.rows[0]?.position;
      await client.query(`
      INSERT INTO task_schedules(workspace_id,user_id,id,name,request,interval_minutes,is_enabled,next_run_at,run_once,order_position)
      VALUES($1,$2,$3,$4,$5,$6,$7,now()+make_interval(mins=>$8),$9,$10)
      ON CONFLICT(workspace_id,user_id,id) DO UPDATE SET name=excluded.name,request=excluded.request,interval_minutes=excluded.interval_minutes,is_enabled=excluded.is_enabled,run_once=excluded.run_once,next_run_at=CASE WHEN excluded.is_enabled AND NOT task_schedules.is_enabled THEN excluded.next_run_at ELSE task_schedules.next_run_at END,pending_request=CASE WHEN excluded.is_enabled THEN task_schedules.pending_request ELSE NULL END,updated_at=now()
    `,[this.repository.principal.workspaceId,this.repository.principal.user.id,id,data.name,request,data.intervalMinutes,data.enabled,data.startDelayMinutes??data.intervalMinutes,data.runOnce,position]);
  }
  async run(id:string,manual=false){
    let blockedMessage:string|undefined,blockedCode:string|undefined;
    const request=await this.repository.transaction(async(client)=>{
      const result=await client.query('SELECT request,pending_request,attempts,last_job_id FROM task_schedules WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND ($4 OR (is_enabled AND next_run_at<=now()) OR pending_request IS NOT NULL) FOR UPDATE',[this.repository.principal.workspaceId,this.repository.principal.user.id,id,manual]);
      if(!result.rowCount)return undefined;
      if(result.rows[0]?.pending_request)return runRequestSchema.parse(result.rows[0].pending_request);
      const template=runRequestSchema.parse(result.rows[0]?.request);
      if(template.workflow==='daily-brief'&&template.daily&&(template.daily.attendanceSources.length||template.daily.commercialSources.length||template.daily.returnSources)&&result.rows[0]?.last_job_id){
        const last=(await client.query('SELECT status,error FROM jobs WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[this.repository.principal.workspaceId,this.repository.principal.user.id,result.rows[0].last_job_id])).rows[0];
        if(last?.status==='failed'&&['OFE_GONG_STALE','OFE_GONG_IDENTITY','OFE_COMMERCIAL_STALE','OFE_COMMERCIAL_ACTOR','OFE_COMMERCIAL_PIN','OFE_API_AUTH','OFE_RETURN_SOURCE_STALE','OFE_FEED_STALE'].includes(last.error?.code)){
          blockedMessage='A selected native daily source changed identity, credentials or authorization. Explicitly renew/review this schedule before another automatic run.';blockedCode='OFE_DAILY_SOURCE_REVIEW';
          await client.query('UPDATE task_schedules SET is_enabled=false,pending_request=NULL,last_error=$4 WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[this.repository.principal.workspaceId,this.repository.principal.user.id,id,blockedMessage]);return undefined;
        }
      }
      if(template.workflow==='week-analysis'&&template.weekAnalysis&&!manual){
        const now=Temporal.Now.zonedDateTimeISO(template.weekAnalysis.timezone),start=analysisWeek(template.weekAnalysis);
        const existing=await client.query('SELECT 1 FROM calendar_analyses WHERE workspace_id=$1 AND user_id=$2 AND week_start=$3 AND timezone=$4',[this.repository.principal.workspaceId,this.repository.principal.user.id,start,template.weekAnalysis.timezone]);
        if(existing.rowCount||now.dayOfWeek<template.weekAnalysis.dueWeekday||now.dayOfWeek===template.weekAnalysis.dueWeekday&&now.hour<template.weekAnalysis.dueHour){await client.query('UPDATE task_schedules SET next_run_at=now()+make_interval(mins=>interval_minutes) WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[this.repository.principal.workspaceId,this.repository.principal.user.id,id]);return undefined;}
      }
      if(template.workflow==='weekly-impact'&&template.career?.catchUp){
        const done=await client.query("SELECT 1 FROM career_records WHERE workspace_id=$1 AND user_id=$2 AND kind='weekly' AND body->>'weekOf'=$3 LIMIT 1",[this.repository.principal.workspaceId,this.repository.principal.user.id,template.career.weekOf]);
        if(done.rowCount||result.rows[0]?.attempts>=3){blockedMessage=done.rowCount?'A weekly artifact is already saved for this period.':'Weekly catch-up reached three admitted attempts. Review source/provider errors before explicitly retrying.';await client.query('UPDATE task_schedules SET is_enabled=false,last_error=$4 WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[this.repository.principal.workspaceId,this.repository.principal.user.id,id,done.rowCount?null:blockedMessage]);return undefined;}
        if(result.rows[0]?.last_job_id){const last=await client.query('SELECT status FROM jobs WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[this.repository.principal.workspaceId,this.repository.principal.user.id,result.rows[0].last_job_id]);if(['queued','running','waiting_approval'].includes(last.rows[0]?.status)){blockedMessage='This private week already has an active task. Finish or cancel it before retrying.';return undefined;}}
      }
      if(template.workflow==='daily-brief'&&template.daily&&!manual){
        const now=Temporal.Now.zonedDateTimeISO(template.daily.timezone),date=now.toPlainDate().toString();
        const completed=await client.query('SELECT 1 FROM daily_runs WHERE workspace_id=$1 AND user_id=$2 AND kind=$3 AND run_date=$4 LIMIT 1',[this.repository.principal.workspaceId,this.repository.principal.user.id,template.daily.kind,date]);
        const leave=template.daily.leave.some(period=>period.start<=date&&period.end>=date);
        const start=now.toPlainDate().toZonedDateTime({timeZone:template.daily.timezone,plainTime:'00:00'}).toInstant().toString(),end=now.toPlainDate().add({days:1}).toZonedDateTime({timeZone:template.daily.timezone,plainTime:'00:00'}).toInstant().toString();
        const dayOff=await client.query("SELECT 1 FROM calendar_events WHERE workspace_id=$1 AND user_id=$2 AND body->>'dayOff'='true' AND (body->>'start')::timestamptz<$4 AND (body->>'end')::timestamptz>$3 LIMIT 1",[this.repository.principal.workspaceId,this.repository.principal.user.id,start,end]);
        if(completed.rowCount||leave||dayOff.rowCount||template.daily.weekdaysOnly&&now.dayOfWeek>5||now.hour<template.daily.dueHour){await client.query('UPDATE task_schedules SET next_run_at=now()+make_interval(mins=>interval_minutes) WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[this.repository.principal.workspaceId,this.repository.principal.user.id,id]);return undefined;}
        template.daily={...template.daily,date};
      }
      const runId=randomUUID();const admitted:RunRequest={...template,runId,threadId:runId};
      if(admitted.workflow==='weekly-impact'&&admitted.career&&!admitted.career.catchUp){
        const date=new Date();const day=(date.getUTCDay()+6)%7;date.setUTCDate(date.getUTCDate()-day-7);
        admitted.career={...admitted.career,weekOf:date.toISOString().slice(0,10)};
      }
      await client.query('UPDATE task_schedules SET pending_request=$4,last_error=NULL,updated_at=now() WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[this.repository.principal.workspaceId,this.repository.principal.user.id,id,admitted]);
      return admitted;
    });
    if(!request){if(manual)throw new OperationError(blockedCode??(blockedMessage?'OFE_CAREER_QUEUE_BLOCKED':'OFE_NOT_FOUND'),blockedMessage??'Schedule not found.',blockedMessage?409:404);return;}
    try{
      const job=await this.jobs.submit(this.repository,request);
      await this.repository.transaction((client)=>client.query("UPDATE task_schedules SET last_job_id=$4::uuid,last_error=NULL,pending_request=NULL,attempts=attempts+1,is_enabled=CASE WHEN run_once THEN false ELSE is_enabled END,next_run_at=now()+make_interval(mins=>interval_minutes) WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND pending_request->>'runId'=$4::text",[this.repository.principal.workspaceId,this.repository.principal.user.id,id,job.id]));
      return job;
    }catch(error){
      const noEvidence=error instanceof OperationError&&error.code==='OFE_CAREER_EVIDENCE'&&request.workflow==='weekly-impact'&&request.career?.catchUp===true;
      const capacity=error instanceof OperationError&&error.code==='OFE_JOB_LIMIT';
      const staleDaily=request.workflow==='daily-brief'&&Boolean(request.daily?.attendanceSources.length||request.daily?.commercialSources.length||request.daily?.returnSources)&&error instanceof OperationError&&['OFE_GONG_STALE','OFE_GONG_IDENTITY','OFE_COMMERCIAL_STALE','OFE_COMMERCIAL_ACTOR','OFE_COMMERCIAL_PIN','OFE_NOT_FOUND','OFE_API_AUTH','OFE_RETURN_SOURCE_STALE','OFE_FEED_STALE'].includes(error.code);
      await this.repository.transaction((client)=>client.query('UPDATE task_schedules SET last_error=$4,pending_request=NULL,is_enabled=CASE WHEN $5 THEN false ELSE is_enabled END,next_run_at=now()+make_interval(mins=>CASE WHEN $6 THEN 1 ELSE interval_minutes END) WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[this.repository.principal.workspaceId,this.repository.principal.user.id,id,appError(error).message,noEvidence||staleDaily||Boolean((request.sourceBatch||request.prepAdmission||request.prepScout)&&!capacity),capacity]));
      throw error;
    }
  }
  async move(id:string,direction:'up'|'down'){
    await this.repository.transaction(async client=>{
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`${this.repository.principal.workspaceId}:${this.repository.principal.user.id}:schedule-order`]);
      const current=(await client.query('SELECT order_position FROM task_schedules WHERE workspace_id=$1 AND user_id=$2 AND id=$3 FOR UPDATE',[this.repository.principal.workspaceId,this.repository.principal.user.id,id])).rows[0];
      if(!current)throw new OperationError('OFE_NOT_FOUND','The workflow schedule is unavailable.',404);
      const other=(await client.query(`SELECT id,order_position FROM task_schedules WHERE workspace_id=$1 AND user_id=$2 AND order_position ${direction==='up'?'<':'>'} $3 ORDER BY order_position ${direction==='up'?'DESC':'ASC'} LIMIT 1 FOR UPDATE`,[this.repository.principal.workspaceId,this.repository.principal.user.id,current.order_position])).rows[0];
      if(!other)throw new OperationError('OFE_SCHEDULE_BOUNDARY','The workflow is already at this ordering boundary.',409);
      await client.query('UPDATE task_schedules SET order_position=$4 WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[this.repository.principal.workspaceId,this.repository.principal.user.id,id,other.order_position]);
      await client.query('UPDATE task_schedules SET order_position=$4 WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[this.repository.principal.workspaceId,this.repository.principal.user.id,other.id,current.order_position]);
    });return this.list();
  }
  async remove(id:string){
    await this.repository.transaction(async(client)=>{const result=await client.query('DELETE FROM task_schedules WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[this.repository.principal.workspaceId,this.repository.principal.user.id,id]);if(!result.rowCount)throw new OperationError('OFE_NOT_FOUND','Schedule not found.',404);});
    return this.list();
  }
  async enable(id:string,enabled:boolean){
    const request=await this.repository.transaction(async(client)=>{
      const current=await client.query('SELECT request FROM task_schedules WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[this.repository.principal.workspaceId,this.repository.principal.user.id,id]);
      if(!current.rowCount)throw new OperationError('OFE_NOT_FOUND','Schedule not found.',404);
      return runRequestSchema.parse(current.rows[0]?.request);
    });
    if(enabled)await this.jobs.validate(this.repository,request);
    await this.repository.transaction((client)=>client.query('UPDATE task_schedules SET is_enabled=$4,pending_request=CASE WHEN $4 THEN pending_request ELSE NULL END,next_run_at=CASE WHEN $4 AND NOT is_enabled THEN now()+make_interval(mins=>interval_minutes) ELSE next_run_at END,updated_at=now() WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[this.repository.principal.workspaceId,this.repository.principal.user.id,id,enabled]));
    return this.list();
  }
}
export class Scheduler{
  private timer?:ReturnType<typeof setInterval>;private inFlight?:Promise<void>;
  constructor(private readonly auth:AuthService,private readonly jobs:JobService){}
  start(){this.timer=setInterval(()=>{void this.tick();},60_000);this.timer.unref();void this.tick();}
  tick(){return this.inFlight??=withOperationalContext({logger:this.auth.database.operationalLog},()=>this.sweep().finally(()=>{this.inFlight=undefined;}));}
  private async sweep(){
    try{
      await this.auth.database.assertAdmission();
      await this.auth.database.pool.query('SELECT ofe_expire_memory()');
      const refs=await this.auth.database.pool.query('SELECT * FROM ofe_worker_principals()');
      for(const row of refs.rows)await withOperationalContext({logger:this.auth.database.operationalLog,scope:{userId:z.uuid().parse(row.user_id),workspaceId:z.uuid().parse(row.workspace_id)}},async()=>{
        try{
          const user=await this.auth.database.pool.query('SELECT * FROM users WHERE id=$1 AND is_active=true',[row.user_id]);if(!user.rowCount)return;
          const principal=await this.auth.principal({hash:'scheduler',user:userSummary(user.rows[0])},z.uuid().parse(row.workspace_id));
          const repo=new WorkspaceRepository(this.auth.database,principal,this.auth.secrets,this.auth.config);
          await this.jobs.reconcile(repo);
          const due=await repo.transaction((client)=>client.query('SELECT id FROM task_schedules WHERE workspace_id=$1 AND user_id=$2 AND ((is_enabled AND next_run_at<=now()) OR pending_request IS NOT NULL) ORDER BY order_position,next_run_at,id LIMIT 50',[principal.workspaceId,principal.user.id]));
          for(const schedule of due.rows)await new ScheduleService(repo,this.jobs).run(z.uuid().parse(schedule.id));
        }catch(error){logFailure('Scheduled task admission',error);}
      });
    }catch(error){logFailure('Scheduler tick',error);}
  }
  async stop(){if(this.timer)clearInterval(this.timer);await this.inFlight;}
}
