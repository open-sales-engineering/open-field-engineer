import {randomUUID} from 'node:crypto';
import {Temporal} from '@js-temporal/polyfill';
import {z} from 'zod';
import {dailyRequestSchema,dailyRunSchema,type dailyPrioritySchema} from '@ofe/contracts/domain';
import type {RunRequest,RunEvent} from '@ofe/contracts';
import {WorkspaceRepository} from './repository.js';
import {CallService} from './calls.js';
import {ReminderService} from './reminders.js';
import {ReleaseService} from './releases.js';
import {CalendarService} from './calendars.js';
import {VaultService} from './vault.js';
import {requireWrite} from './database.js';
import {OperationError} from './errors.js';
import {privateTriage} from './private-triage.js';
import {GitHubWorkService} from './github-work.js';
import {CommercialHistoryService,compareCommercialObservations} from './commercial-history.js';

export function dailyDate(input:z.infer<typeof dailyRequestSchema>){
  try{return input.date?Temporal.PlainDate.from(input.date):Temporal.Now.plainDateISO(input.timezone);}catch{throw new OperationError('OFE_TIMEZONE','Choose a valid daily date and IANA timezone.');}
}
export class DailyService{
  constructor(readonly repository:WorkspaceRepository){}
  async list(){return this.repository.transaction(async client=>(await client.query('SELECT body FROM daily_runs WHERE workspace_id=$1 AND user_id=$2 ORDER BY created_at DESC LIMIT 100',[this.repository.principal.workspaceId,this.repository.principal.user.id])).rows.map(row=>dailyRunSchema.parse(row.body)));}
  async validate(request:RunRequest){
    requireWrite(this.repository.principal);
    if(!request.daily||request.accountId||request.connectorIds.length)throw new OperationError('OFE_DAILY_SCOPE','Daily briefs use a private date/window and recorded workspace sources, not generic tool execution.');
    const data=dailyRequestSchema.parse(request.daily);dailyDate(data);
    try{Temporal.Now.zonedDateTimeISO(data.timezone);}catch{throw new OperationError('OFE_TIMEZONE','Choose a valid IANA timezone.');}
    if(data.kind==='return'&&(!data.from||!data.through||data.from>data.through||Temporal.PlainDate.from(data.from).until(Temporal.PlainDate.from(data.through)).days>90))throw new OperationError('OFE_RETURN_WINDOW','Return briefs require a positive window of at most 90 days.');
    if(new Set(data.commercialSources.map(source=>source.sourceId)).size!==data.commercialSources.length||new Set(data.commercialBaselineIds).size!==data.commercialBaselineIds.length)throw new OperationError('OFE_COMMERCIAL_SCOPE','Select each native commercial source and baseline once.');
    const commercial=new CommercialHistoryService(this.repository);
    for(const source of data.commercialSources)await commercial.prepare(source);
    const baselineSources=new Set<string>();
    for(const id of data.commercialBaselineIds){const baseline=await commercial.observation(id);if(baselineSources.has(baseline.sourceId)||!data.commercialSources.some(source=>source.sourceId===baseline.sourceId&&source.sourceGeneration===baseline.sourceGeneration))throw new OperationError('OFE_COMMERCIAL_BASELINE','Select one original native baseline for each explicitly acquired current source.',409);baselineSources.add(baseline.sourceId);}
    return data;
  }
  async run(request:RunRequest,signal:AbortSignal){
    const input=await this.validate(request),date=dailyDate(input).toString();
    const commercialService=new CommercialHistoryService(this.repository),commercial:Awaited<ReturnType<CommercialHistoryService['collect']>>[]=[];
    for(const ref of input.commercialSources)commercial.push(await commercialService.collect(ref,request.runId,signal));
    const workspace=await this.repository.snapshot(),followups=await new CallService(this.repository).followups(),reminders=await new ReminderService(this.repository).list();
    const overrides=await this.repository.transaction(async client=>(await client.query('SELECT source_id,score FROM daily_overrides WHERE workspace_id=$1 AND user_id=$2',[this.repository.principal.workspaceId,this.repository.principal.user.id])).rows);
    const priorities:z.infer<typeof dailyPrioritySchema>[]=[];
    const github=(await new GitHubWorkService(this.repository).items()).filter(item=>item.state==='open'&&item.reasons.length&&!item.ignored&&(!item.snoozedUntil||Date.parse(item.snoozedUntil)<=Date.now())&&Date.parse(item.checkedAt)>=Date.now()-7*86400_000);
    for(const item of github)if(!priorities.some(row=>row.kind==='github'&&row.reason.includes(item.url)))priorities.push({id:item.id,kind:'github',title:item.title,score:item.score,reason:`${item.reasons.join(', ')} / observed CI ${item.ci}. Native credential ${item.actor.login}; checked ${item.checkedAt}. ${item.url}. ${item.coverage}`,view:'daily'});
    for(const call of workspace.engagements){
      if(call.status!=='scheduled'||!call.date||call.date<date||call.date>Temporal.PlainDate.from(date).add({days:2}).toString()||call.prepDocumentId)continue;
      const days=Temporal.PlainDate.from(date).until(Temporal.PlainDate.from(call.date)).days;
      priorities.push({id:call.id,kind:'prep',title:call.title,accountId:call.accountId,score:100-days*20,reason:`Recorded scheduled call on ${call.date} has no linked preparation document.`,view:'engagements'});
    }
    for(const followup of followups.filter(row=>row.status==='pending'))priorities.push({id:followup.id,kind:'followup',title:followup.title,accountId:followup.accountId,score:followup.dueDate&&followup.dueDate<date?100:!followup.body?90:followup.dueDate===date?80:50,reason:followup.dueDate&&followup.dueDate<date?'Recorded due date is overdue.':!followup.body?'The source-backed follow-up has no reviewed answer.':'Pending recorded follow-up; review the source and next action.',view:'followups'});
    for(const reminder of reminders.filter(row=>(!row.snoozedUntil||Date.parse(row.snoozedUntil)<=Date.now())&&!github.some(item=>row.sourceRef===`github-work:${item.url.toLowerCase()}`)))priorities.push({id:reminder.id,kind:'reminder',title:reminder.title,score:reminder.priority==='urgent'?110:reminder.priority==='high'?80:40,reason:`Private ${reminder.priority} reminder${reminder.dueDate?` due ${reminder.dueDate}`:''}.`,view:'reminders'});
    for(const priority of priorities){const override=overrides.find(row=>row.source_id===priority.id);if(override){priority.score=z.number().parse(override.score);priority.reason+=' User priority override applied.';}}
    priorities.sort((a,b)=>b.score-a.score||a.title.localeCompare(b.title));
    const wrap=workspace.engagements.filter(call=>call.date===date&&(!call.status||call.status==='completed')).map(call=>({callId:call.id,title:call.title,accountId:call.accountId,missingNotes:!call.notesDocumentId&&!call.notes.trim()}));
    const changes:z.infer<typeof dailyRunSchema>['changes']=[];
    const sections:z.infer<typeof dailyRunSchema>['sections']=[];
    if(input.kind==='return'){
      const baseline=input.baselineId?await this.repository.transaction(async client=>(await client.query('SELECT body FROM daily_runs WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[this.repository.principal.workspaceId,this.repository.principal.user.id,input.baselineId])).rows[0]):undefined;
      if(input.baselineId&&!baseline)throw new OperationError('OFE_RETURN_BASELINE','The selected private baseline is unavailable.',404);
      const previous=z.array(z.object({id:z.uuid(),name:z.string(),annualRevenue:z.number().optional(),currency:z.string().optional()})).parse(baseline?.body.accountSnapshot??[]);
      for(const account of input.commercialSources.length?[]:workspace.accounts){
        const before=previous.find(row=>row.id===account.id);
        if(before?.annualRevenue===undefined||account.annualRevenue===undefined||!before.currency||before.currency!==account.currency)continue;
        if(before.annualRevenue!==account.annualRevenue)changes.push({accountId:account.id,name:account.name,currency:account.currency!,delta:account.annualRevenue-before.annualRevenue,before:before.annualRevenue,after:account.annualRevenue});
      }
      changes.sort((a,b)=>Math.abs(b.delta)-Math.abs(a.delta));
      for(const current of commercial){
        const candidates=await Promise.all(input.commercialBaselineIds.map(id=>commercialService.observation(id))),before=candidates.find(baseline=>baseline.sourceId===current.observation.sourceId&&baseline.sourceGeneration===current.observation.sourceGeneration);
        if(!before){sections.push({title:`Native baseline required: ${current.observation.sourceLabel}`,items:[],coverage:`A live native observation was saved at ${current.observation.observedAt}, but no earlier matching observed baseline was selected. Past values are unknown, never backdated from current data.`});continue;}
        const compared=compareCommercialObservations(before,current.observation);changes.push(...compared.changes);
        const windowStart=Temporal.PlainDate.from(input.from!).toZonedDateTime({timeZone:input.timezone,plainTime:'00:00'}).toInstant().epochMilliseconds;
        sections.push({title:`Native observed account changes: ${current.observation.sourceLabel}`,items:[...compared.changes.map(change=>`${change.name}: ${change.delta} ${change.currency} observed linked opportunity value (${change.before} to ${change.after})`),...compared.unknown],coverage:`${compared.coverage} ${Date.parse(before.observedAt)>windowStart?'The baseline starts after the requested message/release window; earlier account history remains unknown.':'The live baseline predates the requested message/release window.'} The current endpoint is actual acquisition time, not a retroactive valuation at the selected message-window end.`});
      }
      changes.sort((a,b)=>Math.abs(b.delta)-Math.abs(a.delta)||a.accountId.localeCompare(b.accountId)||a.currency.localeCompare(b.currency));
      if(input.commercialSources.length)sections.unshift({title:'Ranked live native account changes',items:changes.slice(0,20).map((change,index)=>`${index+1}. ${change.name}: ${change.delta} ${change.currency} observed linked opportunity value (${change.before} to ${change.after})`),coverage:`Largest absolute numeric deltas among ${changes.length} comparable account/currency pairs, at most twenty displayed. Currencies are not combined or converted; ranking across currencies is numeric only, not an FX-normalized commercial priority. Missing values and unavailable earlier dates are unknown, never zero.`});
      const releases=(await new ReleaseService(this.repository).list()).releases.filter(release=>release.publishedAt&&release.publishedAt.slice(0,10)>=input.from!&&release.publishedAt.slice(0,10)<=input.through!);
      sections.push({title:'Recorded product releases',items:releases.map(release=>`${release.title} / ${release.stage}`),coverage:'Cached configured feeds only; no live or private release sources were acquired.'},{title:'Pending customer follow-ups',items:followups.filter(row=>row.status==='pending').map(row=>row.title),coverage:'Saved source-backed follow-ups only; no mailbox/chat scan was performed.'});
      if(!input.commercialSources.length)sections.push({title:'Baseline account changes',items:changes.map(change=>`${change.name}: ${change.delta} ${change.currency} (${change.before} to ${change.after})`),coverage:baseline?'Comparable recorded revenue/currency snapshots only. Missing or changed currencies are unknown, never zero.':'No baseline selected; historical account change is unknown.'});
      const start=Temporal.PlainDate.from(input.from!).toZonedDateTime({timeZone:input.timezone,plainTime:'00:00'}).toInstant().toString(),end=Temporal.PlainDate.from(input.through!).add({days:1}).toZonedDateTime({timeZone:input.timezone,plainTime:'00:00'}).toInstant().toString();
      const privateMessages=await this.repository.transaction(async client=>{
        const mail=(await client.query("SELECT m.body,c.label FROM mailbox_messages m JOIN mailbox_connections c ON c.workspace_id=m.workspace_id AND c.user_id=m.user_id AND c.id=m.connection_id WHERE m.workspace_id=$1 AND m.user_id=$2 AND c.is_connected AND c.settings->>'privateTriage'='true' AND c.self_email=m.body->>'selfEmail' AND c.authorization_generation::text=m.body->>'authorizationGeneration' AND m.status<>'ignored' AND (m.body->>'receivedAt')::timestamptz>=$3 AND (m.body->>'receivedAt')::timestamptz<$4 ORDER BY m.body->>'receivedAt' DESC LIMIT 50",[this.repository.principal.workspaceId,this.repository.principal.user.id,start,end])).rows;
        const chat=(await client.query("SELECT m.body,c.label FROM chat_messages m JOIN chat_connections c ON c.workspace_id=m.workspace_id AND c.user_id=m.user_id AND c.id=m.connection_id WHERE m.workspace_id=$1 AND m.user_id=$2 AND c.is_connected AND c.settings->>'privateTriage'='true' AND c.self_identity=m.body->'self' AND c.incarnation::text=m.body->>'sourceGeneration' AND c.version::text=m.body->>'sourceVersion' AND c.authorization_generation::text=m.body->>'authorizationGeneration' AND m.status<>'ignored' AND (m.body->>'occurredAt')::timestamptz>=greatest($3::timestamptz,now()-make_interval(days=>(c.settings->>'retentionDays')::integer)) AND (m.body->>'occurredAt')::timestamptz<$4 ORDER BY m.body->>'occurredAt' DESC LIMIT 50",[this.repository.principal.workspaceId,this.repository.principal.user.id,start,end])).rows;
        return[
          ...mail.map(row=>{const value=z.object({subject:z.string(),text:z.string(),sender:z.email(),receivedAt:z.string(),url:z.url().optional()}).parse(row.body);return{title:value.subject,text:value.text,sender:value.sender,occurredAt:value.receivedAt,label:`Native mailbox / ${row.label}`,url:value.url};}),
          ...chat.map(row=>{const value=z.object({conversationLabel:z.string(),text:z.string(),sender:z.email(),occurredAt:z.string(),url:z.url().optional()}).parse(row.body);return{title:value.conversationLabel,text:value.text,sender:value.sender,occurredAt:value.occurredAt,label:`Native chat / ${row.label}`,url:value.url};}),
        ];
      });
      const triage=privateTriage(privateMessages);
      sections.push({title:'Private native message triage',items:triage.map(message=>`${message.title} / ${message.sender} / ${message.occurredAt}\n${message.excerpt}${message.truncated?' [bounded excerpt]':''}\n${message.observations} observation(s); matching text may be a copy or repeated request. Sources: ${message.sources.map(source=>source.label).join('; ')}`),coverage:'At most 15 unique original authored message groups across up to 50 retained native mailbox and 50 native chat candidates in the exact local-date window. Explicit private-triage grants and current native identity/authorization are required. Matching sender/text observations are grouped, quoted/forwarded-only text is excluded, and excerpts never exceed 1,000 UTF-16 characters. This owner-private snapshot is not customer drafting/general Chat context or complete live source coverage.'});
    }
    const calendar=await new CalendarService(this.repository).week({start:date,timezone:input.timezone});
    const workday=calendar.days.find(day=>day.date===date)?.workday??false;
    const leave=input.leave.some(period=>period.start<=date&&period.end>=date);
    const now=new Date().toISOString(),id=randomUUID();
    const result=dailyRunSchema.parse({id,kind:input.kind,date,timezone:input.timezone,createdAt:now,priorities:input.kind==='morning'?priorities:[],wrap:input.kind==='wrap-up'?wrap:[],changes,sections,commercialObservationIds:commercial.map(result=>result.observation.id),coverage:`Recorded workspace, private cached calendar, explicit native mailbox/chat triage cache and at most seven-day-old native GitHub responsibility observations. GitHub ignores/snoozes and unknown/paged CI remain explicit. ${workday&&!leave?'Configured workday.':'Non-workday/recorded leave; priorities remain an explicit manual review.'} Calendar acceptance is not proof of attendance. ${commercial.length?`${commercial.length} explicitly selected live native account/opportunity source(s) acquired at actual observed times; no warehouse/backdated/intervening history was invented.`:'No live external account/warehouse acquisition was performed.'} No live chat was acquired by this daily run.`});
    await this.repository.transaction(async client=>{
      signal.throwIfAborted();
      const job=await client.query("SELECT 1 FROM jobs WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND status='running' AND cancellation_requested=false AND lease_expires_at>now() FOR UPDATE",[this.repository.principal.workspaceId,this.repository.principal.user.id,request.runId]);
      if(!job.rowCount)throw new OperationError('OFE_CANCELLED','Daily review was cancelled.',409);
      for(const source of commercial)await commercialService.verifyWith(client,source.context,request.runId);
      const current=await client.query('SELECT revision::integer AS revision FROM workspaces WHERE id=$1',[this.repository.principal.workspaceId]);if(current.rows[0]?.revision!==workspace.revision)throw new OperationError('OFE_DAILY_STALE','Recorded work changed during daily review. Run a current snapshot.',409);
      await client.query('INSERT INTO daily_runs(workspace_id,user_id,id,kind,run_date,body) VALUES($1,$2,$3,$4,$5,$6)',[this.repository.principal.workspaceId,this.repository.principal.user.id,id,input.kind,date,{...result,accountSnapshot:workspace.accounts.map(account=>({id:account.id,name:account.name,annualRevenue:account.annualRevenue,currency:account.currency}))}]);
      await client.query("UPDATE jobs SET status='completed',result=$4,progress='Daily review snapshot saved' WHERE workspace_id=$1 AND user_id=$2 AND id=$3",[this.repository.principal.workspaceId,this.repository.principal.user.id,request.runId,{dailyRunId:id}]);
    });
  }
  async override(input:unknown){
    const data=z.object({sourceId:z.uuid(),score:z.number().int().min(0).max(200)}).strict().parse(input);
    await this.repository.transaction(async client=>{
      const source=await client.query("SELECT 1 FROM entries WHERE workspace_id=$1 AND id=$3 AND kind='engagement' UNION ALL SELECT 1 FROM customer_followups WHERE workspace_id=$1 AND id=$3 UNION ALL SELECT 1 FROM internal_reminders WHERE workspace_id=$1 AND user_id=$2 AND id=$3 UNION ALL SELECT 1 FROM native_github_work WHERE workspace_id=$1 AND user_id=$2 AND id=$3 LIMIT 1",[this.repository.principal.workspaceId,this.repository.principal.user.id,data.sourceId]);
      if(!source.rowCount)throw new OperationError('OFE_DAILY_SOURCE','The priority source is no longer available in this workspace.',404);
      await client.query('INSERT INTO daily_overrides(workspace_id,user_id,source_id,score) VALUES($1,$2,$3,$4) ON CONFLICT(workspace_id,user_id,source_id) DO UPDATE SET score=excluded.score',[this.repository.principal.workspaceId,this.repository.principal.user.id,data.sourceId,data.score]);
    });return null;
  }
  async backfill(callId:string,input:unknown){
    requireWrite(this.repository.principal);const data=z.object({expectedCallUpdatedAt:z.iso.datetime(),content:z.string().min(1).max(40_000)}).strict().parse(input);
    const call=await new CallService(this.repository).call(callId);if(call.updatedAt!==data.expectedCallUpdatedAt||call.notesDocumentId)throw new OperationError('OFE_WRAP_STALE','The call changed or already has a note document.',409);
    const vault=new VaultService(this.repository),doc=await vault.save({accountId:call.accountId,title:`Wrap-up notes: ${call.title}`,path:`wrap-up/${call.id}-${randomUUID()}.md`,kind:'call-notes',content:data.content});
    return vault.attach(doc.id,{expectedVersion:doc.version,callId,expectedCallUpdatedAt:call.updatedAt,kind:'notes'});
  }
}
export class DailyRunner{
  private readonly controller=new AbortController();
  constructor(readonly service:DailyService,readonly emit:(event:RunEvent)=>Promise<void>){}
  cancelAll(){this.controller.abort();}
  invalidateRecord(){this.cancelAll();}
  invalidateProvider(){}
  invalidateConnector(){}
  async run(request:RunRequest){await this.emit({runId:request.runId,type:'progress',message:'Scoring recorded priorities and source-aware daily coverage...'});await this.service.run(request,AbortSignal.any([this.controller.signal,AbortSignal.timeout(120_000)]));}
}
