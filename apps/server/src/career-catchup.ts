import {createHash,randomUUID} from 'node:crypto';
import {Temporal} from '@js-temporal/polyfill';
import type {WorkspaceRepository} from './repository.js';
import type {JobService} from './jobs.js';
import {CareerService} from './career.js';
import {ScheduleService} from './reminders.js';
import {careerFields,weeklyCatchUpInputSchema,weeklyCatchUpResultSchema,weeklyQueueSchema} from '@ofe/contracts/domain';
import {OperationError} from './errors.js';

function queueId(value:string){const hash=createHash('sha256').update(value).digest('hex');return`${hash.slice(0,8)}-${hash.slice(8,12)}-5${hash.slice(13,16)}-a${hash.slice(17,20)}-${hash.slice(20,32)}`;}
export class CareerCatchUpService{
  constructor(readonly repository:WorkspaceRepository,readonly jobs:JobService){}
  async list(){
    return this.repository.transaction(async client=>weeklyQueueSchema.parse((await client.query("SELECT s.id,s.is_enabled,s.attempts,s.last_error,s.last_job_id,s.request,j.status AS job_status FROM task_schedules s LEFT JOIN jobs j ON j.workspace_id=s.workspace_id AND j.user_id=s.user_id AND j.id=s.last_job_id WHERE s.workspace_id=$1 AND s.user_id=$2 AND s.request->>'workflow'='weekly-impact' AND s.request->'career'->>'catchUp'='true' ORDER BY s.request->'career'->>'weekOf'",[this.repository.principal.workspaceId,this.repository.principal.user.id])).rows.map(row=>({id:row.id,weekOf:row.request.career.weekOf,timezone:row.request.career.timezone??'UTC',enabled:row.is_enabled,attempts:row.attempts,error:row.last_error??undefined,jobId:row.last_job_id??undefined,jobStatus:row.job_status??undefined}))));
  }
  async enqueue(input:unknown){
    const data=weeklyCatchUpInputSchema.parse(input);
    const from=Temporal.PlainDate.from(data.fromWeek);let today:Temporal.PlainDate;
    try{today=Temporal.Now.plainDateISO(data.timezone);}catch{throw new OperationError('OFE_TIMEZONE','Choose a valid IANA timezone.');}
    if(from.dayOfWeek!==1)throw new OperationError('OFE_CAREER_WEEK','Catch-up starts on a Monday.');
    if(!await this.repository.getProvider(data.providerId))throw new OperationError('OFE_NOT_FOUND','The private catch-up provider is unavailable.',404);
    const state=await new CareerService(this.repository).list(),existingWeeks=new Set(state.records.filter(record=>record.kind==='weekly').map(record=>String(record.data.weekOf)));
    const dates=state.records.filter(record=>record.kind==='brag'&&!record.data.sourceDetached).map(record=>careerFields.brag.parse(record.data).date);
    const weeks=[...new Set(dates.map(date=>{const day=Temporal.PlainDate.from(date);return day.subtract({days:day.dayOfWeek-1}).toString();}))].filter(week=>week>=from.toString()&&!existingWeeks.has(week)&&Temporal.PlainDate.compare(Temporal.PlainDate.from(week).add({days:6}),today)<0).sort();
    const queued:string[]=[];
    const blocked:string[]=[];
    for(const weekOf of weeks.slice(0,8)){
      const id=queueId(`${this.repository.principal.workspaceId}:${this.repository.principal.user.id}:weekly:${weekOf}`);
      const existing=await this.repository.transaction(async client=>(await client.query('SELECT request,attempts FROM task_schedules WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[this.repository.principal.workspaceId,this.repository.principal.user.id,id])).rows[0]);
      if(existing&&(!existing.request?.career?.catchUp||existing.request.career.weekOf!==weekOf))throw new OperationError('OFE_CAREER_QUEUE_CONFLICT','The weekly queue identity belongs to another workflow.',409);
      if(existing?.attempts>=3&&!data.retryFailed){blocked.push(weekOf);continue;}
      if(data.retryFailed&&existing?.attempts>=3)await this.repository.transaction(client=>client.query('UPDATE task_schedules SET attempts=0,last_error=NULL WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[this.repository.principal.workspaceId,this.repository.principal.user.id,id]));
      await new ScheduleService(this.repository,this.jobs).save({id,name:`Private weekly catch-up ${weekOf}`,intervalMinutes:15,startDelayMinutes:0,enabled:true,request:{runId:randomUUID(),threadId:randomUUID(),providerId:data.providerId,prompt:'Draft the completed private week from committed impact evidence only.',connectorIds:[],workflow:'weekly-impact',career:{weekOf,timezone:data.timezone,sourceIds:[],catchUp:true}}});
      queued.push(weekOf);
    }
    return weeklyCatchUpResultSchema.parse({queuedWeeks:queued,remainingWeeks:[...blocked,...weeks.slice(8)],coverage:'At most eight completed evidence-backed weeks per batch. Remaining includes unbatched or retry-exhausted weeks. Each week stops after a saved artifact or three admitted attempts; no external tools or customer scope.'});
  }
}
