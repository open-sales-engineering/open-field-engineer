import {createHash,randomUUID} from 'node:crypto';
import {z} from 'zod';
import type {PoolClient} from 'pg';
import {connectorConfigSchema,type RunRequest,type RunEvent} from '@ofe/contracts';
import {githubWorkSettingsSchema,githubWorkSourceSchema,githubWorkItemSchema,githubFeedbackCheckSchema} from '@ofe/contracts/domain';
import {WorkspaceRepository} from './repository.js';
import {requireWrite} from './database.js';
import {OperationError,appError,logFailure} from './errors.js';
import {nativeApiRead} from './native-api.js';
import {githubResource} from './github-evidence.js';
import {ReminderService} from './reminders.js';
import {NotificationService} from './experience.js';

const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const nativeId=z.union([z.number().int().positive().max(Number.MAX_SAFE_INTEGER),z.string().regex(/^[1-9][0-9]{0,19}$/)]).transform(String);
const actorSchema=z.object({id:nativeId,login:z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/)});
const issueSchema=z.object({number:z.number().int().positive(),title:z.string().max(500),html_url:z.url(),repository_url:z.url().optional(),state:z.enum(['open','closed']),updated_at:z.iso.datetime(),closed_at:z.iso.datetime().nullable().optional(),user:actorSchema,assignees:z.array(actorSchema).max(100),pull_request:z.object({}).passthrough().optional()}).passthrough();
const pullSchema=issueSchema.extend({requested_reviewers:z.array(actorSchema).max(100),draft:z.boolean(),head:z.object({sha:z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/)}),base:z.object({repo:z.object({full_name:z.string()})})});
const sourceRowSchema=z.object({id:z.uuid(),connector_id:z.uuid(),repository:z.string(),target:z.string(),settings:githubWorkSettingsSchema,config_hash:z.string(),credential_hash:z.string(),version:z.number().int().positive(),actor:actorSchema.nullable(),checked_at:z.coerce.date().nullable()});
type Work=z.infer<typeof githubWorkItemSchema>;
type Check=z.infer<typeof githubFeedbackCheckSchema>;
type Context=Awaited<ReturnType<GitHubWorkService['prepare']>>;
type Read=(path:string,parameters?:Record<string,string>)=>Promise<unknown>;
const reminderRef=(url:string)=>`github-work:${url.toLowerCase()}`;
export class GitHubWorkService{
  constructor(readonly repository:WorkspaceRepository){}
  private scope(){return[this.repository.principal.workspaceId,this.repository.principal.user.id];}
  private source(row:unknown){const value=sourceRowSchema.parse(row);return githubWorkSourceSchema.parse({id:value.id,connectorId:value.connector_id,repository:value.repository,version:value.version,settings:value.settings,actor:value.actor??undefined,checkedAt:value.checked_at?.toISOString()});}
  async sources(){return this.repository.transaction(async client=>(await client.query('SELECT * FROM native_github_sources WHERE workspace_id=$1 AND user_id=$2 ORDER BY repository,id',this.scope())).rows.map(row=>this.source(row)));}
  async items(){return this.repository.transaction(async client=>(await client.query("SELECT w.* FROM native_github_work w JOIN native_github_sources s ON s.workspace_id=w.workspace_id AND s.user_id=w.user_id AND s.id=w.source_id AND w.body->>'sourceVersion'=s.version::text WHERE w.workspace_id=$1 AND w.user_id=$2 ORDER BY (w.body->>'score')::integer DESC,w.id LIMIT 1000",this.scope())).rows.map(row=>githubWorkItemSchema.parse({...row.body,id:row.id,version:row.version,ignored:row.is_ignored,snoozedUntil:row.snoozed_until?new Date(row.snoozed_until).toISOString():undefined})));}
  async checks(){return this.repository.transaction(async client=>(await client.query("SELECT c.* FROM native_feedback_checks c JOIN native_github_sources s ON s.workspace_id=c.workspace_id AND s.user_id=c.user_id AND s.id=c.source_id AND c.body->>'sourceVersion'=s.version::text WHERE c.workspace_id=$1 AND c.user_id=$2 ORDER BY c.body->>'checkedAt' DESC LIMIT 200",this.scope())).rows.map(row=>githubFeedbackCheckSchema.parse({...row.body,id:row.id,status:row.status,version:row.version})));}
  private async connectionWith(client:PoolClient,id:string){
    const row=(await client.query("SELECT body FROM configurations WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND kind='connector' FOR SHARE",[...this.scope(),id])).rows[0];
    if(!row)throw new OperationError('OFE_NOT_FOUND','Native GitHub connection not found.',404);
    const config=connectorConfigSchema.parse(row.body),parts=config.repository?.split('/');
    if(config.kind!=='api'||!config.enabled||config.api?.service!=='github'||!parts||parts.some(part=>!part||part==='.'||part==='..'))throw new OperationError('OFE_GITHUB_CONNECTION','Select an enabled native GitHub API connection with one explicit repository. MCP is not substituted.',409);
    const credential=(await client.query("SELECT ciphertext FROM credentials WHERE workspace_id=$1 AND user_id=$2 AND owner_id=$3 AND slot='api-key' FOR SHARE",[...this.scope(),id])).rows[0];
    return{config,configHash:hash(config),credentialHash:hash(credential?.ciphertext??config.keyMode),target:`${config.url.replace(/\/+$/,'')}|${config.repository?.toLowerCase()}`,root:`/repos/${parts.map(encodeURIComponent).join('/')}`};
  }
  async save(input:unknown){
    requireWrite(this.repository.principal);
    const data=z.object({id:z.uuid().optional(),connectorId:z.uuid(),expectedVersion:z.number().int().nonnegative(),nativeReadsConfirmed:z.literal(true),settings:githubWorkSettingsSchema}).strict().parse(input);
    await this.repository.transaction(async client=>{
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`${this.scope().join(':')}:github-sources`]);
      const connection=await this.connectionWith(client,data.connectorId),previous=(await client.query('SELECT id,version,connector_id,target FROM native_github_sources WHERE workspace_id=$1 AND user_id=$2 AND (id=$3 OR connector_id=$4) FOR UPDATE',[...this.scope(),data.id??null,data.connectorId])).rows;
      if(previous.length>1||previous[0]&&data.id&&previous[0].id!==data.id)throw new OperationError('OFE_GITHUB_SOURCE_DUPLICATE','This connection already has a native source. Edit that source instead.',409);
      if((previous[0]?.version??0)!==data.expectedVersion)throw new OperationError('OFE_GITHUB_STALE','The private native source changed. Reload before saving.',409);
      if(previous[0]&&(previous[0].connector_id!==data.connectorId||previous[0].target!==connection.target))throw new OperationError('OFE_GITHUB_SCOPE','A native source cannot move to another connection, host or repository. Create a separate source so item decisions cannot cross targets.',409);
      const id=previous[0]?.id??data.id??randomUUID();
      await client.query('INSERT INTO native_github_sources(workspace_id,user_id,id,connector_id,repository,config_hash,credential_hash,settings,target) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(workspace_id,user_id,id) DO UPDATE SET config_hash=excluded.config_hash,credential_hash=excluded.credential_hash,settings=excluded.settings,actor=NULL,checked_at=NULL,version=native_github_sources.version+1',[...this.scope(),id,data.connectorId,connection.config.repository,connection.configHash,connection.credentialHash,data.settings,connection.target]);
      await client.query("UPDATE task_schedules SET is_enabled=false,pending_request=NULL,last_error='Native source policy changed. Review and explicitly schedule its new version.' WHERE workspace_id=$1 AND user_id=$2 AND request->'githubWork'->>'sourceId'=$3",[...this.scope(),id]);
    });
    return this.sources();
  }
  async remove(id:string,version:number){
    await this.repository.transaction(async client=>{
      const removed=await client.query('DELETE FROM native_github_sources WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND version=$4',[...this.scope(),id,version]);
      if(!removed.rowCount)throw new OperationError('OFE_GITHUB_STALE','The native source changed or was removed.',409);
      await client.query("DELETE FROM task_schedules WHERE workspace_id=$1 AND user_id=$2 AND request->'githubWork'->>'sourceId'=$3",[...this.scope(),id]);
    });return this.sources();
  }
  private async contextWith(client:PoolClient,input:NonNullable<RunRequest['githubWork']>){
    requireWrite(this.repository.principal);
    const raw=(await client.query('SELECT * FROM native_github_sources WHERE workspace_id=$1 AND user_id=$2 AND id=$3 FOR SHARE',[...this.scope(),input.sourceId])).rows[0];
    if(!raw)throw new OperationError('OFE_NOT_FOUND','Private native GitHub source not found.',404);
    const row=sourceRowSchema.parse(raw),connection=await this.connectionWith(client,row.connector_id);
    if(row.version!==input.expectedVersion||connection.target!==row.target||connection.configHash!==row.config_hash||connection.credentialHash!==row.credential_hash)throw new OperationError('OFE_GITHUB_STALE','The native source, connection or credential changed. Explicitly renew this repository-scoped read policy.',409);
    return{...connection,source:this.source(row),input};
  }
  async prepare(request:RunRequest){
    if(!request.githubWork||request.accountId)throw new OperationError('OFE_GITHUB_SCOPE','Choose an owner-private native GitHub work source, not a customer override.');
    return this.repository.transaction(client=>this.contextWith(client,request.githubWork!));
  }
  private binding(context:Context){return hash({config:context.configHash,credential:context.credentialHash,target:context.target,source:context.source.id,version:context.source.version,settings:context.source.settings,repository:context.source.repository});}
  private async live(context:Context,jobId?:string){
    await this.repository.transaction(async client=>{
      const current=await this.contextWith(client,context.input);
      if(this.binding(current)!==this.binding(context))throw new OperationError('OFE_GITHUB_STALE','The original native source binding changed or was recreated. No stale read was admitted.',409);
      if(jobId&&!(await client.query("SELECT 1 FROM jobs WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND status='running' AND cancellation_requested=false AND lease_expires_at>now() FOR SHARE",[...this.scope(),jobId])).rowCount)throw new OperationError('OFE_CANCELLED','The native GitHub task is no longer active.',409);
    });
  }
  private reader(context:Context,signal:AbortSignal,jobId?:string):Read{
    return async(path,parameters={})=>{signal.throwIfAborted();await this.live(context,jobId);const value=await nativeApiRead(this.repository,context.config,path,parameters,signal,undefined,context.credentialHash);await this.live(context,jobId);signal.throwIfAborted();return value;};
  }
  private issue(context:Context,input:unknown){
    const value=issueSchema.parse(input);githubResource(context.config,value.html_url,value.number,value.pull_request?'pull':'issue',this.repository.config.NODE_ENV==='test');
    if(value.repository_url&&value.repository_url.toLowerCase()!==`${context.config.url.replace(/\/+$/,'')}${context.root}`.toLowerCase())throw new OperationError('OFE_ISSUE_SCOPE','The native repository identity conflicts with the selected issue/PR URL.',502);
    return value;
  }
  private issueNumber(context:Context,value:string){
    const url=URL.parse(value),number=Number(url?.pathname.match(/\/issues\/([1-9][0-9]*)$/)?.[1]);
    if(!url||!Number.isSafeInteger(number))return undefined;
    const expected=`/${context.config.repository}/issues/${number}`.toLowerCase();if(url.pathname.toLowerCase()!==expected)return undefined;
    githubResource(context.config,value,number,'issue',this.repository.config.NODE_ENV==='test');return number;
  }
  private async observe(context:Context,raw:unknown,self:z.infer<typeof actorSchema>,read:Read,checks:{left:number},warnings:string[]){
    let issue=this.issue(context,raw);let reviewers:z.infer<typeof actorSchema>[]=[],draft=false,sha:string|undefined;
    if(issue.pull_request){
      const pull={...pullSchema.parse(await read(`${context.root}/pulls/${issue.number}`)),pull_request:{}};this.issue(context,pull);
      if(pull.number!==issue.number||pull.base.repo.full_name.toLowerCase()!==context.source.repository.toLowerCase())throw new OperationError('OFE_ISSUE_SCOPE','The native pull request did not match its selected number and base repository.',502);
      issue=pull;reviewers=pull.requested_reviewers;draft=pull.draft;sha=pull.head.sha;
    }
    const same=(actor:z.infer<typeof actorSchema>)=>actor.id===self.id&&actor.login.toLowerCase()===self.login.toLowerCase(),roles=context.source.settings.roles,reasons:Work['reasons']=[];
    if(roles.includes('assigned')&&issue.assignees.some(same))reasons.push('assigned');
    if(roles.includes('authored')&&same(issue.user))reasons.push('authored');
    if(roles.includes('review-requested')&&reviewers.some(same)&&!draft)reasons.push('review-requested');
    let ci:Work['ci']='unknown';
    if(sha&&checks.left>0&&reasons.length&&issue.state==='open'){
      checks.left--;
      try{
        const status=z.object({sha:z.string(),state:z.enum(['pending','success','failure','error']),statuses:z.array(z.object({})).max(100)}).parse(await read(`${context.root}/commits/${sha}/status`));
        const runs=z.object({total_count:z.number().int().nonnegative(),check_runs:z.array(z.object({head_sha:z.string(),status:z.string(),conclusion:z.string().nullable()})).max(100)}).parse(await read(`${context.root}/commits/${sha}/check-runs`,{per_page:'50'}));
        if(status.sha!==sha||runs.check_runs.some(run=>run.head_sha!==sha))throw new OperationError('OFE_GITHUB_CI_SCOPE','Native CI evidence belongs to a different commit.',502);
        const failed=['failure','timed_out','cancelled','action_required','startup_failure'],passed=['success','neutral','skipped'];
        ci=status.state==='failure'||status.state==='error'||runs.check_runs.some(run=>run.conclusion&&failed.includes(run.conclusion))?'failure':runs.total_count>runs.check_runs.length?'unknown':status.state==='pending'&&status.statuses.length>0||runs.check_runs.some(run=>run.status!=='completed')?'pending':runs.check_runs.some(run=>!run.conclusion||!passed.includes(run.conclusion))?'unknown':status.statuses.length>0||runs.check_runs.length>0?'success':'unknown';
        if(runs.total_count>runs.check_runs.length)warnings.push(`PR ${issue.number}: check-run paging is incomplete; CI coverage is unknown.`);
      }catch(error){if(error instanceof Error&&['AbortError','TimeoutError'].includes(error.name)||error instanceof OperationError&&['OFE_GITHUB_CI_SCOPE','OFE_CANCELLED','OFE_GITHUB_STALE'].includes(error.code))throw error;logFailure('Native GitHub CI read',error);warnings.push(`PR ${issue.number}: CI read unavailable (${appError(error).code}); no MCP retry occurred.`);}
    }
    const score=issue.state!=='open'||!reasons.length?0:Math.min(200,(reasons.includes('review-requested')?95:reasons.includes('assigned')?85:55)+(ci==='failure'&&reasons.includes('authored')?35:0)+(draft?-25:0));
    return{sourceId:context.source.id,sourceVersion:context.source.version,number:issue.number,title:issue.title,url:issue.html_url,kind:issue.pull_request?'pull' as const:'issue' as const,state:issue.state,reasons,actor:self,updatedAt:issue.updated_at,checkedAt:new Date().toISOString(),score,ci,coverage:`Native credential actor and configured repository; explicit assignee/author/reviewer evidence. CI is observed status/check-run metadata only, not a branch-protection or mergeability certification.${sha&&ci==='unknown'?' No complete current CI observation.':''}`};
  }
  private async collectWork(context:Context,self:z.infer<typeof actorSchema>,read:Read,warnings:string[]){
    const raw=new Map<number,unknown>();
    for(const role of context.source.settings.roles){
      const qualifier=role==='assigned'?'assignee':role==='authored'?'author':'review-requested',query=`repo:${context.source.repository} is:open ${qualifier}:${self.login}`;
      const page=z.object({total_count:z.number().int().nonnegative(),incomplete_results:z.boolean(),items:z.array(issueSchema).max(50)}).parse(await read('/search/issues',{q:query,per_page:String(context.source.settings.perRole),sort:'updated',order:'desc'}));
      if(page.incomplete_results||page.total_count>page.items.length)warnings.push(`${role}: bounded search returned ${page.items.length} of ${page.total_count}; remaining coverage is unknown.`);
      for(const value of page.items){this.issue(context,value);raw.set(value.number,value);}
    }
    if(raw.size>50)warnings.push('Only the first 50 unique native responsibilities were inspected.');
    const result:Awaited<ReturnType<GitHubWorkService['observe']>>[]=[],checks={left:context.source.settings.pullChecks};
    for(const value of [...raw.values()].slice(0,50))result.push(await this.observe(context,value,self,read,checks,warnings));
    const known=(await this.items()).filter(item=>item.sourceId===context.source.id&&item.state==='open'&&item.reasons.length&&!result.some(row=>row.number===item.number)).sort((a,b)=>a.checkedAt.localeCompare(b.checkedAt));
    for(const value of known.slice(0,10))result.push(await this.observe(context,await read(`${context.root}/issues/${value.number}`),self,read,checks,warnings));
    if(known.length>10)warnings.push(`${known.length-10} previously open items were not individually rechecked; their older checked-at dates remain visible.`);
    return result;
  }
  private async collectFeedback(context:Context,read:Read,warnings:string[]){
    if(!context.source.settings.feedbackChecks)return[];
    const raw=await this.repository.transaction(async client=>(await client.query("SELECT id,version,body->>'issueUrl' AS url,body->>'title' AS title FROM customer_feedback WHERE workspace_id=$1 AND body->>'status' IN ('linked','reviewed') AND body->>'issueUrl' IS NOT NULL ORDER BY updated_at DESC LIMIT 200",[this.repository.principal.workspaceId])).rows);
    const selected=raw.flatMap(row=>{const number=this.issueNumber(context,z.string().parse(row.url));return number?[{id:z.uuid().parse(row.id),version:z.number().parse(row.version),title:z.string().parse(row.title),number,url:z.string().parse(row.url)}]:[];});
    if(selected.length>20)warnings.push('Only the first 20 repository-linked feedback items were checked.');
    if(!selected.length)return[];
    const releases=z.array(z.object({name:z.string().nullable(),tag_name:z.string(),html_url:z.url(),body:z.string().nullable(),published_at:z.iso.datetime().nullable(),draft:z.boolean(),prerelease:z.boolean()})).max(20).parse(await read(`${context.root}/releases`,{per_page:'20'}));
    if(releases.length===20)warnings.push('Release matching is limited to the newest 20 native releases.');
    const result:Omit<Check,'id'|'status'|'version'>[]=[];
    for(const feedback of selected.slice(0,20)){
      const issue=this.issue(context,await read(`${context.root}/issues/${feedback.number}`));if(issue.pull_request||issue.number!==feedback.number)throw new OperationError('OFE_ISSUE_SCOPE','Linked feedback must resolve to its exact native issue, not a PR.',502);
      const matches:Check['releases']=[];
      for(const release of releases){
        if(release.draft||!release.published_at||!release.body)continue;
        const url=new URL(release.html_url),issueUrl=new URL(issue.html_url);
        if(url.origin!==issueUrl.origin||!url.pathname.toLowerCase().startsWith(`/${context.source.repository}/releases/`.toLowerCase()))throw new OperationError('OFE_ISSUE_SCOPE','A native release belongs to a different repository.',502);
        const index=release.body.indexOf(issue.html_url);if(index<0)continue;
        matches.push({title:release.name??release.tag_name,url:release.html_url,publishedAt:release.published_at,prerelease:release.prerelease,quote:release.body.slice(Math.max(0,index-120),index+issue.html_url.length+120).slice(0,1000)});
      }
      result.push({sourceId:context.source.id,sourceVersion:context.source.version,feedbackId:feedback.id,feedbackVersion:feedback.version,issueUrl:feedback.url,title:feedback.title,nativeState:issue.state,nativeUpdatedAt:issue.updated_at,closedAt:issue.closed_at??undefined,releases:matches,checkedAt:new Date().toISOString(),coverage:'Native issue state and exact canonical issue-URL references in at most 20 native release bodies. A closed issue or cited release does not prove shipment or solve a customer problem. Shared feedback changes require explicit review.'});
    }
    return result;
  }
  async run(request:RunRequest,signal:AbortSignal){
    const context=await this.prepare(request),read=this.reader(context,signal,request.runId),self=actorSchema.parse(await read('/user'));
    if(context.source.actor&&context.source.actor.id!==self.id)throw new OperationError('OFE_GITHUB_IDENTITY','The native credential actor changed. Renew the repository read policy.',409);
    const warnings:string[]=[],work=await this.collectWork(context,self,read,warnings),checks=await this.collectFeedback(context,read,warnings),last=actorSchema.parse(await read('/user'));
    if(last.id!==self.id||last.login.toLowerCase()!==self.login.toLowerCase())throw new OperationError('OFE_GITHUB_IDENTITY','The native credential actor changed during source acquisition. Nothing was committed.',409);
    await this.repository.transaction(async client=>{
      const current=await this.contextWith(client,context.input);signal.throwIfAborted();
      if(this.binding(current)!==this.binding(context))throw new OperationError('OFE_GITHUB_STALE','The original native source binding changed before commit.',409);
      const job=await client.query("SELECT 1 FROM jobs WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND status='running' AND cancellation_requested=false AND lease_expires_at>now() FOR UPDATE",[...this.scope(),request.runId]);
      if(!job.rowCount)throw new OperationError('OFE_CANCELLED','Native responsibility acquisition was cancelled.',409);
      for(const item of work){
        const saved=(await client.query('INSERT INTO native_github_work(workspace_id,user_id,id,source_id,number,body) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(workspace_id,user_id,source_id,number) DO UPDATE SET body=excluded.body,version=native_github_work.version+1 RETURNING is_ignored,snoozed_until',[...this.scope(),randomUUID(),context.source.id,item.number,item])).rows[0];
        if(!context.source.settings.reminders)continue;
        const actionable=item.state==='open'&&(item.reasons.includes('assigned')||item.reasons.includes('review-requested')||item.reasons.includes('authored')&&item.ci==='failure'),ref=reminderRef(item.url);
        if(actionable&&!saved.is_ignored){await new ReminderService(this.repository).captureSourceWith(client,{sourceRef:ref,title:item.title.slice(0,200),description:`Native ${item.kind}: ${item.url}\n${item.reasons.join(', ')} / observed CI ${item.ci}. Checked ${item.checkedAt}.`,priority:item.score>=110?'urgent':'high',snoozedUntil:saved.snoozed_until?new Date(saved.snoozed_until).toISOString():undefined});}
        else await client.query("UPDATE internal_reminders SET status='dismissed',body=body||'{\"status\":\"dismissed\"}'::jsonb,version=version+1,updated_at=now() WHERE workspace_id=$1 AND user_id=$2 AND source_ref=$3 AND status='open'",[...this.scope(),ref]);
      }
      for(const check of checks){
        const feedback=(await client.query("SELECT 1 FROM customer_feedback WHERE workspace_id=$1 AND id=$2 AND version=$3 AND body->>'issueUrl'=$4 AND body->>'status' IN ('linked','reviewed') FOR SHARE",[this.repository.principal.workspaceId,check.feedbackId,check.feedbackVersion,check.issueUrl])).rowCount;
        if(!feedback)throw new OperationError('OFE_FEEDBACK_STALE','Linked feedback changed during acquisition. No stale check was saved.',409);
        const {checkedAt:_,...evidence}=check;void _;
        await client.query("INSERT INTO native_feedback_checks(workspace_id,user_id,id,source_id,feedback_id,body,evidence_hash) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(workspace_id,user_id,source_id,feedback_id) DO UPDATE SET body=excluded.body,evidence_hash=excluded.evidence_hash,status=CASE WHEN native_feedback_checks.evidence_hash=excluded.evidence_hash THEN native_feedback_checks.status ELSE 'pending' END,version=native_feedback_checks.version+1",[...this.scope(),randomUUID(),context.source.id,check.feedbackId,check,hash(evidence)]);
      }
      await client.query('UPDATE native_github_sources SET actor=$4,checked_at=now() WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[...this.scope(),context.source.id,self]);
      if(warnings.length)await new NotificationService(this.repository).addWith(client,{level:'warning',code:'OFE_GITHUB_WORK_PARTIAL',message:`Native GitHub acquisition has ${warnings.length} coverage warning(s). Inspect its task result; unobserved data is unknown.`,view:'daily',groupKey:context.source.id});
      await client.query("UPDATE jobs SET status='completed',result=$4,progress=$5,updated_at=now() WHERE workspace_id=$1 AND user_id=$2 AND id=$3",[...this.scope(),request.runId,{workItems:work.length,feedbackChecks:checks.length,warnings,partial:warnings.length>0},`Native GitHub: ${work.length} responsibility observations, ${checks.length} feedback checks${warnings.length?'; bounded/partial coverage':''}`]);
    });
  }
  async decide(id:string,input:unknown){
    const data=z.object({expectedVersion:z.number().int().positive(),action:z.enum(['ignore','restore','snooze']),days:z.number().int().min(1).max(30).optional()}).strict().parse(input);
    if(data.action==='snooze'&&!data.days)throw new OperationError('OFE_GITHUB_SNOOZE','Choose a bounded snooze duration.');
    await this.repository.transaction(async client=>{
      const row=(await client.query("UPDATE native_github_work w SET is_ignored=$5,snoozed_until=$6,version=w.version+1 FROM native_github_sources s WHERE w.workspace_id=$1 AND w.user_id=$2 AND w.id=$3 AND w.version=$4 AND s.workspace_id=w.workspace_id AND s.user_id=w.user_id AND s.id=w.source_id AND w.body->>'sourceVersion'=s.version::text RETURNING w.body",[...this.scope(),id,data.expectedVersion,data.action==='ignore',data.action==='snooze'?new Date(Date.now()+data.days!*86400_000):null])).rows[0];
      if(!row)throw new OperationError('OFE_GITHUB_STALE','The responsibility changed. Reload before deciding.',409);
      const ref=reminderRef(z.object({url:z.url()}).parse(row.body).url);
      if(data.action==='ignore')await client.query("UPDATE internal_reminders SET status='dismissed',body=body||'{\"status\":\"dismissed\"}'::jsonb,version=version+1,updated_at=now() WHERE workspace_id=$1 AND user_id=$2 AND source_ref=$3 AND status='open'",[...this.scope(),ref]);
      if(data.action==='snooze')await client.query("UPDATE internal_reminders SET body=body||jsonb_build_object('snoozedUntil',$4::text),version=version+1,updated_at=now() WHERE workspace_id=$1 AND user_id=$2 AND source_ref=$3 AND status='open'",[...this.scope(),ref,new Date(Date.now()+data.days!*86400_000).toISOString()]);
    });return this.items();
  }
  async reviewCheck(id:string,input:unknown){
    const data=z.object({expectedVersion:z.number().int().positive(),action:z.enum(['ignore','resolve']),confirm:z.literal(true)}).strict().parse(input);
    const check=(await this.checks()).find(row=>row.id===id);
    if(!check||check.version!==data.expectedVersion||check.status!=='pending')throw new OperationError('OFE_FEEDBACK_STALE','The native feedback check changed. Reload it.',409);
    const context=await this.prepare({runId:randomUUID(),threadId:randomUUID(),prompt:'Review native issue evidence.',connectorIds:[],githubWork:{sourceId:check.sourceId,expectedVersion:check.sourceVersion}});
    let observed:z.infer<typeof issueSchema>|undefined;
    if(data.action==='resolve'){
      const number=this.issueNumber(context,check.issueUrl);if(!number)throw new OperationError('OFE_ISSUE_SCOPE','The feedback issue is outside this native repository.',409);
      const read=this.reader(context,AbortSignal.timeout(60_000)),actor=actorSchema.parse(await read('/user'));
      if(!context.source.actor||actor.id!==context.source.actor.id)throw new OperationError('OFE_GITHUB_IDENTITY','The native credential actor no longer matches the reviewed source.',409);
      observed=this.issue(context,await read(`${context.root}/issues/${number}`));
      if(observed.state!=='closed'||observed.number!==number||observed.pull_request)throw new OperationError('OFE_FEEDBACK_OPEN','The current native issue is not closed. No resolved state was applied.',409);
    }
    await this.repository.transaction(async client=>{
      await this.contextWith(client,context.input);
      const current=(await client.query("SELECT * FROM native_feedback_checks WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND version=$4 AND status='pending' FOR UPDATE",[...this.scope(),id,data.expectedVersion])).rows[0];
      const feedback=(await client.query('SELECT version,body FROM customer_feedback WHERE workspace_id=$1 AND id=$2 FOR UPDATE',[this.repository.principal.workspaceId,check.feedbackId])).rows[0];
      if(!current||!feedback||feedback.version!==check.feedbackVersion||feedback.body.issueUrl!==check.issueUrl||!['linked','reviewed'].includes(feedback.body.status))throw new OperationError('OFE_FEEDBACK_STALE','The source feedback or check changed. No resolution was applied.',409);
      if(observed){
        await client.query("UPDATE customer_feedback SET body=body||$4::jsonb,version=version+1,updated_at=now() WHERE workspace_id=$1 AND id=$2 AND version=$3",[this.repository.principal.workspaceId,check.feedbackId,check.feedbackVersion,{status:'resolved',resolutionEvidence:{issueUrl:check.issueUrl,closedAt:observed.closed_at??undefined,checkedAt:new Date().toISOString(),releases:check.releases.map(release=>({url:release.url,title:release.title,prerelease:release.prerelease})),basis:'user-reviewed-native-issue-closure'}}]);
        await client.query("INSERT INTO audit_events(workspace_id,user_id,action,target_id,metadata) VALUES($1,$2,'feedback.native-resolution.reviewed',$3,$4)",[...this.scope(),check.feedbackId,{checkId:check.id,issueUrl:check.issueUrl,nativeState:observed.state}]);
      }
      await client.query('UPDATE native_feedback_checks SET status=$4,version=version+1 WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[...this.scope(),id,data.action==='resolve'?'applied':'ignored']);
    },data.action==='resolve');return this.checks();
  }
}
export class GitHubWorkRunner{
  private readonly controller=new AbortController();
  constructor(readonly service:GitHubWorkService,readonly request:RunRequest,readonly emit:(event:RunEvent)=>Promise<void>){}
  cancelAll(){this.controller.abort();}
  invalidateRecord(id:string){if(id===this.request.githubWork?.sourceId)this.cancelAll();}
  invalidateProvider(){}
  invalidateConnector(id:string){if(this.request.connectorIds.includes(id))this.cancelAll();}
  async run(request:RunRequest){await this.emit({runId:request.runId,type:'progress',message:'Acquiring fixed repository-scoped native responsibilities, CI metadata and feedback checks...'});await this.service.run(request,AbortSignal.any([this.controller.signal,AbortSignal.timeout(180_000)]));}
}
