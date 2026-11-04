import {createHash,randomUUID} from 'node:crypto';
import {z} from 'zod';
import type {PoolClient} from 'pg';
import {accountSchema,connectorConfigSchema,engagementSchema,runRequestSchema,type RunRequest,type RunEvent} from '@ofe/contracts';
import {accountPlanSchema,nativeActionSchema,nativeSourceResultSchema,feedbackSchema,crmCandidateSchema} from '@ofe/contracts/domain';
import {WorkspaceRepository} from './repository.js';
import {requireWrite} from './database.js';
import {OperationError,appError} from './errors.js';
import {CredentialResolver} from './credentials.js';
import {openExternalTools} from './connectors.js';
import {resolveInvocation,type ExposedTool} from './context.js';
import {verifyCommercialSnapshot} from './discovery.js';

const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const sfId=z.string().regex(/^(?:[A-Za-z0-9]{15}|[A-Za-z0-9]{18})$/);
const soqlString=(value:string)=>`'${value.replaceAll('\\','\\\\').replaceAll("'","\\'")}'`;
const actionBodySchema=z.object({
  request:runRequestSchema,contextHash:z.string(),configHash:z.string(),title:z.string(),
  operation:z.string(),args:z.record(z.string(),z.unknown()),preview:z.record(z.string(),z.unknown()),effectHash:z.string(),
  proof:z.object({userId:sfId.optional(),organizationId:sfId.optional(),role:z.string().optional(),memberId:sfId.optional(),issueNumber:z.number().int().positive().optional()}),
  source:z.object({account:accountSchema,plan:accountPlanSchema.optional()}),
});
const issueSchema=z.object({number:z.number().int().positive(),title:z.string().max(500),html_url:z.url(),state:z.string(),pull_request:z.unknown().optional(),type:z.object({name:z.string()}).nullable().optional()}).passthrough();
type Context=Awaited<ReturnType<NativeWorkflowService['prepareSource']>>;
type Invoke=(name:string,args:Record<string,unknown>,write?:boolean)=>Promise<unknown>;

export class NativeWorkflowService{
  constructor(readonly repository:WorkspaceRepository){}
  private scope(){return[this.repository.principal.workspaceId,this.repository.principal.user.id];}
  private planRow(row:Record<string,unknown>){return accountPlanSchema.parse({...z.record(z.string(),z.unknown()).parse(row.body),accountId:row.account_id,connectorId:row.connector_id,ownerId:row.user_id,version:row.version,verifiedAt:new Date(String(row.verified_at)).toISOString()});}
  async plan(accountId:string){
    return this.repository.transaction(async client=>{const row=(await client.query('SELECT * FROM account_issue_plans WHERE workspace_id=$1 AND account_id=$2',[this.repository.principal.workspaceId,accountId])).rows[0];return row?this.planRow(row):null;});
  }
  private actionRow(row:Record<string,unknown>){
    const body=actionBodySchema.parse(row.body);
    return nativeActionSchema.parse({id:row.id,accountId:row.account_id,connectorId:row.connector_id,kind:row.kind,status:row.status,version:row.version,title:body.title,preview:body.preview,expiresAt:new Date(String(row.expires_at)).toISOString(),createdAt:new Date(String(row.created_at)).toISOString(),error:row.error??undefined,result:row.result??undefined});
  }
  async actions(accountId?:string){
    return this.repository.transaction(async client=>{
      await client.query("UPDATE native_actions SET status='unknown',version=version+1,error='The write was interrupted after dispatch. Verify the native system; this action cannot be replayed.',updated_at=now() WHERE workspace_id=$1 AND user_id=$2 AND status='dispatched' AND updated_at<now()-interval '5 minutes'",this.scope());
      return(await client.query('SELECT * FROM native_actions WHERE workspace_id=$1 AND user_id=$2 AND ($3::uuid IS NULL OR account_id=$3) ORDER BY created_at DESC LIMIT 100',[...this.scope(),accountId??null])).rows.map(row=>this.actionRow(row));
    });
  }
  private async contextWith(client:PoolClient,request:RunRequest,historicalSource?:z.infer<typeof actionBodySchema>['source']){
    requireWrite(this.repository.principal);
    const native=request.native;if(!native||!request.accountId)throw new OperationError('OFE_NATIVE_SCOPE','Select a saved customer and one dedicated native source.');
    const row=(await client.query("SELECT body FROM configurations WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND kind='connector' FOR SHARE",[...this.scope(),native.connectorId])).rows[0];
    if(!row)throw new OperationError('OFE_NOT_FOUND','Native connection not found.',404);
    const config=connectorConfigSchema.parse(row.body),crm=native.purpose.startsWith('crm-');
    if(config.kind!=='api'||!config.enabled||config.api?.service!==(crm?'salesforce':'github'))throw new OperationError('OFE_NATIVE_CONNECTION',`This workflow requires an enabled native ${crm?'Salesforce':'GitHub'} API connection. Generic tools are not substituted.`,409);
    if(crm&&new URL(config.url).pathname.replaceAll('/',''))throw new OperationError('OFE_CRM_INSTANCE','Salesforce native workflows require the instance origin, with its REST version configured separately.');
    const accountRow=(await client.query('SELECT body FROM accounts WHERE workspace_id=$1 AND id=$2 FOR SHARE',[this.repository.principal.workspaceId,request.accountId])).rows[0];
    if(!accountRow)throw new OperationError('OFE_NOT_FOUND','Customer not found.',404);
    const account=historicalSource?.account??accountSchema.parse(accountRow.body);
    if(account.id!==request.accountId)throw new OperationError('OFE_NATIVE_SCOPE','Historical action scope does not match the authorized customer.',409);
    if(crm&&native.purpose!=='crm-lookup'&&(account.crm?.connectorId!==config.id||!sfId.safeParse(account.crm.accountId).success))throw new OperationError('OFE_CRM_PIN','First verify and apply this customer’s native Salesforce identity on this connection.',409);
    const planRow=(await client.query('SELECT * FROM account_issue_plans WHERE workspace_id=$1 AND account_id=$2 FOR SHARE',[this.repository.principal.workspaceId,account.id])).rows[0];
    const plan=historicalSource?historicalSource.plan:planRow?this.planRow(planRow):undefined;
    if(!historicalSource&&native.expectedPlanVersion!==undefined&&native.expectedPlanVersion!==(plan?.version??0))throw new OperationError('OFE_PLAN_STALE','The customer account-plan association changed. Reload before continuing.',409);
    let call:z.infer<typeof engagementSchema>|undefined;
    let document:{id:string;version:number;content:string;contentHash:string}|undefined;
    if(native.purpose==='plan-note'&&!historicalSource){
      const callRow=(await client.query("SELECT body FROM entries WHERE workspace_id=$1 AND id=$2 AND kind='engagement' FOR SHARE",[this.repository.principal.workspaceId,native.callId??null])).rows[0];
      if(!callRow)throw new OperationError('OFE_NOT_FOUND','Saved call not found.',404);
      call=engagementSchema.parse(callRow.body);
      if(call.accountId!==account.id||!call.notesDocumentId)throw new OperationError('OFE_PLAN_NOTE_SCOPE','The selected call must belong to this customer and have a separate linked call-note document.',409);
      const note=(await client.query("SELECT id,version,content,content_hash FROM workspace_documents WHERE workspace_id=$1 AND id=$2 AND account_id=$3 AND kind='call-notes' AND projection='ready' AND NOT is_archived FOR SHARE",[this.repository.principal.workspaceId,call.notesDocumentId,account.id])).rows[0];
      if(!note)throw new OperationError('OFE_PLAN_NOTE_SCOPE','Publish only current, projected, customer-bound call notes, not preparation or general/private evidence.',409);
      document={id:z.uuid().parse(note.id),version:z.number().parse(note.version),content:z.string().parse(note.content),contentHash:z.string().parse(note.content_hash)};
      if(!plan||plan.connectorId!==config.id||plan.ownerId!==this.repository.principal.user.id)throw new OperationError('OFE_PLAN_OWNER','Verify the saved account-plan issue with your own connection before publishing notes.',409);
    }
    let feedback:z.infer<typeof feedbackSchema>|undefined;
    if(native.purpose.startsWith('feedback-')&&!historicalSource){
      const row=(await client.query('SELECT * FROM customer_feedback WHERE workspace_id=$1 AND id=$2 AND account_id=$3 FOR SHARE',[this.repository.principal.workspaceId,native.feedbackId??null,account.id])).rows[0];
      if(!row)throw new OperationError('OFE_NOT_FOUND','Customer feedback not found.',404);
      feedback=feedbackSchema.parse({...row.body,id:row.id,accountId:row.account_id,callId:row.call_id,transcriptId:row.transcript_id??undefined,documentId:row.document_id??undefined,sourceQuote:row.source_quote,version:row.version,createdAt:new Date(row.created_at).toISOString()});
      if(feedback.version!==native.expectedFeedbackVersion)throw new OperationError('OFE_FEEDBACK_STALE','The feedback changed before native issue lookup. Reload it first.',409);
      if(native.purpose==='feedback-issue'&&(feedback.status!=='reviewed'||feedback.issueUrl))throw new OperationError('OFE_FEEDBACK_REVIEW','Review this feedback and inspect existing issue matches before creating another issue.',409);
    }
    const credential=(await client.query("SELECT ciphertext FROM credentials WHERE workspace_id=$1 AND user_id=$2 AND owner_id=$3 AND slot='api-key' FOR SHARE",[...this.scope(),config.id])).rows[0];
    return{request,native,config,account,plan,call,document,feedback,credentialFingerprint:hash(credential?.ciphertext??config.keyMode),historicalSource};
  }
  async prepareSource(request:RunRequest){return this.repository.transaction(client=>this.contextWith(client,request));}
  private contextHash(context:Context){return hash({account:context.account,plan:context.plan,call:context.call,document:context.document,feedback:context.feedback,credential:context.credentialFingerprint});}
  async live(context:Context,jobId:string){
    await this.repository.transaction(async client=>{
      const active=await client.query("SELECT 1 FROM jobs WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND status='running' AND cancellation_requested=false AND lease_expires_at>now() FOR SHARE",[...this.scope(),jobId]);
      if(!active.rowCount)throw new OperationError('OFE_CANCELLED','The native source/action task is no longer active.',409);
      const current=await this.contextWith(client,context.request,context.historicalSource);
      if(this.contextHash(current)!==this.contextHash(context)||hash(current.config)!==hash(context.config))throw new OperationError('OFE_NATIVE_STALE','The native target, customer or selected source changed. No stale result was applied.',409);
    });
  }
  private async finishSource(context:Context,result:z.infer<typeof nativeSourceResultSchema>,commit?:(client:PoolClient)=>Promise<void>){
    await this.repository.transaction(async client=>{
      const current=await this.contextWith(client,context.request);
      if(this.contextHash(current)!==this.contextHash(context)||hash(current.config)!==hash(context.config))throw new OperationError('OFE_NATIVE_STALE','The native source changed before its result could be saved.',409);
      const job=await client.query("SELECT 1 FROM jobs WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND status='running' AND cancellation_requested=false AND lease_expires_at>now() FOR UPDATE",[...this.scope(),context.request.runId]);
      if(!job.rowCount)throw new OperationError('OFE_CANCELLED','Native source task cancelled.',409);
      await commit?.(client);
      await client.query("UPDATE jobs SET status='completed',result=$4,progress='Native source result saved for review',updated_at=now() WHERE workspace_id=$1 AND user_id=$2 AND id=$3",[...this.scope(),context.request.runId,{native:nativeSourceResultSchema.parse(result),sourceContextHash:this.contextHash(context),sourceConfigHash:hash(context.config)}]);
    },true);
  }
  private issue(context:Context,input:unknown,expectedNumber?:number){
    const issue=issueSchema.parse(input);
    if(issue.pull_request!==undefined)throw new OperationError('OFE_ISSUE_KIND','The native result is a pull request, not the selected customer issue.',409);
    const url=new URL(issue.html_url),base=new URL(context.config.url),host=base.hostname==='api.github.com'||this.repository.config.NODE_ENV==='test'&&['127.0.0.1','localhost'].includes(base.hostname)?'github.com':base.hostname;
    if(url.protocol!=='https:'||url.username||url.password||url.hostname!==host||url.pathname.toLowerCase()!==`/${context.config.repository}/issues/${issue.number}`.toLowerCase()||url.search||url.hash||expectedNumber!==undefined&&issue.number!==expectedNumber)throw new OperationError('OFE_ISSUE_SCOPE','The native issue result did not prove the configured repository and exact issue identity.',502);
    return issue;
  }
  private issueNumber(context:Context,value:string){
    const url=new URL(value),part=url.pathname.match(/\/issues\/([1-9][0-9]*)$/);
    if(!part)throw new OperationError('OFE_ISSUE_URL','Use one canonical HTTPS issue URL in the configured repository.');
    const number=Number(part[1]);this.issue(context,{number,title:'Reviewed URL',html_url:value,state:'open'},number);return number;
  }
  private rows(input:unknown){
    const body=z.object({done:z.literal(true),records:z.array(z.record(z.string(),z.unknown())).max(200)}).safeParse(input);
    if(!body.success)throw new OperationError('OFE_CRM_PAGE','The native CRM result is malformed, incomplete or exceeds 200 records. Narrow the account query; pages are never silently dropped.',502);
    return body.data.records;
  }
  private async self(invoke:Invoke){
    const result=z.object({user_id:sfId,organization_id:sfId,email:z.email()}).safeParse(await invoke('current_user',{}));
    if(!result.success)throw new OperationError('OFE_CRM_SELF','Native credentials did not return a verified current user and organization. No identity was guessed.',502);
    return result.data;
  }
  private async team(context:Context,userId:string,invoke:Invoke){
    const accountId=sfId.parse(context.account.crm?.accountId),id=sfId.parse(userId);
    const rows=this.rows(await invoke('query',{q:`SELECT Id, AccountId, UserId, TeamMemberRole FROM AccountTeamMember WHERE AccountId = '${accountId}' AND UserId = '${id}' LIMIT 201`}));
    return rows.map(row=>{
      const member=z.object({Id:sfId,AccountId:sfId,UserId:sfId,TeamMemberRole:z.string().max(200)}).parse(row);
      if(member.AccountId!==accountId||member.UserId!==id)throw new OperationError('OFE_CRM_TEAM_SCOPE','A native team member did not prove both the saved account and current credential owner.',502);
      return member;
    });
  }
  private async preview(context:Context,kind:z.infer<typeof nativeActionSchema>['kind'],operation:string,args:Record<string,unknown>,proof:z.infer<typeof actionBodySchema>['proof'],tool:ExposedTool,title:string,result:Omit<z.infer<typeof nativeSourceResultSchema>,'purpose'|'coverage'>={}){
    if(tool.readOnlyHint||!context.config.allowedTools.includes(operation)||!tool.preview)throw new OperationError('OFE_NATIVE_WRITE_PERMISSION','Explicitly review and allow this native writing operation before preparing a confirmation.',403);
    const id=randomUUID(),effectHash=hash({kind,args});
    if(kind==='account-plan-note'||kind==='feedback-issue')args={...args,body:`${z.string().parse(args.body)}\n\n<!-- open-field-engineer-action:${id} -->`};
    const preview=z.record(z.string(),z.unknown()).parse(tool.preview(args));
    await this.finishSource(context,{...result,purpose:context.native.purpose,actionId:id,coverage:'A private, source-bound preview only. Nothing was written externally. Confirm the exact preview within ten minutes.'},async client=>{
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`${this.scope().join(':')}:native:${context.account.id}:${kind}`]);
      const previous=await client.query("SELECT status FROM native_actions WHERE workspace_id=$1 AND user_id=$2 AND account_id=$3 AND kind=$4 AND (status IN ('unknown','dispatched') OR status='completed' AND body->>'effectHash'=$5) LIMIT 1",[...this.scope(),context.account.id,kind,effectHash]);
      if(previous.rowCount)throw new OperationError('OFE_NATIVE_DUPLICATE','This native effect is already confirmed, or a previous dispatch is unresolved. Reconcile native evidence before preparing another write.',409);
      await client.query("INSERT INTO native_actions(workspace_id,user_id,id,account_id,connector_id,kind,body,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,now()+interval '10 minutes')",[...this.scope(),id,context.account.id,context.config.id,kind,{request:context.request,contextHash:this.contextHash(context),configHash:hash(context.config),title,operation,args,proof,preview,effectHash,source:{account:context.account,plan:context.plan}}]);
    });
  }
  async source(context:Context,invoke:Invoke,tool:(name:string)=>ExposedTool){
    const {native,account}=context;
    if(native.purpose==='crm-lookup'){
      const identity=account.crm?.connectorId===context.config.id?sfId.parse(account.crm.accountId):undefined;
      const rows=this.rows(await invoke('query',{q:`SELECT Id, Name, Website FROM Account WHERE ${identity?`Id = '${identity}'`:`Name = ${soqlString(account.name)}`} LIMIT 21`}));
      if(!rows.length||rows.length>20)throw new OperationError('OFE_CRM_RESULTS','Native lookup returned no account or over 20 exact-name candidates. Refine the saved identity instead of guessing.',409);
      const candidates=rows.map(row=>crmCandidateSchema.parse({accountId:sfId.parse(row.Id),name:row.Name,website:row.Website??undefined}));
      if(new Set(candidates.map(row=>row.accountId)).size!==candidates.length)throw new OperationError('OFE_CRM_DUPLICATE','Native account identities were duplicated.',502);
      const id=randomUUID();return this.finishSource(context,{purpose:native.purpose,proposalId:id,coverage:'Exact native Account identity/name lookup. Company AnnualRevenue is not relabeled as recurring revenue. Applying an observed candidate remains separate.'},async client=>{
        await client.query('INSERT INTO integration_proposals(workspace_id,user_id,id,account_id,connector_id,base_account_hash,body) VALUES($1,$2,$3,$4,$5,$6,$7)',[...this.scope(),id,account.id,context.config.id,hash(account),{candidates}]);
      });
    }
    if(native.purpose==='crm-commercial'){
      const id=sfId.parse(account.crm?.accountId);
      const rows=this.rows(await invoke('query',{q:`SELECT Id, AccountId, Amount, CurrencyIsoCode, IsClosed, IsWon FROM Opportunity WHERE AccountId = '${id}' LIMIT 201`}));
      const snapshot=verifyCommercialSnapshot({accountId:id,opportunities:rows.map(row=>({id:sfId.parse(row.Id),accountId:sfId.parse(row.AccountId),amount:row.Amount,currency:row.CurrencyIsoCode,stage:z.boolean().parse(row.IsWon)?'won':z.boolean().parse(row.IsClosed)?'lost':'open'}))},id);
      return this.finishSource(context,{purpose:native.purpose,coverage:'Verified native account-parent opportunity amounts in observed currencies, not inferred ARR. Missing currency/amount or incomplete pages fail. Optional tiers, seats and metered terms use separately reviewed structured snapshot sources.'},async client=>{await client.query('UPDATE accounts SET body=$3,updated_at=now() WHERE workspace_id=$1 AND id=$2',[this.repository.principal.workspaceId,account.id,{...account,commercial:snapshot,updatedAt:new Date().toISOString()}]);});
    }
    if(native.purpose==='crm-team'){
      const self=await this.self(invoke),members=await this.team(context,self.user_id,invoke);
      const description=z.object({fields:z.array(z.object({name:z.string(),picklistValues:z.array(z.object({value:z.string(),active:z.boolean()})).optional()})).max(500)}).parse(await invoke('describe_account_team',{}));
      const roles=description.fields.find(field=>field.name==='TeamMemberRole')?.picklistValues?.filter(value=>value.active).map(value=>value.value)??[];
      if(!roles.length)throw new OperationError('OFE_CRM_ROLES','The native instance returned no active account-team roles. No default role recipe was substituted.',409);
      const result={self:{id:self.user_id,email:self.email},roles,members:members.map(member=>({id:member.Id,role:member.TeamMemberRole}))};
      if(native.teamAction==='inspect')return this.finishSource(context,{...result,purpose:native.purpose,coverage:'Native credential owner, exact saved account and observed active role choices. No assignment has been made.'});
      if(native.teamAction==='assign'){
        if(members.length)throw new OperationError('OFE_CRM_TEAM_EXISTS','The native credential owner already belongs to this account team. Review the current role instead of creating duplicates.',409);
        if(!native.role||!roles.includes(native.role))throw new OperationError('OFE_CRM_ROLE','Choose one active native role; no role is guessed or promoted.',409);
        return this.preview(context,'crm-team-assign','assign_account_team',{AccountId:account.crm!.accountId,UserId:self.user_id,TeamMemberRole:native.role,AccountAccessLevel:'Read',OpportunityAccessLevel:'Read',CaseAccessLevel:'Read'},{userId:self.user_id,organizationId:self.organization_id,role:native.role},tool('assign_account_team'),`Assign only ${self.email} to ${account.name} as ${native.role}`,result);
      }
      if(members.length!==1)throw new OperationError('OFE_CRM_TEAM_AMBIGUOUS','Unassignment requires exactly one observed self membership on the saved account. Other users or ambiguous rows cannot be removed.',409);
      return this.preview(context,'crm-team-unassign','remove_account_team',{id:members[0]!.Id},{userId:self.user_id,organizationId:self.organization_id,role:members[0]!.TeamMemberRole,memberId:members[0]!.Id},tool('remove_account_team'),`Remove only ${self.email} from ${account.name}`,result);
    }
    if(native.purpose==='plan-verify'||native.purpose==='plan-note'){
      const number=this.issueNumber(context,native.purpose==='plan-verify'?native.issueUrl??'':context.plan!.url);
      const issue=this.issue(context,await invoke('get_issue',{issue_number:number}),number);
      if(native.purpose==='plan-verify')return this.finishSource(context,{purpose:native.purpose,coverage:'The canonical repository/issue identity and title were read natively and associated explicitly with this customer.'},async client=>{
        await client.query('INSERT INTO account_issue_plans(workspace_id,account_id,user_id,connector_id,body) VALUES($1,$2,$3,$4,$5) ON CONFLICT(workspace_id,account_id) DO UPDATE SET user_id=excluded.user_id,connector_id=excluded.connector_id,body=excluded.body,version=account_issue_plans.version+1,verified_at=now()',[this.repository.principal.workspaceId,account.id,this.repository.principal.user.id,context.config.id,{url:issue.html_url,number:issue.number,title:issue.title}]);
        await client.query("INSERT INTO audit_events(workspace_id,user_id,action,target_id,metadata) VALUES($1,$2,'account.plan.verified',$3,$4)",[...this.scope(),account.id,{url:issue.html_url,number:issue.number}]);
      });
      const body=native.body??`## Call notes: ${context.call!.title}\n\nDate: ${context.call!.date}\n\n${context.document!.content}`;
      if(body.length>12_000)throw new OperationError('OFE_PLAN_NOTE_SIZE','The call note exceeds 12,000 characters. Explicitly redact/narrow the publication body before previewing it.');
      return this.preview(context,'account-plan-note','add_issue_comment',{issue_number:issue.number,body},{issueNumber:issue.number},tool('add_issue_comment'),`Publish reviewed call notes to ${issue.title}`);
    }
    const feedback=context.feedback!;
    const found=z.object({incomplete_results:z.literal(false),items:z.array(z.unknown()).max(50)}).parse(await invoke('search_issues',{query:feedback.title.slice(0,160),per_page:50,page:1}));
    const issues=found.items.map(value=>this.issue(context,value)).filter(issue=>!native.issueType||issue.type?.name===native.issueType);
    const issueTypes=context.config.allowedTools.includes('list_issue_types')?z.array(z.object({name:z.string().min(1).max(100)})).max(100).parse(await invoke('list_issue_types',{})).map(type=>type.name):[];
    if(native.issueType&&!issueTypes.includes(native.issueType))throw new OperationError('OFE_ISSUE_TYPE','The selected native issue type is no longer available.',409);
    const result={issues:issues.map(issue=>({number:issue.number,title:issue.title,url:issue.html_url,type:issue.type?.name})),issueTypes};
    if(native.purpose==='feedback-search')return this.finishSource(context,{...result,purpose:native.purpose,coverage:`One native repository-scoped search page for ${feedback.type}, filtered by the selected observed native type if provided. Results remain suggestions; this is not exhaustive duplicate certification.`});
    if(issues.some(issue=>issue.title.toLowerCase()===feedback.title.toLowerCase()))throw new OperationError('OFE_ISSUE_DUPLICATE','An exact-title native issue already exists. Review/link the observed issue instead of creating a duplicate.',409);
    const body=native.body??`Feedback type: ${feedback.type}\n\n${feedback.detail}\n\n### Observed source quote\n\n> ${feedback.sourceQuote}\n\nReview and redact customer-sensitive details before publication.`;
    if(body.length>12_000)throw new OperationError('OFE_ISSUE_BODY_SIZE','Explicitly narrow the feedback publication body to 12,000 characters.');
    return this.preview(context,'feedback-issue','create_issue',{title:feedback.title,body,...native.issueType?{type:native.issueType}:{}},{},tool('create_issue'),`Create reviewed ${feedback.type} issue in ${context.config.repository}`,result);
  }
  async prepareAction(request:RunRequest){
    requireWrite(this.repository.principal);const decision=request.nativeAction;if(!decision)throw new OperationError('OFE_NATIVE_CONFIRM','Confirm one exact native preview before dispatching.');
    return this.repository.transaction(async client=>{
      const row=(await client.query('SELECT * FROM native_actions WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[...this.scope(),decision.id])).rows[0];
      if(!row||row.status!==(decision.reconcile?'unknown':'ready')||row.version!==decision.expectedVersion||!decision.reconcile&&new Date(row.expires_at).getTime()<=Date.now())throw new OperationError('OFE_NATIVE_ACTION_STALE','The action is consumed, changed, expired or unavailable. Never replay a dispatched or uncertain write.',409);
      const body=actionBodySchema.parse(row.body),context=await this.contextWith(client,body.request,decision.reconcile?body.source:undefined);
      if(!decision.reconcile&&body.contextHash!==this.contextHash(context)||body.configHash!==hash(context.config))throw new OperationError('OFE_NATIVE_STALE','The native target or selected sources changed after preview.',409);
      if(request.accountId&&request.accountId!==context.account.id)throw new OperationError('OFE_NATIVE_SCOPE','This action belongs to a different customer.',409);
      return{context,body,action:this.actionRow(row),reconcile:decision.reconcile};
    });
  }
  async consume(request:RunRequest,prepared:Awaited<ReturnType<NativeWorkflowService['prepareAction']>>){
    await this.live(prepared.context,request.runId);
    await this.repository.transaction(async client=>{
      const active=await client.query("SELECT 1 FROM jobs WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND status='running' AND cancellation_requested=false AND lease_expires_at>now() FOR UPDATE",[...this.scope(),request.runId]);
      if(!active.rowCount)throw new OperationError('OFE_CANCELLED','The native action was cancelled before its dispatch boundary.',409);
      const current=await this.contextWith(client,prepared.body.request);
      if(this.contextHash(current)!==prepared.body.contextHash||hash(current.config)!==prepared.body.configHash)throw new OperationError('OFE_NATIVE_STALE','The native source changed immediately before dispatch.',409);
      const result=await client.query("UPDATE native_actions SET status='dispatched',dispatch_job_id=$5,version=version+1,updated_at=now() WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND version=$4 AND status='ready' AND expires_at>now() RETURNING id",[...this.scope(),prepared.action.id,prepared.action.version,request.runId]);
      if(!result.rowCount)throw new OperationError('OFE_NATIVE_ACTION_STALE','The exact preview was already consumed or expired.',409);
      await client.query("INSERT INTO audit_events(workspace_id,user_id,action,target_id,metadata) VALUES($1,$2,'native.action.dispatched',$3,$4)",[...this.scope(),prepared.action.id,{kind:prepared.action.kind,accountId:prepared.context.account.id}]);
    });
  }
  async verifyAction(prepared:Awaited<ReturnType<NativeWorkflowService['prepareAction']>>,output:unknown,invoke:Invoke){
    const {context,body,action}=prepared;
    if(action.kind.startsWith('crm-team-')){
      const members=await this.team(context,body.proof.userId!,invoke);
      if(action.kind==='crm-team-assign'){
        const created=z.object({id:sfId,success:z.literal(true)}).parse(output);
        if(!members.some(member=>member.Id===created.id&&member.TeamMemberRole===body.proof.role))throw new OperationError('OFE_CRM_TEAM_UNCONFIRMED','The native source did not confirm the requested self membership/role after dispatch.',409);
        return{membershipId:created.id,role:body.proof.role,userId:body.proof.userId,verifiedAt:new Date().toISOString()};
      }
      if(members.length)throw new OperationError('OFE_CRM_TEAM_UNCONFIRMED','A self membership still exists after removal. Inspect the native team before another action.',409);
      return{membershipId:body.proof.memberId,userId:body.proof.userId,removed:true,verifiedAt:new Date().toISOString()};
    }
    if(action.kind==='feedback-issue'){const issue=this.issue(context,output);if(context.native.issueType&&issue.type?.name!==context.native.issueType)throw new OperationError('OFE_ISSUE_TYPE','The native result did not confirm the requested issue type.',409);return{number:issue.number,url:issue.html_url};}
    const comment=z.object({id:z.number().int().positive(),html_url:z.url()}).parse(output),url=new URL(comment.html_url),expected=new URL(context.plan!.url);
    if(url.origin!==expected.origin||url.pathname!==expected.pathname||url.hash!==`#issuecomment-${comment.id}`)throw new OperationError('OFE_ISSUE_COMMENT_SCOPE','The write returned no verified comment on the saved account-plan issue.',409);
    return{id:comment.id,url:comment.html_url};
  }
  async verifyTeamBefore(prepared:Awaited<ReturnType<NativeWorkflowService['prepareAction']>>,invoke:Invoke){
    if(!prepared.action.kind.startsWith('crm-team-'))return;
    const self=await this.self(invoke);
    if(self.user_id!==prepared.body.proof.userId||self.organization_id!==prepared.body.proof.organizationId)throw new OperationError('OFE_CRM_SELF_CHANGED','The native credential owner/organization changed after preview.',409);
    const members=await this.team(prepared.context,self.user_id,invoke);
    if(prepared.action.kind==='crm-team-assign'&&members.length||prepared.action.kind==='crm-team-unassign'&&(members.length!==1||members[0]?.Id!==prepared.body.proof.memberId||members[0]?.TeamMemberRole!==prepared.body.proof.role))throw new OperationError('OFE_CRM_TEAM_CHANGED','The native self membership changed after preview.',409);
  }
  async reconcile(request:RunRequest,prepared:Awaited<ReturnType<NativeWorkflowService['prepareAction']>>,invoke:Invoke){
    let result:Record<string,unknown>,completed=true;
    if(prepared.action.kind.startsWith('crm-team-')){
      const self=await this.self(invoke);
      if(self.user_id!==prepared.body.proof.userId||self.organization_id!==prepared.body.proof.organizationId)throw new OperationError('OFE_CRM_SELF_CHANGED','Reconciliation requires the same native credential owner/organization.',409);
      const members=await this.team(prepared.context,self.user_id,invoke);
      completed=prepared.action.kind==='crm-team-assign'?members.some(member=>member.TeamMemberRole===prepared.body.proof.role):members.length===0;
      result={observed:completed?'requested-state':'requested-state-absent',userId:self.user_id,role:prepared.body.proof.role,verifiedAt:new Date().toISOString()};
    }else{
      const marker=`open-field-engineer-action:${prepared.action.id}`;
      if(prepared.action.kind==='account-plan-note'){
        const comments=z.array(z.object({id:z.number().int().positive(),html_url:z.url(),body:z.string()})).max(100).parse(await invoke('list_issue_comments',{issue_number:prepared.body.proof.issueNumber,per_page:100,page:1}));
        const matches=comments.filter(comment=>comment.body.includes(marker)&&comment.body===prepared.body.args.body);
        if(matches.length!==1)throw new OperationError('OFE_NATIVE_UNCERTAIN','No unique native comment with this exact reconciliation marker/body was observed. More pages or external inspection may be required; no write was repeated.',409);
        result=await this.verifyAction(prepared,matches[0],invoke);
      }else{
        const found=z.object({incomplete_results:z.literal(false),items:z.array(z.unknown()).max(50)}).parse(await invoke('search_issues',{query:marker,per_page:50,page:1}));
        const matches=found.items.map(value=>this.issue(prepared.context,value)).filter(issue=>issue.body===prepared.body.args.body);
        if(matches.length!==1)throw new OperationError('OFE_NATIVE_UNCERTAIN','Native search did not return one exact marked issue. Indexing may lag; absence is not proof of failure and no write was repeated.',409);
        result=await this.verifyAction(prepared,matches[0],invoke);
      }
    }
    await this.repository.transaction(async client=>{
      const current=await this.contextWith(client,prepared.body.request,prepared.body.source);
      if(this.contextHash(current)!==this.contextHash(prepared.context)||hash(current.config)!==prepared.body.configHash)throw new OperationError('OFE_NATIVE_STALE','The native target/credential changed during reconciliation.',409);
      const job=await client.query("SELECT 1 FROM jobs WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND status='running' AND cancellation_requested=false AND lease_expires_at>now() FOR UPDATE",[...this.scope(),request.runId]);if(!job.rowCount)throw new OperationError('OFE_CANCELLED','Reconciliation was cancelled.',409);
      if(completed&&prepared.action.kind==='feedback-issue'){
        const linked=await client.query("UPDATE customer_feedback SET body=body||$4::jsonb,version=version+1,updated_at=now() WHERE workspace_id=$1 AND id=$2 AND version=$3 AND account_id=$5",[this.repository.principal.workspaceId,prepared.body.request.native!.feedbackId,prepared.body.request.native!.expectedFeedbackVersion,JSON.stringify({status:'linked',issueUrl:result.url}),prepared.context.account.id]);
        result={...result,feedbackAssociation:linked.rowCount?'linked':'not-applied-source-changed'};
      }
      const action=await client.query("UPDATE native_actions SET status=$5,result=$6,error=NULL,version=version+1,updated_at=now() WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND version=$4 AND status='unknown' RETURNING id",[...this.scope(),prepared.action.id,prepared.action.version,completed?'completed':'failed',result]);
      if(!action.rowCount)throw new OperationError('OFE_NATIVE_ACTION_STALE','The uncertain action changed during reconciliation.',409);
      await client.query("INSERT INTO audit_events(workspace_id,user_id,action,target_id,metadata) VALUES($1,$2,'native.action.reconciled',$3,$4)",[...this.scope(),prepared.action.id,{...result,completed}]);
      await client.query("UPDATE jobs SET status='completed',result=$4,progress='Native evidence reconciled without repeating a write',updated_at=now() WHERE workspace_id=$1 AND user_id=$2 AND id=$3",[...this.scope(),request.runId,{actionId:prepared.action.id,...result}]);
    },true);
  }
  async finishAction(request:RunRequest,prepared:Awaited<ReturnType<NativeWorkflowService['prepareAction']>>,result:Record<string,unknown>){
    await this.repository.transaction(async client=>{
      const current=await this.contextWith(client,prepared.body.request);
      if(this.contextHash(current)!==prepared.body.contextHash||hash(current.config)!==prepared.body.configHash)throw new OperationError('OFE_NATIVE_STALE','The native effect returned after its source changed. Verify its outcome before another action.',409);
      const job=await client.query("SELECT 1 FROM jobs WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND status='running' AND cancellation_requested=false AND lease_expires_at>now() FOR UPDATE",[...this.scope(),request.runId]);
      if(!job.rowCount)throw new OperationError('OFE_NATIVE_UNCERTAIN','The native effect returned after cancellation. Verify its outcome before another action.',409);
      const action=await client.query("UPDATE native_actions SET status='completed',result=$5,version=version+1,updated_at=now() WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND dispatch_job_id=$4 AND status='dispatched' RETURNING id",[...this.scope(),prepared.action.id,request.runId,result]);
      if(!action.rowCount)throw new OperationError('OFE_NATIVE_UNCERTAIN','The dispatched action changed before confirmation could be saved.',409);
      if(prepared.action.kind==='feedback-issue')await client.query("UPDATE customer_feedback SET body=body||$4::jsonb,version=version+1,updated_at=now() WHERE workspace_id=$1 AND id=$2 AND version=$3",[this.repository.principal.workspaceId,prepared.context.feedback!.id,prepared.context.feedback!.version,JSON.stringify({status:'linked',issueUrl:result.url})]);
      await client.query('INSERT INTO audit_events(workspace_id,user_id,action,target_id,metadata) VALUES($1,$2,$3,$4,$5)',[...this.scope(),`native.${prepared.action.kind}.confirmed`,prepared.action.id,{accountId:prepared.context.account.id,...prepared.body.proof,...result}]);
      await client.query("UPDATE jobs SET status='completed',result=$4,progress='Native action confirmed and audited',updated_at=now() WHERE workspace_id=$1 AND user_id=$2 AND id=$3",[...this.scope(),request.runId,{actionId:prepared.action.id,...result}]);
    },true);
  }
  async uncertain(id:string,error:unknown){
    await this.repository.transaction(client=>client.query("UPDATE native_actions SET status='unknown',error=$4,version=version+1,updated_at=now() WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND status='dispatched'",[...this.scope(),id,`${appError(error).code}: Native write dispatched; verify its external outcome. This action cannot be replayed.`]));
  }
  async linkFeedback(feedbackId:string,input:unknown){
    requireWrite(this.repository.principal);
    const data=z.object({jobId:z.uuid(),issueNumber:z.number().int().positive(),expectedVersion:z.number().int().positive()}).strict().parse(input);
    await this.repository.transaction(async client=>{
      const job=(await client.query("SELECT request,result FROM jobs WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND kind='native-source' AND status='completed'",[...this.scope(),data.jobId])).rows[0];
      if(!job)throw new OperationError('OFE_NOT_FOUND','Completed native issue-search evidence not found.',404);
      const request=runRequestSchema.parse(job.request),result=nativeSourceResultSchema.parse(job.result.native);
      if(request.native?.purpose!=='feedback-search'||request.native.feedbackId!==feedbackId||request.native.expectedFeedbackVersion!==data.expectedVersion)throw new OperationError('OFE_ISSUE_EVIDENCE','This native result belongs to a different source/version.',409);
      const context=await this.contextWith(client,request);
      if(this.contextHash(context)!==job.result.sourceContextHash||hash(context.config)!==job.result.sourceConfigHash)throw new OperationError('OFE_NATIVE_STALE','Feedback/source scope changed after native search.',409);
      const issue=result.issues?.find(issue=>issue.number===data.issueNumber);
      if(!issue)throw new OperationError('OFE_ISSUE_EVIDENCE','Choose one natively observed issue, not an arbitrary number.',409);
      await client.query("UPDATE customer_feedback SET body=body||$4::jsonb,version=version+1,updated_at=now() WHERE workspace_id=$1 AND id=$2 AND version=$3",[this.repository.principal.workspaceId,feedbackId,data.expectedVersion,JSON.stringify({status:'linked',issueUrl:issue.url})]);
      await client.query("INSERT INTO audit_events(workspace_id,user_id,action,target_id,metadata) VALUES($1,$2,'feedback.issue.observed-link',$3,$4)",[...this.scope(),feedbackId,{jobId:data.jobId,url:issue.url}]);
    },true);
  }
}

export class NativeWorkflowRunner{
  private readonly controller=new AbortController();
  constructor(readonly service:NativeWorkflowService,readonly request:RunRequest,readonly emit:(event:RunEvent)=>Promise<void>,readonly approve:(tool:ExposedTool,args:Record<string,unknown>,signal:AbortSignal)=>Promise<void>){}
  cancelAll(){this.controller.abort();}
  invalidateRecord(){this.cancelAll();}
  invalidateProvider(){}
  invalidateConnector(id:string){if(this.request.connectorIds.includes(id))this.cancelAll();}
  async run(request:RunRequest){
    const prepared=request.workflow==='native-action'?await this.service.prepareAction(request):undefined;
    const context=prepared?.context??await this.service.prepareSource(request);
    const signal=AbortSignal.any([this.controller.signal,AbortSignal.timeout(300_000)]);
    const session=await openExternalTools([context.config],new CredentialResolver(this.service.repository),signal);
    let consumed=false;
    try{
      const tool=(name:string)=>{const selected=session.tools.find(tool=>(tool.operationName??tool.name)===name);if(!selected)throw new OperationError('OFE_NATIVE_OPERATION',`Review and allow the native ${name} operation before this workflow.`,403);return selected;};
      const invoke:Invoke=async(name,args,write=false)=>{
        signal.throwIfAborted();await this.service.live(context,request.runId);
        const selected=await resolveInvocation(tool(name),args,signal);
        if(Boolean(selected.tool.readOnlyHint)===write)throw new OperationError('OFE_NATIVE_PERMISSION','Native read/write authority does not match the reviewed operation.',403);
        await this.approve(selected.tool,selected.argumentsValue,signal);await this.service.live(context,request.runId);
        if(write){if(!prepared)throw new OperationError('OFE_NATIVE_CONFIRM','A source read cannot dispatch a write.',403);await this.service.consume(request,prepared);consumed=true;}
        const text=await selected.tool.execute(selected.argumentsValue,signal);
        if(Buffer.byteLength(text)>500_000)throw new OperationError('OFE_NATIVE_SIZE','The native response exceeded its bounded source budget.',413);
        let output:unknown;try{output=JSON.parse(text);}catch{throw new OperationError('OFE_NATIVE_JSON','The native operation did not return structured observed JSON.',502);}
        return output;
      };
      await this.emit({runId:request.runId,type:'progress',message:prepared?'Rechecking the exact native action and source identities...':'Reading bounded native evidence for review...'});
      if(!prepared){await this.service.source(context,invoke,tool);return;}
      if(prepared.reconcile){await this.service.reconcile(request,prepared,invoke);return;}
      await this.service.verifyTeamBefore(prepared,invoke);
      const output=await invoke(prepared.body.operation,prepared.body.args,true);
      signal.throwIfAborted();
      const result=await this.service.verifyAction(prepared,output,invoke);signal.throwIfAborted();
      await this.service.finishAction(request,prepared,result);
    }catch(error){if(consumed&&prepared)await this.service.uncertain(prepared.action.id,error);throw error;}
    finally{await session.close();}
  }
}
