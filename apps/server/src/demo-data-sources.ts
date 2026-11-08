import {randomUUID} from 'node:crypto';
import {accountSchema,connectorConfigSchema,runRequestSchema} from '@ofe/contracts';
import {
  ticketSourceProfileSchema,ticketSnapshotSchema,mailboxSettingsSchema,mailboxMessageSchema,chatSettingsSchema,chatIdentitySchema,chatMessageSchema,
  githubWorkSettingsSchema,githubWorkItemSchema,githubFeedbackCheckSchema,gongSettingsSchema,gongEvidenceSchema,
  commercialObservationSchema,preparationSettingsSchema,careerEvidenceBatchSchema,invitationResponseInputSchema,modelCapabilitySnapshotSchema,chatSourcePlanSchema,
} from '@ofe/contracts/domain';
import {demoCoverage,demoDate,demoObjectHash,demoTextHash,type DemoSeedContext} from './demo-data.js';
import type {DemoWorkflowContext} from './demo-data-workflows.js';
import {verifyCommercialSnapshot} from './discovery.js';

export async function seedDemoSources(context:DemoSeedContext,workflows:DemoWorkflowContext){
  const {add,owned,accounts,calls,now,stamp,today,userId,workspaceId}=context;
  const {apis,calendars,followups,feedback,profiles,provider,mcp,jobIds,schedules,expiresAt,careerSourceId}=workflows;
  const api=(service:string)=>apis.find(config=>config.api?.service===service)!;
  const zendesk=api('zendesk');
  for(const [index,account]of accounts.slice(0,3).entries()){
    const profile=ticketSourceProfileSchema.parse({connectorId:zendesk.id,toolName:'list_organization_tickets',organizationId:String(4242+index),zendeskUrl:'https://zendesk.example.test',lookupParameter:'organization_id',lookupMode:'number',extraArguments:{per_page:100},mapping:{recordsPath:'tickets',idPath:'id',organizationIdPath:'organization_id',subjectPath:'subject',statusPath:'status',priorityPath:'priority',assigneePath:'assignee_id',updatedAtPath:'updated_at'}});
    const snapshot=ticketSnapshotSchema.parse({runId:jobIds.get('zendesk-tickets'),fetchedAt:stamp,coverage:demoCoverage,execution:{transport:'api',connectorId:zendesk.id,operationName:profile.toolName},tickets:['open','pending','solved'].map((status,ticket)=>({id:String(700+index*10+ticket),organizationId:profile.organizationId,subject:`${account.name}: fictional ${['export progress question','retention settings request','handoff checklist'][ticket]}`,status,priority:ticket===0?'high':'normal',assignee:'Demo support engineer',updatedAt:stamp,url:`https://zendesk.example.test/tickets/${700+index*10+ticket}`}))});
    await owned('ticket_sources',{id:randomUUID(),account_id:account.id,connector_id:zendesk.id,profile,configuration_target:zendesk,snapshot});
  }
  const mailboxes=[];
  for(const providerName of['google','outlook']as const){
    const config=connectorConfigSchema.parse({id:randomUUID(),kind:providerName==='google'?'mail-google':'mail-outlook',label:`Fictional ${providerName} mailbox / disconnected`,url:`https://${providerName}-mail.example.test`,keyMode:'none',authMode:'oauth',enabled:false,allowedTools:[]});
    mailboxes.push(config);
    await owned('configurations',{id:config.id,kind:'connector',body:config});
    await owned('mailbox_connections',{id:config.id,provider:providerName,label:config.label,is_connected:false,write_enabled:false,settings:mailboxSettingsSchema.parse({automatic:false,privateTriage:true,detectReplies:true}),self_email:'engineer@example.test',self_id:'fictional-mail-owner',coverage:demoCoverage,last_scan_at:stamp});
    for(const [index,kind]of(['customer-request','reply','internal-request','triage']as const).entries()){
      const message=mailboxMessageSchema.parse({id:randomUUID(),connectionId:config.id,sourceId:`fictional-${providerName}-message-${index}`,threadId:`fictional-thread-${index}`,sender:index<2?'engineer@acme.example.test':'colleague@example.test',recipients:['engineer@example.test'],subject:`Fictional ${kind}: portable export workshop`,text:`Please review the fictional workshop checklist and confirm the next action. ${demoCoverage}`,receivedAt:stamp,selfEmail:'engineer@example.test',accountIds:index<2?[accounts[0]!.id]:[],kind,status:'pending',version:1,authorizationGeneration:0});
      await owned('mailbox_messages',{id:message.id,connection_id:config.id,source_id:message.sourceId,body:message});
    }
  }
  const firstFollowup=followups[0]!;
  await owned('mailbox_drafts',{id:randomUUID(),connection_id:mailboxes[0]!.id,followup_id:firstFollowup.id,account_id:firstFollowup.accountId,status:'completed',provider_draft_id:'fictional-unsent-draft',expires_at:expiresAt,body:{connectionId:mailboxes[0]!.id,followupId:firstFollowup.id,expectedFollowupVersion:1,to:['engineer@acme.example.test'],subject:'Fictional ACME workshop next steps',body:firstFollowup.body,authorizationGeneration:0,selfEmail:'engineer@example.test',selfId:'fictional-mail-owner',followupHash:demoObjectHash(firstFollowup),effectHash:demoTextHash('fictional-unsent-draft'),sourceApplied:false}});
  const teams=connectorConfigSchema.parse({id:randomUUID(),kind:'chat-teams',label:'Fictional Teams / disconnected',url:'https://teams.example.test',keyMode:'none',authMode:'oauth',enabled:false,allowedTools:[]});
  await owned('configurations',{id:teams.id,kind:'connector',body:teams});
  const chatSources=[];
  for(const [providerName,config]of[['slack',api('slack')],['teams',teams]]as const){
    const incarnation=randomUUID(),self=chatIdentitySchema.parse({id:'fictional-engineer',email:'engineer@example.test',namespace:'fictional-team',workspaceUrl:'https://chat.example.test'});
    chatSources.push({id:config.id,incarnation});
    await owned('chat_connections',{id:config.id,incarnation,provider:providerName==='teams'?'outlook':'slack',label:`Fictional ${providerName} requests / disconnected`,is_connected:false,write_enabled:false,settings:chatSettingsSchema.parse({automatic:false,allowPrivate:providerName==='teams',privateTriage:true}),self_identity:self,config_hash:demoObjectHash(config),credential_hash:demoObjectHash('none'),coverage:demoCoverage,last_scan_at:stamp});
    const message=chatMessageSchema.parse({id:randomUUID(),connectionId:config.id,sourceId:demoTextHash(`fictional-${providerName}-message`),messageId:'fictional-request-1',conversationId:'fictional-evaluation-room',conversationLabel:'Demo evaluation room',threadId:'fictional-thread-1',provider:providerName,sender:'engineer@acme.example.test',senderId:'fictional-customer-engineer',self,occurredAt:stamp,text:`Please confirm the fictional export workshop and its next-step owner. ${demoCoverage}`,url:'https://chat.example.test/fictional-request',privacy:providerName==='teams'?'private':'public',kind:'customer-request',accountIds:[accounts[0]!.id],authorizationGeneration:0,sourceGeneration:incarnation,sourceVersion:1,status:'pending',version:1});
    await owned('chat_messages',{id:message.id,connection_id:config.id,source_id:message.sourceId,body:message});
    await owned('chat_source_receipts',{source_id:demoTextHash(`fictional-${providerName}-previous-request`),action:'ignore'});
  }
  const github=api('github'),githubSource=randomUUID(),actor={id:'101',login:'demo-engineer'};
  await owned('native_github_sources',{id:githubSource,connector_id:github.id,repository:'fictional/widgets',target:'https://github.example.test|fictional/widgets',config_hash:demoObjectHash(github),credential_hash:demoObjectHash('none'),settings:githubWorkSettingsSchema.parse({reminders:false}),actor,checked_at:stamp});
  for(const [index,kind]of(['issue','pull']as const).entries()){
    const item=githubWorkItemSchema.parse({id:randomUUID(),sourceId:githubSource,sourceVersion:1,number:42+index,title:`Fictional ${kind}: improve portable export progress`,url:`https://github.example.test/fictional/widgets/${kind==='issue'?'issues':'pull'}/${42+index}`,kind,state:'open',reasons:kind==='issue'?['assigned']:['review-requested'],actor,updatedAt:stamp,checkedAt:stamp,score:160-index*20,ci:kind==='pull'?'success':'unknown',coverage:demoCoverage,version:1,ignored:false});
    await owned('native_github_work',{id:item.id,source_id:githubSource,number:item.number,body:item});
  }
  const check=githubFeedbackCheckSchema.parse({id:randomUUID(),sourceId:githubSource,feedbackId:feedback[0]!.id,feedbackVersion:1,sourceVersion:1,issueUrl:feedback[0]!.issueUrl,title:'Fictional export-progress issue closure',nativeState:'closed',nativeUpdatedAt:stamp,closedAt:stamp,releases:[{title:'Fictional portable export update',url:'https://releases.example.test/widgets/2',publishedAt:stamp,prerelease:false,quote:'Fictional release notes describe improved portable export progress.'}],coverage:demoCoverage,checkedAt:stamp,status:'pending',version:1});
  await owned('native_feedback_checks',{id:check.id,source_id:githubSource,feedback_id:check.feedbackId,body:check,evidence_hash:demoObjectHash(check)});
  const salesforce=api('salesforce'),nativeActor={id:'005000000000001',organizationId:'00D000000000001',email:'engineer@example.test'};
  for(const [index,account]of accounts.slice(0,3).entries()){
    const crmAccountId=`00100000000000${index+1}`;
    const commercial=verifyCommercialSnapshot({accountId:crmAccountId,paidSeats:20+index*10,segment:'Fictional mid-market',tier:'Demo Team',opportunities:[{id:`00600000000000${index+1}`,accountId:crmAccountId,stage:'open',amount:18000+index*6000,currency:account.currency}]},crmAccountId);
    Object.assign(account,accountSchema.parse({...account,crm:{connectorId:salesforce.id,accountId:crmAccountId,accountUrl:`https://salesforce.example.test/accounts/${crmAccountId}`,verifiedAt:stamp},commercial}));
    await context.client.query('UPDATE accounts SET body=$3 WHERE workspace_id=$1 AND id=$2',[workspaceId,account.id,account]);
  }
  const commercialSource=randomUUID(),commercialGeneration=randomUUID();
  await owned('commercial_history_sources',{id:commercialSource,incarnation:commercialGeneration,connector_id:salesforce.id,label:'Fictional ACME commercial history / offline samples',body:{accountIds:accounts.slice(0,3).map(account=>account.id),accountPins:Object.fromEntries(accounts.slice(0,3).map(account=>[account.id,account.crm!.accountId])),actor:nativeActor,configHash:demoObjectHash(salesforce),credentialHash:demoObjectHash('none')}});
  for(const previous of[true,false]){
    const observation=commercialObservationSchema.parse({id:randomUUID(),sourceId:commercialSource,sourceGeneration:commercialGeneration,sourceVersion:1,sourceLabel:'Fictional commercial history',observedAt:previous?`${demoDate(now,-7)}T10:00:00Z`:stamp,actor:nativeActor,metric:'observed-linked-opportunity-value',sourceIdentityHash:demoTextHash('fictional-commercial-identity'),accounts:accounts.slice(0,3).map((account,index)=>({accountId:account.id,name:account.name,crmAccountId:account.crm!.accountId,totals:{[account.currency!]:12000+index*6000+(previous?0:6000)},observedCurrencies:[account.currency!],opportunityCount:1,sourceHash:demoObjectHash({accountId:account.id,previous})})),coverage:demoCoverage});
    await owned('commercial_observations',{id:observation.id,source_id:commercialSource,body:observation,created_at:observation.observedAt});
  }
  const gong=api('gong'),gongSource=randomUUID(),gongGeneration=randomUUID();
  const gongSelf={id:'101',email:'engineer@example.test',trustedEmail:'engineer@example.test'};
  await owned('gong_sources',{id:gongSource,incarnation:gongGeneration,connector_id:gong.id,label:'Fictional recorded calls / disconnected',settings:gongSettingsSchema.parse({userId:'101',workspaceId:'202',crmSystem:'Salesforce',timezone:'UTC',automaticScout:false,automaticImport:false}),config_hash:demoObjectHash(gong),credential_hash:demoObjectHash('none'),self_identity:gongSelf,last_scan_at:stamp});
  const transcript=workflows.transcripts[0]!,call=calls.find(call=>call.id===transcript.callId)!;
  const evidence=gongEvidenceSchema.parse({id:randomUUID(),sourceId:gongSource,sourceGeneration:gongGeneration,sourceVersion:1,accountId:transcript.accountId,callId:call.id,remoteCallId:'303',title:'ACME Inc: fictional recorded workshop',url:'https://recordings.example.test/calls/303',started:`${call.date}T10:00:00Z`,duration:2700,self:gongSelf,customerEmails:['engineer@acme.example.test'],crmAccountId:accounts[0]!.crm!.accountId,crmSystem:'Salesforce',commercialVerifiedAt:stamp,attended:true,content:transcript.content,contentHash:transcript.contentHash,unknownSpeakers:[],coverage:demoCoverage,status:'imported',version:1,transcriptId:transcript.id,createdAt:stamp});
  await owned('native_call_evidence',{id:evidence.id,source_id:gongSource,account_id:evidence.accountId,call_id:call.id,remote_call_id:evidence.remoteCallId,identity_key:demoTextHash('fictional-recorded-workshop'),body:evidence,transcript_id:transcript.id,status:'imported',created_at:stamp});
  await owned('gong_scout_attempts',{source_id:gongSource,call_id:call.id,source_version:1,call_updated_at:call.updatedAt});
  await add('account_issue_plans',{account_id:accounts[0]!.id,user_id:userId,connector_id:github.id,body:{url:'https://github.example.test/fictional/widgets/issues/41',number:41,title:'ACME Inc: fictional account plan'},verified_at:stamp});
  const actionId=randomUUID(),actionRequest=runRequestSchema.parse({runId:jobIds.get('native-action'),threadId:randomUUID(),accountId:accounts[0]!.id,prompt:'Recorded fictional note-publication sample. Nothing was published.',connectorIds:[],workflow:'native-action',nativeAction:{id:actionId,expectedVersion:1,confirmed:true}});
  await owned('native_actions',{id:actionId,account_id:accounts[0]!.id,connector_id:github.id,kind:'account-plan-note',status:'completed',dispatch_job_id:jobIds.get('native-action'),expires_at:expiresAt,result:{synthetic:true,coverage:demoCoverage},body:{request:actionRequest,contextHash:demoObjectHash(accounts[0]),configHash:demoObjectHash(github),title:'Fictional account-plan note / simulated outcome',operation:'add_issue_comment',args:{number:41,body:demoCoverage},preview:{title:'ACME fictional call-note publication',body:demoCoverage},effectHash:demoTextHash('fictional-note-effect'),proof:{issueNumber:41},source:{account:accounts[0]}}});
  await owned('integration_proposals',{id:randomUUID(),account_id:accounts[1]!.id,connector_id:salesforce.id,base_account_hash:demoObjectHash(accounts[1]),status:'pending',body:{candidates:[{accountId:accounts[1]!.crm!.accountId,name:accounts[1]!.name,annualRevenue:36000,currency:'USD',website:accounts[1]!.website,accountUrl:accounts[1]!.crm!.accountUrl}]}});
  const statuspage=api('statuspage');
  await owned('incident_sources',{id:randomUUID(),incarnation:randomUUID(),connector_id:statuspage.id,label:'Fictional public export-service incidents / disconnected',component_ids:JSON.stringify(['fictional-export-api']),terms:JSON.stringify(['Widget Workbench','portable exports']),config_hash:demoObjectHash(statuspage)});
  const preparationId=randomUUID(),preparationGeneration=randomUUID();
  const settings=preparationSettingsSchema.parse({accountId:accounts[0]!.id,providerId:provider.id,calendarIds:[calendars[0]!.id],timezone:'UTC',enabled:false});
  await owned('preparation_policies',{id:preparationId,incarnation:preparationGeneration,account_id:accounts[0]!.id,provider_id:provider.id,label:'Fictional ACME workshop preparation / paused',body:{settings,providerHash:demoObjectHash(provider),credentialHash:demoObjectHash('none'),calendars:[{id:calendars[0]!.id,authorizationGeneration:0}]}});
  const futureCall=calls.find(call=>call.accountId===accounts[0]!.id&&call.status==='scheduled')!,sourceKey=demoTextHash('fictional-preparation-workshop');
  await owned('preparation_admissions',{id:randomUUID(),policy_id:preparationId,policy_version:1,call_id:futureCall.id,source_key:sourceKey,job_id:jobIds.get('call-prep'),request:runRequestSchema.parse({runId:jobIds.get('call-prep'),threadId:randomUUID(),accountId:accounts[0]!.id,providerId:provider.id,connectorIds:[],workflow:'call-prep',prompt:'Recorded fictional workshop preparation.',call:{callId:futureCall.id}}),proof:{calendarId:calendars[0]!.id,authorizationGeneration:0,ownerEmail:'engineer@example.test',eventHash:demoTextHash('fictional-prep-event'),sourceKey,start:`${futureCall.date}T10:00:00Z`,end:`${futureCall.date}T11:00:00Z`,accountHash:demoObjectHash(accounts[0]),callHash:demoObjectHash(futureCall),title:futureCall.title}});
  const privateProfile=profiles.find(profile=>profile.purpose==='career-evidence')!;
  const batch=careerEvidenceBatchSchema.parse({id:randomUUID(),version:1,createdAt:stamp,expiresAt,from:demoDate(now,-7),through:today,timezone:'UTC',items:[{id:randomUUID(),sourceKey:'fictional-private-workshop',observedHash:demoTextHash('fictional-private-workshop'),title:'Fictional workshop evidence awaiting review',content:`A fictional workshop produced a recorded checklist and clear handoff ownership. ${demoCoverage}`,occurredAt:demoDate(now,-7),sourceLabel:privateProfile.name,limitations:'Fictional sample only; not evidence of a real person or completed customer outcome.',binding:{kind:'profile',profileId:privateProfile.id,version:1,configHash:demoObjectHash(mcp)},status:'pending'}],failures:[],coverage:demoCoverage});
  await owned('career_evidence_batches',{id:batch.id,body:batch,created_at:stamp,expires_at:expiresAt});
  await owned('career_evidence_receipts',{source_key:'fictional-previous-workshop',observed_hash:demoTextHash('fictional-previous-workshop'),record_id:careerSourceId});
  const invitation=invitationResponseInputSchema.parse({connectionId:calendars[0]!.id,sourceId:'fictional-google-0',expectedSourceHash:demoTextHash('fictional-invitation'),response:'accepted',comment:'Fictional invitation-response sample.',sendResponse:false});
  await owned('calendar_responses',{id:randomUUID(),connection_id:invitation.connectionId,source_id:invitation.sourceId,status:'completed',expires_at:expiresAt,verification:demoCoverage,body:{...invitation,title:'ACME Inc: fictional workshop invitation',selfEmail:'engineer@example.test',organizerEmail:'engineer@acme.example.test',sourceVersion:'fictional-version-1',nativeHash:demoTextHash('fictional-invitation-native'),authorizationGeneration:0,otherAttendees:['engineer@acme.example.test'],start:`${workflows.week}T10:00:00Z`,end:`${workflows.week}T11:00:00Z`}});
  const admissionId=randomUUID(),source={kind:'profile',id:profiles.find(profile=>profile.purpose==='reminder')!.id,version:1};
  await owned('source_admission_batches',{id:admissionId,request:{id:admissionId,sources:[source],lookbackDays:7,continueOnError:false},status:'ready'});
  await owned('source_admission_entries',{id:randomUUID(),batch_id:admissionId,position:0,source_key:demoObjectHash(source),schedule_id:schedules[2],body:{source,label:'Fictional reminder source / completed offline sample'}});
  const chatJob=jobIds.get('chat')!;
  const plan=chatSourcePlanSchema.parse({jobId:chatJob,mode:'none',status:'planned',selected:[],excluded:[{id:mcp.id,label:mcp.label,reason:'Live sources are disabled in the fictional demo.'}],coverage:demoCoverage,modelSteps:0,plannedAt:stamp});
  await owned('chat_source_plans',{job_id:chatJob,body:plan,candidates:JSON.stringify([]),provider_binding:{providerId:provider.id,synthetic:true}});
  const modelJob=jobIds.get('model-capabilities')!;
  const capability=modelCapabilitySnapshotSchema.parse({id:modelJob,providerId:provider.id,model:provider.model,choices:[],observedAt:stamp,expiresAt,coverage:'Fictional metadata sample only. No live support level or token limit was verified.'});
  await owned('model_capability_snapshots',{job_id:modelJob,provider_id:provider.id,binding_id:demoTextHash('fictional-model-binding'),body:capability});
}
