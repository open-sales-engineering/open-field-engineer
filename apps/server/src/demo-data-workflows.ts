import {randomUUID} from 'node:crypto';
import {
  artifactSchema,connectorConfigSchema,engagementSchema,providerConfigSchema,runRequestSchema,threadSchema,
  type RunRequest,
} from '@ofe/contracts';
import {
  careerFields,customizationSchema,discoveryProfileInputSchema,discoveryRecordSchema,documentSchema,feedbackSchema,fieldEventSchema,
  followupSchema,reminderInputSchema,rfiDocumentSchema,rfiQuestionSchema,rfiSourceSchema,rfiProposalSchema,notificationInputSchema,
  calendarEventSchema,calendarActionSchema,calendarAnalysisSchema,alternateCalendarSchema,meetingInventorySchema,privateImportSchema,
  customerImportPreviewSchema,writingProposalSchema,defaultCallNoteTemplate,dailyRunSchema,
} from '@ofe/contracts/domain';
import {demoCoverage,demoDate,demoObjectHash,demoTextHash,type DemoSeedContext} from './demo-data.js';

export const demoWorkflowSamples={
  chat:'Discuss ACME Inc evaluation priorities from its saved fictional records.',
  research:'Compare portable-export requirements with the fictional Widget Workbench reference.',
  'career-chat':'Review private fictional workshop evidence without customer-facing publication.',
  'cfp-research':'Inspect the fictional Cloud Gardens Summit CFP and a possible portable-data talk.',
  'career-draft':'Review an evidence-linked fictional reflection proposal.',
  'career-gather':'Inspect fictional private evidence awaiting explicit review.',
  'weekly-impact':'Review five fictional evidence-backed weekly observations.',
  'crm-enrich':'Inspect a fictional ACME Inc CRM identity proposal.',
  'mcp-tool':'Inspect a recorded fictional read-only tool result; no tool ran.',
  'zendesk-tickets':'Inspect cached fictional ACME Inc support tickets.',
  'source-discover':'Review fictional meeting, reminder and preparation candidates.',
  'meeting-inventory':'Review a fictional calendar inventory with customer and topic matches.',
  'vault-sync':'Inspect fictional Markdown knowledge and versioned call notes.',
  'note-scan':'Inspect fictional source-quoted follow-ups and product feedback.',
  'github-work':'Review fictional issue assignments, requested reviews and a feedback check.',
  'chat-scan':'Review fictional original Slack and Teams request samples.',
  'gong-read':'Inspect a fictional recorded-call transcript and its sample provenance.',
  'prep-scout':'Inspect a paused fictional calendar-led preparation policy and its sample history.',
  'commercial-read':'Compare two fictional, currency-separated commercial observations.',
  'model-capabilities':'Inspect a fictional model metadata sample, not verified live support.',
  'daily-brief':'Review fictional morning priorities, wrap-up notes and a return review.',
  'native-source':'Inspect a fictional account-plan and CRM team read preview.',
  'native-action':'Inspect a simulated account-plan note outcome; nothing was published.',
  'mailbox-scan':'Review fictional self-inbox requests and replies.',
  'week-analysis':'Review a fictional work-week summary, focus gaps and conflicts.',
  'calendar-alternate':'Compare a fictional alternate calendar snapshot.',
  'call-prep':'Review fictional customer-scoped call preparation.',
  'followup-extract':'Inspect fictional follow-ups quoting saved transcript text.',
  'feedback-extract':'Inspect fictional product feedback quoting saved transcript text.',
  'followup-refine':'Review a version-pinned fictional follow-up revision.',
  'style-analyze':'Review fictional reusable writing preferences from reviewed examples.',
  'release-summarize':'Inspect a fictional portable-export release value summary.',
  'release-refresh':'Inspect cached fictional releases; no feed was fetched.',
  'rfi-answer':'Review a fictional RFI answer proposal with an exact source quotation.',
} satisfies Record<NonNullable<RunRequest['workflow']>,string>;

export async function seedDemoWorkflows(context:DemoSeedContext){
  const {add,owned,accounts,calls,now,stamp,today,userId,workspaceId}=context;
  const expiresAt=new Date(now.getTime()+24*3600_000).toISOString();
  const monday=new Date(now);monday.setUTCDate(monday.getUTCDate()-(monday.getUTCDay()+6)%7);
  const week=demoDate(monday),previousWeek=demoDate(monday,-7);
  const provider=providerConfigSchema.parse({id:randomUUID(),label:'Demo model / recorded offline results',kind:'compatible',baseUrl:'https://model.example.test/v1',model:'fictional-demo-model',keyMode:'none',toolsEnabled:true,maxOutputTokens:4096});
  await owned('configurations',{id:provider.id,kind:'provider',body:provider});
  const mcp=connectorConfigSchema.parse({id:randomUUID(),label:'Demo MCP / disconnected',kind:'mcp',url:'https://sources.example.test/mcp',keyMode:'none',authMode:'none',allowedTools:[],enabled:false});
  await owned('configurations',{id:mcp.id,kind:'connector',body:mcp,discovered_tools:JSON.stringify([{name:'demo_read',description:demoCoverage,readOnlyHint:true,inputSchema:{type:'object',properties:{},additionalProperties:false}}])});
  const directory=connectorConfigSchema.parse({id:randomUUID(),label:'Demo directory connector / disconnected',kind:'mcp',url:'https://directory.example.test/mcp',keyMode:'none',authMode:'oauth',oauth:{registration:'dynamic',scopes:[]},allowedTools:[],enabled:false});
  await owned('configurations',{id:directory.id,kind:'connector',body:directory});
  const headers=connectorConfigSchema.parse({id:randomUUID(),label:'Demo header-authenticated connector / disconnected',kind:'mcp',url:'https://keys.example.test/mcp',keyMode:'stored',authMode:'token',auth:{tokenHeader:'X-Api-Key',tokenScheme:'',headers:{'X-Workspace-Id':'fictional-workspace'},secretHeaders:['X-Application-Key']},allowedTools:[],enabled:false});
  await owned('configurations',{id:headers.id,kind:'connector',body:headers});
  const apiServices=['zendesk','github','salesforce','slack','gong','statuspage'] as const;
  const apis=apiServices.map(service=>connectorConfigSchema.parse({id:randomUUID(),label:`Demo ${service} / disconnected`,kind:'api',url:`https://${service}.example.test`,keyMode:'none',authMode:'none',allowedTools:[],enabled:false,...service==='github'?{repository:'fictional/widgets'}:{},api:{service,authentication:'none',...service==='salesforce'?{version:'v66.0'}:{}}}));
  for(const api of apis)await owned('configurations',{id:api.id,kind:'connector',body:api});
  const transcripts=[],documents=[],followups=[],feedback=[];
  for(const [index,account]of accounts.entries()){
    const call=calls.find(call=>call.accountId===account.id&&call.status==='completed')!;
    const quote=`Please send the portable export checklist and confirm the next workshop for ${account.name}.`;
    const feedbackQuote=`${account.name} needs a configurable retention setting and clearer export progress.`;
    const content=`Demo customer engineer: ${quote}\nDemo customer engineer: ${feedbackQuote}\nDemo field engineer: We will record the evaluation criteria and review the handoff.\n\n${demoCoverage}`;
    const transcript={id:randomUUID(),callId:call.id,accountId:account.id,content,contentHash:demoTextHash(content),sourceType:'manual',createdAt:stamp};
    transcripts.push(transcript);
    await add('call_transcripts',{id:transcript.id,call_id:call.id,account_id:account.id,content,content_hash:transcript.contentHash,source_type:'manual',created_by:userId,created_at:stamp});
    for(const workflow of['followup-extract','feedback-extract'])await add('transcript_processing',{transcript_id:transcript.id,workflow});
    const noteContent=`# ${account.name}: fictional call notes\n\n## Objectives\nReview portable exports and operational ownership.\n\n## Original requests\n${quote}\n\n${feedbackQuote}\n\n## Next actions\n- Send the checklist.\n- Confirm the workshop.\n\n${demoCoverage}`;
    const note=documentSchema.parse({id:randomUUID(),accountId:account.id,title:`${account.name} call notes`,path:`customers/${account.id}/call-notes.md`,content:noteContent,kind:'call-notes',contentHash:demoTextHash(noteContent),version:1,projection:'pending',updatedAt:stamp});
    documents.push(note);
    await add('workspace_documents',{id:note.id,account_id:account.id,title:note.title,path:note.path,kind:note.kind,content:note.content,content_hash:note.contentHash,created_by:userId,updated_at:stamp});
    await add('call_note_scaffolds',{document_id:note.id,initial_hash:note.contentHash,template_hash:demoObjectHash(defaultCallNoteTemplate),created_by:userId});
    for(const workflow of['followup-extract','feedback-extract'])await add('document_processing',{document_id:note.id,content_hash:note.contentHash,workflow});
    call.notesDocumentId=note.id;
    await context.client.query('UPDATE entries SET body=$3 WHERE workspace_id=$1 AND id=$2',[workspaceId,call.id,engagementSchema.parse(call)]);
    const followup=followupSchema.parse({id:randomUUID(),accountId:account.id,callId:call.id,transcriptId:transcript.id,title:`${account.name}: evaluation next steps`,body:`Thank you for the fictional workshop. We will share the portable export checklist and confirm the next session.\n\n${demoCoverage}`,status:([ 'pending','sent','replied','sent','replied','pending','pending']as const)[index],channel:([ 'email','slack','email','teams','email','email','email']as const)[index],dueDate:demoDate(now,index),tasks:[{id:randomUUID(),title:'Prepare the portable export checklist',done:index>0},{id:randomUUID(),title:'Confirm the next workshop',done:false}],sourceQuote:quote,version:1,createdAt:stamp,updatedAt:stamp});
    followups.push(followup);
    await add('customer_followups',{id:followup.id,account_id:account.id,call_id:call.id,transcript_id:transcript.id,body:followup,source_quote:quote,source_fingerprint:demoTextHash(quote),created_by:userId,reviewed_by:userId,created_at:stamp,updated_at:stamp});
    const item=feedbackSchema.parse({id:randomUUID(),accountId:account.id,callId:call.id,transcriptId:transcript.id,type:([ 'feature-request','pain-point','bug']as const)[index%3],title:`${account.name}: retention and export feedback`,detail:feedbackQuote,sourceQuote:feedbackQuote,status:index===0?'linked':'reviewed',...index===0?{issueUrl:'https://github.example.test/fictional/widgets/issues/42'}:{},version:1,createdAt:stamp});
    feedback.push(item);
    await add('customer_feedback',{id:item.id,account_id:account.id,call_id:call.id,transcript_id:transcript.id,body:item,source_quote:feedbackQuote,source_fingerprint:demoTextHash(feedbackQuote),created_by:userId,created_at:stamp});
  }
  const referenceContent=`# Fictional Widget Workbench reference\n\nThe fictional Widget Workbench exports records as portable JSON files.\n\nRetention settings are configurable per fictional workspace.\n\n## Demonstration limits\n${demoCoverage}`;
  const reference=documentSchema.parse({id:randomUUID(),title:'Widget Workbench / fictional capability reference',path:'knowledge/widget-workbench.md',content:referenceContent,kind:'knowledge',contentHash:demoTextHash(referenceContent),version:1,projection:'pending',updatedAt:stamp});
  documents.push(reference);
  await add('workspace_documents',{id:reference.id,title:reference.title,path:reference.path,kind:reference.kind,content:reference.content,content_hash:reference.contentHash,created_by:userId,updated_at:stamp});
  for(const account of accounts.slice(0,3)){
    const document=rfiDocumentSchema.parse({id:randomUUID(),accountId:account.id,title:`${account.name}: fictional evaluation questionnaire`,description:'Demo requirements with supplied fictional evidence, reviewed answers and a pending proposal.',version:1,updatedAt:stamp});
    await add('rfi_documents',{id:document.id,account_id:account.id,body:document,updated_at:stamp});
    const quote='The fictional Widget Workbench exports records as portable JSON files.';
    const source=rfiSourceSchema.parse({id:randomUUID(),documentId:document.id,title:'Fictional portable-export evidence',content:quote,url:'https://widgets.example.test/docs/export',contentHash:demoObjectHash(quote),version:1});
    await add('rfi_sources',{id:source.id,document_id:document.id,body:source,content_hash:source.contentHash,updated_at:stamp});
    for(const [index,status]of(['unanswered','draft','reviewed']as const).entries()){
      const question=rfiQuestionSchema.parse({id:randomUUID(),documentId:document.id,question:['How are records exported?','Can exports be reviewed before sharing?','Is portable JSON export available in this fictional example?'][index],category:'Data portability',answer:status==='reviewed'?quote:'',status,sourceIds:status==='reviewed'?[source.id]:[],version:1});
      await add('rfi_questions',{id:question.id,document_id:document.id,body:question,updated_at:stamp});
      if(status==='draft'){
        const proposal=rfiProposalSchema.parse({id:randomUUID(),documentId:document.id,questionId:question.id,answer:'The supplied fictional reference documents portable JSON export. This sample is not a real product claim.',citations:[{sourceId:source.id,quote}],status:'pending',version:1});
        await add('rfi_proposals',{id:proposal.id,document_id:document.id,question_id:question.id,body:{...proposal,baseVersion:question.version,documentHash:demoObjectHash(document),sourceVersions:{[source.id]:1}},updated_at:stamp});
      }
    }
  }
  const periodId=randomUUID(),questionId=randomUUID(),sourceId=randomUUID(),bragId=randomUUID(),goalId=randomUUID();
  const period=careerFields.period.parse({label:'Fictional review period',start:demoDate(now,-90),end:today});
  const question=careerFields.question.parse({prompt:'What documented outcome does the fictional workshop evidence support?',order:0});
  const source=careerFields.source.parse({title:'Fictional workshop outcome',content:'The fictional workshop produced an export checklist, recorded evaluation criteria and an explicit operational handoff.',sourceType:'manual',url:'https://evidence.example.test/workshop',occurredAt:demoDate(now,-7)});
  const career=[
    {id:periodId,kind:'period',body:period},{id:questionId,kind:'question',body:question},{id:sourceId,kind:'source',body:source},
    {id:bragId,kind:'brag',body:careerFields.brag.parse({title:'Delivered a fictional portable-data workshop',description:'Recorded the synthetic evaluation checklist and an explicit next-step owner.',date:demoDate(now,-7),sourceType:'manual',sourceId:randomUUID(),evidenceUrl:'https://evidence.example.test/workshop',evidenceLabel:'Fictional workshop evidence'})},
    {id:goalId,kind:'goal',body:careerFields.goal.parse({title:'Improve evidence-backed technical workshops',description:'Fictional goal: document success criteria and clear handoffs.',targetDate:demoDate(now,60),manualProgress:40,status:'active'})},
    {id:randomUUID(),kind:'contribution',body:careerFields.contribution.parse({goalId,bragId,description:'Recorded fictional workshop outcome',points:20,sourceDetached:false})},
    {id:randomUUID(),kind:'answer',body:careerFields.answer.parse({periodId,questionId,content:'The supplied fictional evidence supports a documented checklist and an explicit handoff.',sourceIds:[sourceId]})},
    {id:randomUUID(),kind:'proposal',body:careerFields.proposal.parse({periodId,questionId,content:'The fictional workshop evidence supports an export checklist, recorded success criteria and a clear operational handoff. Review attribution before sharing.',sourceIds:[sourceId],baseAnswerVersion:1,questionHash:demoTextHash(question.prompt),periodHash:demoObjectHash(period),sourceVersions:{[sourceId]:1},status:'pending'})},
    {id:randomUUID(),kind:'weekly',body:careerFields.weekly.parse({weekOf:previousWeek,timezone:'UTC',title:'Fictional weekly impact review',bullets:['Recorded evaluation criteria','Prepared a portable-export checklist','Reviewed source evidence','Clarified operational ownership','Documented workshop follow-ups'].map(text=>({text:`Fictional evidence: ${text}.`,sourceIds:[bragId]}))})},
    {id:randomUUID(),kind:'goal',body:careerFields.goal.parse({title:'Complete a fictional handoff checklist',description:demoCoverage,manualProgress:100,status:'achieved'})},
    {id:randomUUID(),kind:'goal',body:careerFields.goal.parse({title:'Previous fictional workshop goal',description:demoCoverage,manualProgress:20,status:'archived'})},
  ];
  for(const record of career)await owned('career_records',{id:record.id,kind:record.kind,body:record.body});
  const customization=customizationSchema.parse({modelTiers:{fast:provider.id,balanced:provider.id,deep:provider.id},prompts:{chat:'Use only the saved fictional demo context. All records and outputs are synthetic.'}});
  await owned('user_customization',{body:customization});
  for(const [purpose,content]of[
    ['work','For this fictional customer, keep technical updates concise and name the next action.'],
    ['work','Fictional evaluation priorities are portable exports and explicit retention controls.'],
    ['career','Keep private fictional reflection evidence separate from customer-facing drafts.'],
  ]as const)await owned('memory_entries',{id:randomUUID(),purpose,kind:'preference',source_type:'manual',source_id:randomUUID(),content,source_hash:demoTextHash(content),is_pinned:true,...purpose==='work'?{account_id:accounts[0]!.id}:{}});
  const workspacePreference='Fictional workspace preference: record evidence and name the next-step owner.';
  await owned('memory_entries',{id:randomUUID(),purpose:'work',kind:'preference',source_type:'manual',source_id:randomUUID(),content:workspacePreference,source_hash:demoTextHash(workspacePreference),is_pinned:true});
  for(const [index,kind]of(['conference','onsite','workshop','executive-briefing','webinar','other']as const).entries()){
    const event=fieldEventSchema.parse({id:randomUUID(),title:`Fictional ${kind}: portable workbench evaluation`,kind,start:demoDate(now,-60+index*10),end:demoDate(now,-60+index*10),location:'Demo room / fictional venue',accountIds:[accounts[index]!.id],attendees:5+index*3,notes:demoCoverage,outcomes:'Recorded fictional evaluation questions and next-step ownership.',impact:index%2?'high':'medium',sentiment:index%2?'positive':'neutral',version:1,updatedAt:stamp});
    await add('field_events',{id:event.id,body:event,created_by:userId});
  }
  const reminders=[];
  for(const [index,priority]of(['urgent','high','medium','low']as const).entries()){
    const reminder=reminderInputSchema.parse({id:randomUUID(),title:`Demo ${priority}: review ${accounts[index]!.name} next steps`,description:demoCoverage,priority,status:'open',dueDate:demoDate(now,index)});
    reminders.push(reminder);
    await owned('internal_reminders',{id:reminder.id,body:reminder,priority,status:reminder.status,position:index+1});
  }
  const releaseSources=[];
  for(const format of['json-feed','rss-atom']as const){
    const id=randomUUID();releaseSources.push(id);
    await add('release_sources',{id,name:`Fictional Widget ${format} feed`,url:`https://releases.example.test/${format}`,format,is_enabled:false,created_by:userId});
  }
  const releaseIds=[];
  for(const [index,stage]of(['private-preview','public-preview','ga','deprecation','paused']as const).entries()){
    const id=randomUUID();releaseIds.push(id);
    await add('product_releases',{id,source_id:releaseSources[index%2],source_ref:`demo-release-${index}`,body:{title:`Fictional Widget ${stage}: portable exports`,url:`https://releases.example.test/widgets/${index}`,summary:demoCoverage,stage,publishedAt:stamp},metadata:{favorite:index===2,owner:'Demo product owner',contactUrl:'https://widgets.example.test/support',notes:'Fictional metadata, not a shipping promise.',plannedShipDate:demoDate(now,14+index),shipMoves:index%3,serviceDependencies:['Fictional export API']},generated_summary:index===2?{text:'Fictional portable export improvements reduce manual review steps.',createdAt:stamp,sourceHash:demoTextHash(`demo-release-${index}`)}:null});
  }
  const profiles=[];
  for(const purpose of['meeting','reminder','career-evidence','prep-context','release-contact','service-catalog','crm-commercial','call-intelligence','inbox','chat-request','issue-work','transcript']as const){
    const profile=discoveryProfileInputSchema.parse({id:randomUUID(),expectedVersion:0,name:`Fictional ${purpose} source / disabled`,purpose,connectorId:mcp.id,toolName:'demo_read',...['crm-commercial','call-intelligence','prep-context'].includes(purpose)?{accountId:accounts[0]!.id}:{},...purpose==='transcript'?{callId:calls[0]!.id}:{},...['release-contact','service-catalog'].includes(purpose)?{releaseId:releaseIds[0]}:{},mapping:{records:'records',id:'id',title:'title',content:'content',occurredAt:'occurredAt'},bindings:{},extraArguments:{}});
    profiles.push(profile);
    await owned('discovery_profiles',{id:profile.id,connector_id:mcp.id,account_id:profile.accountId??null,body:profile});
    const record=discoveryRecordSchema.parse({sourceId:`fictional-${purpose}`,title:`${accounts[0]!.name}: fictional ${purpose} evidence`,content:`Fictional original source sample for ${purpose}. The next workshop should review the portable export checklist. ${demoCoverage}`,occurredAt:stamp,participants:['engineer@acme.example.test'],accountIds:[accounts[0]!.id],url:`https://sources.example.test/${purpose}`,...purpose==='meeting'?{end:new Date(now.getTime()+3600_000).toISOString(),meetingId:'fictional-workshop'}:{}});
    await owned('discovery_candidates',{id:randomUUID(),profile_id:profile.id,source_id:record.sourceId,body:{purpose,record},status:'pending'});
  }
  const calendars=[];
  for(const [index,providerName]of(['google','outlook']as const).entries()){
    const config=connectorConfigSchema.parse({id:randomUUID(),kind:providerName==='google'?'calendar-google':'calendar-outlook',label:`Fictional ${providerName} calendar / disconnected`,url:`https://${providerName}-calendar.example.test`,keyMode:'none',authMode:'oauth',allowedTools:[],enabled:false});
    calendars.push(config);
    await owned('configurations',{id:config.id,kind:'connector',body:config});
    await owned('calendar_connections',{id:config.id,provider:providerName,label:config.label,is_connected:false,write_enabled:false});
    for(const offset of[-7,0,7]){
      const events=[];
      for(let day=0;day<5;day++){
        const event=calendarEventSchema.parse({id:randomUUID(),connectionId:config.id,sourceId:`fictional-${providerName}-${offset?`${offset}-`:''}${day}`,title:`${accounts[day]!.name}: fictional workshop`,start:`${demoDate(monday,offset+day)}T${index?'14':'10'}:00:00Z`,end:`${demoDate(monday,offset+day)}T${index?'15':'11'}:00:00Z`,allDay:false,busy:true,status:'confirmed',participants:['engineer@example.test',`engineer@${new URL(accounts[day]!.website).hostname}`],selfEmail:'engineer@example.test',organizerEmail:`engineer@${new URL(accounts[day]!.website).hostname}`,meetingIdentity:`fictional-${providerName}-${offset}-${day}`,sourceVersion:'fictional-version-1',invitation:true,responseStatus:'accepted'});
        events.push(event);
        await owned('calendar_events',{id:event.id,connection_id:config.id,source_id:event.sourceId,body:event});
      }
      const inventory=meetingInventorySchema.parse({id:randomUUID(),createdAt:stamp,expiresAt,start:demoDate(monday,offset),timezone:'UTC',rows:events.map((event,index)=>({event,sourceKey:demoObjectHash({connectionId:config.id,sourceId:event.sourceId}),selfEmail:'engineer@example.test',matches:[accounts[index]!.id],unknownDomains:[],topics:[context.topics[index%context.topics.length]!.data.name],topicIds:[context.topics[index%context.topics.length]!.id],imported:false,kind:'demo'}))});
      await owned('meeting_inventories',{id:inventory.id,body:inventory,expires_at:expiresAt});
    }
    const action=calendarActionSchema.parse({id:randomUUID(),connectionId:config.id,title:'Fictional focus block / simulated history',description:demoCoverage,start:`${week}T16:00:00Z`,end:`${week}T17:00:00Z`,timezone:'UTC',status:'completed',expiresAt,conflicts:[]});
    await owned('calendar_actions',{id:action.id,connection_id:config.id,status:action.status,body:action,expires_at:expiresAt,provider_event_id:'fictional-focus-block'});
  }
  await owned('calendar_sync_state',{generation:1});
  await owned('calendar_corrections',{connection_id:calendars[0]!.id,source_id:'fictional-google-0',body:{title:'ACME Inc: fictional workshop / local correction'}});
  await add('call_source_links',{source_key:demoTextHash('fictional-recorded-call'),account_id:calls[0]!.accountId,call_id:calls[0]!.id,created_by:userId});
  const alternateProfile=profiles.find(profile=>profile.purpose==='meeting')!;
  for(const offset of[-7,0,7]){
    const start=demoDate(monday,offset);
    const analysis=calendarAnalysisSchema.parse({id:randomUUID(),start,timezone:'UTC',version:1,acknowledged:false,createdAt:stamp,eventRecords:10,workdays:5,busyMinutes:600,focusGaps:[{start:`${start}T12:00:00Z`,end:`${start}T14:00:00Z`,label:'Fictional preparation window'}],conflicts:[],summary:'Fictional week: ten calendar blocks, recorded focus gaps and time for handoff review.',coverage:demoCoverage});
    await owned('calendar_analyses',{id:analysis.id,week_start:start,timezone:'UTC',body:analysis,content_hash:demoObjectHash(analysis)});
    const alternate=alternateCalendarSchema.parse({profileId:alternateProfile.id,sourceLabel:alternateProfile.name,start,timezone:'UTC',version:1,createdAt:stamp,events:[{sourceId:`fictional-alternate-event-${offset}`,title:'ACME Inc: fictional alternate workshop',start:`${start}T09:00:00Z`,end:`${start}T10:00:00Z`,url:'https://calendar.example.test/workshop'}],coverage:demoCoverage});
    await owned('calendar_alternates',{profile_id:alternate.profileId,week_start:start,timezone:'UTC',body:alternate});
  }
  const jobIds=new Map<NonNullable<RunRequest['workflow']>,string>();
  for(const [workflow,summary]of Object.entries(demoWorkflowSamples)){
    const id=randomUUID();
    const request=runRequestSchema.parse({runId:id,threadId:randomUUID(),providerId:provider.id,connectorIds:[],workflow,prompt:`Recorded fictional sample: ${summary}`, ...workflow==='cfp-research'?{cfp:{topics:'Portable data and technical workshops',background:'Fictional field-engineering experience',region:'Remote / fictional venue',formats:'Talk or workshop'}}:{}});
    jobIds.set(request.workflow!,id);
    await owned('jobs',{id,kind:workflow,status:'completed',request,progress:`Recorded demo sample: ${summary}`,result:{synthetic:true,summary,coverage:demoCoverage},created_at:stamp,updated_at:stamp});
  }
  for(const status of['failed','cancelled']as const){
    const id=randomUUID(),request=runRequestSchema.parse({runId:id,threadId:randomUUID(),providerId:provider.id,connectorIds:[],workflow:'research',prompt:`Recorded fictional ${status} task.`});
    await owned('jobs',{id,kind:'research',status,request,progress:`Recorded fictional ${status} outcome. No model or tool ran.`,error:{code:status==='failed'?'OFE_DEMO_SAMPLE_FAILURE':'OFE_CANCELLED',message:`Fictional ${status} outcome for exploring task history. ${demoCoverage}`},created_at:stamp,updated_at:stamp});
  }
  for(const purpose of['work','career']as const){
    const thread=threadSchema.parse({id:randomUUID(),purpose,...purpose==='work'?{accountId:accounts[0]!.id}:{},title:purpose==='work'?'ACME Inc: fictional evaluation conversation':'Private fictional workshop reflection',messages:[{role:'user',content:purpose==='work'?'What should we confirm before the fictional ACME workshop?':'What does the fictional workshop evidence support?',createdAt:stamp},{role:'assistant',content:`Recorded demo response: review the export checklist, confirm the evaluation criteria and name the handoff owner.\n\n${demoCoverage}`,createdAt:stamp}],createdAt:stamp,updatedAt:stamp});
    await add('entries',{id:thread.id,kind:'thread',account_id:thread.accountId??null,owner_id:userId,body:thread,created_by:userId});
  }
  const cfp=artifactSchema.parse({id:randomUUID(),title:'Fictional CFP shortlist',playbookId:'cfp-suggestions',provider:'Recorded demo sample',model:provider.model,sourceIds:['demo:fictional-cfp'],content:`# Fictional CFP suggestions\n\n## Cloud Gardens Summit\n\n[Open fictional CFP reference](https://events.example.test/cloud-gardens/cfp)\n\n**Possible talk:** Portable exports and evidence-backed operational handoffs.\n\n**Deadline:** Fictional example only. Not a real conference or deadline.\n\n${demoCoverage}\n\nNothing was submitted.`,createdAt:stamp,updatedAt:stamp});
  await add('entries',{id:cfp.id,kind:'artifact',owner_id:userId,body:cfp,created_by:userId});
  const chatId=jobIds.get('chat')!;
  await owned('job_events',{job_id:chatId,body:{runId:chatId,type:'progress',message:'Recorded fictional conversation sample. No model ran.'}});
  const schedules=[];
  for(const [index,workflow]of(['chat','daily-brief','source-discover']as const).entries()){
    const id=randomUUID();schedules.push(id);
    const request=runRequestSchema.parse({runId:randomUUID(),threadId:randomUUID(),providerId:provider.id,connectorIds:[],workflow,prompt:demoWorkflowSamples[workflow],...workflow==='daily-brief'?{daily:{kind:'morning',timezone:'UTC',date:today}}:{}});
    await owned('task_schedules',{id,name:`Demo ${workflow} / paused`,request,interval_minutes:1440,is_enabled:false,next_run_at:expiresAt,last_job_id:jobIds.get(workflow),order_position:index+1});
  }
  const writing=writingProposalSchema.parse({id:randomUUID(),kind:'followup-refine',accountId:followups[0]!.accountId,followupId:followups[0]!.id,content:`Thank you for the fictional ACME workshop. We will send the portable export checklist and confirm the next session.\n\n${demoCoverage}`,status:'pending',version:1,createdAt:stamp});
  await owned('writing_proposals',{id:writing.id,kind:writing.kind,account_id:writing.accountId,followup_id:writing.followupId,body:{content:writing.content,baseHash:demoObjectHash(followups[0]),baseVersion:1,companyVersion:1,sourceVersions:{}}});
  const importPreview=customerImportPreviewSchema.parse({id:randomUUID(),revision:context.revision,expiresAt,rows:[{index:0,fields:{name:'ACME Inc',industry:'Fictional manufacturing'},candidates:[{id:accounts[0]!.id,name:'ACME Inc'}],duplicateInFile:false},{index:1,fields:{name:'Rubber Duck Factory Ltd',industry:'Fictional toys'},candidates:[],duplicateInFile:false}]});
  await owned('customer_imports',{id:importPreview.id,body:importPreview,expires_at:expiresAt});
  const privateImport=privateImportSchema.parse({id:randomUUID(),version:1,createdAt:stamp,expiresAt,file:{format:'ofe-legacy-memory',schemaVersion:1,entries:[{content:'Fictional imported preference: keep technical notes concise.',kind:'preference',purposeHint:'work',label:'Demo legacy preference'}]},reviewed:[],receipts:[]});
  await owned('private_imports',{id:privateImport.id,body:privateImport,expires_at:expiresAt});
  for(const kind of['morning','wrap-up','return']as const){
    const run=dailyRunSchema.parse({id:randomUUID(),kind,date:kind==='wrap-up'?calls[0]!.date:today,timezone:'UTC',createdAt:stamp,priorities:reminders.map((reminder,index)=>({id:reminder.id,kind:'reminder',title:reminder.title,accountId:accounts[index]!.id,score:180-index*30,reason:'Recorded fictional priority, not an inferred commitment.',view:'reminders'})),wrap:[{callId:calls[0]!.id,title:calls[0]!.title,accountId:calls[0]!.accountId,missingNotes:false,attendance:'recorded'}],changes:kind==='return'?[{accountId:accounts[0]!.id,name:'ACME Inc',currency:'EUR',before:12000,after:18000,delta:6000,metric:'Fictional linked opportunity value'}]:[],sections:[{title:'Fictional handoff review',items:['Confirm the portable export checklist.','Review the original fictional transcript quotes.'],coverage:demoCoverage}],coverage:demoCoverage});
    await owned('daily_runs',{id:run.id,kind,run_date:run.date,body:run});
  }
  await owned('daily_overrides',{source_id:reminders[0]!.id,score:180});
  for(const [level,message,view]of[
    ['info','Demo workspace populated with fictional companies and recorded sample outputs.','overview'],
    ['warning','All demo integrations and automation are disconnected or paused. No external calls are allowed.','settings'],
    ['info','A fictional RFI answer and Career reflection are ready for local review.','rfi'],
  ]as const){
    const notification=notificationInputSchema.parse({code:'OFE_DEMO_SAMPLE',level,message,view});
    await owned('user_notifications',{id:randomUUID(),fingerprint:demoObjectHash(notification),body:notification,is_read:level!=='warning'});
  }
  return{provider,mcp,apis,transcripts,documents,followups,feedback,profiles,calendars,week,previousWeek,expiresAt,jobIds,schedules,careerSourceId:sourceId};
}
export type DemoWorkflowContext=Awaited<ReturnType<typeof seedDemoWorkflows>>;
