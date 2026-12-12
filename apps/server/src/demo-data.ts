import {randomUUID,createHash} from 'node:crypto';
import type {PoolClient} from 'pg';
import {accountSchema,artifactSchema,engagementSchema,opportunitySchema,taskSchema,type Account,type Engagement} from '@ofe/contracts';
import {catalogFields,companyConfigurationBodySchema,demoInputSchema,uiPreferencesSchema,viewKeys} from '@ofe/contracts/domain';
import {seedDemoWorkflows} from './demo-data-workflows.js';
import {seedDemoSources} from './demo-data-sources.js';

export const demoSeededTables=[
  'workspace_catalog','workspace_company_configurations','accounts','entries','demo_records','user_experiences','audit_events',
  'configurations','ticket_sources','call_transcripts','workspace_documents','customer_followups','customer_feedback','transcript_processing',
  'call_note_scaffolds','document_processing','career_records','memory_entries','user_customization',
  'rfi_documents','rfi_questions','rfi_sources','rfi_proposals','field_events','internal_reminders','task_schedules',
  'release_sources','product_releases','discovery_profiles','discovery_candidates','jobs','job_events','user_notifications',
  'calendar_connections','calendar_events','calendar_actions','calendar_responses','calendar_analyses','calendar_alternates',
  'calendar_corrections','calendar_sync_state','meeting_inventories','call_source_links',
  'writing_proposals','customer_imports','daily_runs','daily_overrides','private_imports','career_evidence_batches','career_evidence_receipts',
  'mailbox_connections','mailbox_messages','mailbox_drafts','chat_connections','chat_messages','chat_source_receipts',
  'native_github_sources','native_github_work','native_feedback_checks','gong_sources','native_call_evidence','gong_scout_attempts',
  'account_issue_plans','native_actions','integration_proposals','incident_sources','commercial_history_sources','commercial_observations',
  'preparation_policies','preparation_admissions','source_admission_batches','source_admission_entries','chat_source_plans','model_capability_snapshots',
] as const;
export type DemoSeedTable=typeof demoSeededTables[number];
export const demoViewTables={
  overview:['accounts','entries'],assistant:['entries','jobs','chat_source_plans','model_capability_snapshots'],
  accounts:['accounts','workspace_catalog','integration_proposals','account_issue_plans','commercial_observations'],
  pipeline:['entries','commercial_observations'],engagements:['entries','call_transcripts','workspace_documents','meeting_inventories','native_call_evidence','preparation_admissions'],
  demos:['demo_records'],tickets:['ticket_sources'],feedback:['customer_feedback','native_feedback_checks'],
  releases:['release_sources','product_releases','incident_sources'],reminders:['internal_reminders','task_schedules','source_admission_entries'],
  daily:['daily_runs','daily_overrides'],week:['calendar_events','calendar_actions','calendar_responses','calendar_analyses','calendar_alternates'],
  career:['career_records','career_evidence_batches','private_imports'],vault:['workspace_documents'],followups:['customer_followups','writing_proposals','mailbox_drafts'],
  rfi:['rfi_documents','rfi_questions','rfi_sources','rfi_proposals'],memory:['memory_entries','user_customization'],events:['field_events','workspace_catalog'],
  cfp:['entries','jobs'],tasks:['entries'],drafts:['entries'],runs:['jobs','job_events'],
  discovery:['discovery_profiles','discovery_candidates','mailbox_messages','chat_messages','native_github_work'],
  settings:['workspace_company_configurations','workspace_catalog','configurations','user_experiences','model_capability_snapshots'],
} satisfies Record<typeof viewKeys[number],readonly DemoSeedTable[]>;
export const demoTableExceptions={
  users:'Real authenticated accounts are preserved, never replaced by fixture identities.',
  workspaces:'Workspace identity and demo metadata are created by the authorized lifecycle service.',
  memberships:'Only the real signed-in creator owns their private demo workspace.',
  sessions:'Existing authenticated sessions are retained; no fixture session or password is created.',
  invitations:'Personal demo workspaces cannot invite or share access with another user.',
  external_identities:'No external sign-in identities are synthesized or copied.',
  oauth_states:'No OAuth state, authorization grant or PKCE secret is synthesized or copied.',
  credentials:'No credentials are seeded, copied, restored or available to demo operations.',
  career_tombstones:'Deletion tombstones are created only by actual local edits, not pre-deleted demo records.',
  vault_tombstones:'File-deletion suppression is created only by explicit local deletions.',
  reminder_tombstones:'Source suppression is created only by explicit reminder deletion.',
  memory_suppressions:'Memory expiry or deliberate source forgetting creates these records.',
  writing_exclusions:'Customer exclusions are created only when the owner reviews writing preferences.',
  release_discovery_suppressions:'Discovery suppression is created only by explicit release queue actions.',
  memory_import_receipts:'Import receipts are created only after the owner reviews a private import.',
  career_files:'Private filesystem projections are created by actual local edits or explicit projection.',
  career_file_versions:'Filesystem history is generated with actual isolated demo projections, never fake disk receipts.',
  installation_protection:'Privileged operator storage authority is never synthesized, copied or reset by a workspace.',
} as const;
export const demoCoverage='Entirely fictional demo sample. No customer, model, provider or external system was contacted.';
export const demoTextHash=(value:string)=>createHash('sha256').update(value).digest('hex');
export const demoObjectHash=(value:unknown)=>demoTextHash(JSON.stringify(value));
export interface DemoSeedContext{
  client:PoolClient;workspaceId:string;userId:string;now:Date;stamp:string;today:string;revision:number;
  accounts:Account[];calls:Engagement[];
  topics:{id:string;data:{name:string;description:string;position:number;retired:boolean}}[];
  add(table:DemoSeedTable,row:Record<string,unknown>):Promise<void>;
  owned(table:DemoSeedTable,row:Record<string,unknown>):Promise<void>;
}
export async function insertDemoRow(client:PoolClient,workspaceId:string,table:DemoSeedTable,row:Record<string,unknown>){
  const record={workspace_id:workspaceId,...row};
  const fields=Object.entries(record).filter(([,value])=>value!==undefined);
  await client.query(`INSERT INTO "${table}" (${fields.map(([key])=>`"${key}"`).join(',')}) VALUES (${fields.map((_,index)=>`$${index+1}`).join(',')})`,fields.map(([,value])=>value));
}
export function demoDate(now:Date,offset=0){
  const value=new Date(now);value.setUTCDate(value.getUTCDate()+offset);
  return value.toISOString().slice(0,10);
}

export async function seedDemoWorkspace(client:PoolClient,workspaceId:string,userId:string,now=new Date(),revision=1):Promise<DemoSeedContext>{
  const add=(table:DemoSeedTable,row:Record<string,unknown>)=>insertDemoRow(client,workspaceId,table,row);
  const year=now.getUTCFullYear(),stamp=now.toISOString(),today=demoDate(now);
  const territory=randomUUID(),executive=randomUUID(),competitor=randomUUID(),partner=randomUUID(),period=randomUUID(),customStage=randomUUID(),customKind=randomUUID();
  const topics=['Technical discovery','Portable data exports','Operational handoff','Retention controls'].map((name,position)=>({id:randomUUID(),data:catalogFields.topic.parse({name,description:`Fictional evaluation topic: ${name}.`,position,retired:false})}));
  const catalog=[
    {id:territory,kind:'territory',data:catalogFields.territory.parse({name:'Demo Central Europe'})},
    {id:executive,kind:'executive',data:catalogFields.executive.parse({name:'Demo account lead',email:'account-lead@example.test',territoryId:territory,active:true})},
    {id:competitor,kind:'competitor',data:catalogFields.competitor.parse({name:'Cardboard Cloud',category:'Data platforms',tier:2,aliases:['Cardboard']})},
    {id:partner,kind:'partner',data:catalogFields.partner.parse({name:'Paper Rocket Consulting',website:'https://paper-rocket.example.test'})},
    {id:randomUUID(),kind:'status',data:catalogFields.status.parse({name:'Technical validation',semanticStatus:'in-progress'})},
    {id:customStage,kind:'stage',data:catalogFields.stage.parse({name:'Demo security review',outcome:'open'})},
    {id:customKind,kind:'engagement-type',data:catalogFields['engagement-type'].parse({name:'Demo architecture workshop'})},
    {id:period,kind:'period',data:catalogFields.period.parse({label:`FY ${year}`,type:'year',start:`${year}-01-01`,end:`${year}-12-31`})},
    ...topics.map(topic=>({...topic,kind:'topic'})),
  ];
  for(let quarter=0;quarter<4;quarter++){
    const start=new Date(Date.UTC(year,quarter*3,1)),end=new Date(Date.UTC(year,quarter*3+3,0));
    catalog.push({id:randomUUID(),kind:'period',data:catalogFields.period.parse({label:`FY ${year} Q${quarter+1}`,type:'quarter',start:demoDate(start),end:demoDate(end),parentId:period})});
  }
  for(const record of catalog)await add('workspace_catalog',{id:record.id,kind:record.kind,body:record.data,created_by:userId});
  const configuration=companyConfigurationBodySchema.parse({
    profile:{name:'Widget Workshop',description:'Fictional company selling portable workbenches and implementation workshops.',positioning:'Synthetic examples for exploring the app. No real product, pricing or customer claims.'},
    offerings:[
      {id:randomUUID(),name:'Widget Workbench',kind:'product',description:'Fictional team workbench.',capabilities:['Portable JSON exports','Workspace access controls','Reviewable drafts'],documentationUrls:['https://widgets.example.test/docs'],archived:false,plans:[
        {id:randomUUID(),name:'Team',description:'Demo seat-based plan.',features:['Shared workspaces','Versioned records'],limits:[],pricing:{model:'license',license:{basis:'per-unit',unit:'seat',billingPeriod:'month',price:{status:'known',amount:'25',currency:'EUR'}},notes:'Fictional list price.'},addOns:[],custom:false,archived:false},
        {id:randomUUID(),name:'Custom',description:'Demo negotiated plan.',features:['Custom onboarding'],limits:[],pricing:{model:'license',license:{basis:'fixed',unit:'',billingPeriod:'year',price:{status:'negotiated'}},notes:'No price assumed.'},addOns:[],custom:true,archived:false},
      ]},
      {id:randomUUID(),name:'Widget API',kind:'product',description:'Fictional consumption-based API.',capabilities:['Metered requests','Usage evidence'],documentationUrls:[],archived:false,plans:[
        {id:randomUUID(),name:'Usage',description:'Demo request-based plan.',features:['Portable API responses'],limits:[{id:randomUUID(),name:'Projects',quantity:'10',unit:'projects',unlimited:false,notes:'Fictional limit.'}],pricing:{model:'metered',meters:[{id:randomUUID(),name:'API requests',unit:'request',billingPeriod:'month',price:{status:'known',amount:'0.001',currency:'EUR'},includedAllowance:'10000',overage:{status:'known',amount:'0.002',currency:'EUR'},notes:'Fictional usage meter.'}],notes:'Fictional list prices.'},addOns:[],custom:false,archived:false},
      ]},
      {id:randomUUID(),name:'Widget Platform',kind:'product',description:'Fictional hybrid platform.',capabilities:['Fixed workspace license','Metered storage'],documentationUrls:[],archived:false,plans:[
        {id:randomUUID(),name:'Combined',description:'Demo fixed-plus-usage plan.',features:['Recorded usage'],limits:[],pricing:{model:'hybrid',license:{basis:'fixed',unit:'',billingPeriod:'month',price:{status:'known',amount:'100',currency:'USD'}},meters:[{id:randomUUID(),name:'Storage',unit:'GB',billingPeriod:'month',price:{status:'known',amount:'0.10',currency:'USD'},includedAllowance:'100',overage:{status:'unknown'},notes:'Overage terms are deliberately unknown.'}],notes:'Fictional hybrid example.'},addOns:[{id:randomUUID(),name:'Onboarding workshop',description:'Fictional optional workshop.',pricing:{model:'license',license:{basis:'fixed',unit:'',billingPeriod:'one time',price:{status:'known',amount:'500',currency:'USD'}},notes:'Fictional fixed fee.'}}],custom:false,archived:false},
      ]},
      {id:randomUUID(),name:'Widget implementation workshop',kind:'service',description:'Fictional implementation and handoff service.',capabilities:['Evaluation planning','Operational handoff'],documentationUrls:[],archived:false,plans:[
        {id:randomUUID(),name:'Workshop',description:'Fictional service with no assumed pricing.',features:['Reviewed evaluation checklist'],limits:[],pricing:{model:'unspecified',notes:'Price and billing terms are deliberately not configured.'},addOns:[],custom:false,archived:false},
      ]},
    ],
  });
  await add('workspace_company_configurations',{body:configuration,created_by:userId,updated_by:userId});
  const companies=[
    ['ACME Inc','Manufacturing','in-progress','acme'],
    ['German Sandals GmbH','Retail','at-risk','german-sandals'],
    ['Fantastic Cola Inc','Food and beverage','won','fantastic-cola'],
    ['Paper Rocket Ltd','Logistics','upsell','paper-rocket'],
    ['Cloud Kittens Co','Software','renewal','cloud-kittens'],
    ['Boring Widgets LLC','Industrial equipment','draft','boring-widgets'],
    ['Rubber Duck Factory Ltd','Toys','lost','rubber-ducks'],
  ] as const;
  const accounts=companies.map(([name,industry,status,slug],index)=>accountSchema.parse({
    id:randomUUID(),name,industry,status,website:`https://${slug}.example.test`,emailDomains:[`${slug}.example.test`],
    notes:`Fictional demo company. ${name} is evaluating portable exports, clear ownership and retention controls. All contacts, commercial values and evidence are synthetic.`,
    executiveId:executive,territoryId:territory,competitorIds:[competitor],partnerIds:[partner],periodIds:[period],
    topics:[topics[index%topics.length]!.data.name],redFlags:status==='at-risk'?['Demo decision date needs confirmation']:[],
    annualRevenue:24000+index*12000,currency:index%2?'USD':'EUR',aliases:[],createdAt:stamp,updatedAt:stamp,
  }));
  for(const account of accounts)await add('accounts',{id:account.id,body:account,created_by:userId});
  const kinds=['discovery','demo','evaluation','handoff','adoption','renewal','general'] as const;
  const calls=accounts.flatMap((account,index)=>[true,false].map(completed=>engagementSchema.parse({
    id:randomUUID(),accountId:account.id,title:`${account.name}: ${completed?'recorded walkthrough':'next workshop'}`,
    kind:kinds[index%kinds.length],customKindId:kinds[index%kinds.length]==='general'?customKind:undefined,status:completed?'completed':'scheduled',date:demoDate(now,completed?-7-index:index+1),
    notes:`Fictional meeting. Confirm portable exports, retention limits and who owns the next action for ${account.name}.`,
    durationMinutes:completed?45:60,topicId:topics[index%topics.length]!.id,topic:topics[index%topics.length]!.data.name,topicVersion:1,
    attendees:[{name:'Demo customer engineer',email:`engineer@${companies[index]![3]}.example.test`},{name:'Demo field engineer',email:'engineer@example.test'}],
    createdAt:stamp,updatedAt:stamp,
  })));
  calls.push(engagementSchema.parse({id:randomUUID(),accountId:accounts[5]!.id,title:'Boring Widgets LLC: draft walkthrough plan',kind:'demo',status:'draft',date:'',notes:'Fictional unscheduled plan. This is not completed activity.',durationMinutes:0,createdAt:stamp,updatedAt:stamp}));
  for(const call of calls)await add('entries',{id:call.id,kind:'engagement',account_id:call.accountId,body:call,created_by:userId});
  const stages=['evaluation','proposal','won','discovery','open','discovery','lost'] as const;
  for(const [index,account]of accounts.entries()){
    const opportunity=opportunitySchema.parse({id:randomUUID(),accountId:account.id,name:`${account.name}: Widget Workbench`,stage:stages[index],customStageId:stages[index]==='open'?customStage:undefined,amount:12000+index*6000,currency:account.currency,closeDate:demoDate(now,30+index*7),nextStep:'Review the fictional evaluation checklist and confirm the next workshop.',createdAt:stamp,updatedAt:stamp});
    await add('entries',{id:opportunity.id,kind:'opportunity',account_id:account.id,body:opportunity,created_by:userId});
    for(const done of[false,true]){
      const task=taskSchema.parse({id:randomUUID(),accountId:account.id,title:`${done?'Capture':'Confirm'} ${account.name} evaluation criteria`,status:done?'done':'open',dueDate:demoDate(now,done?-2:index),createdAt:stamp,updatedAt:stamp});
      await add('entries',{id:task.id,kind:'task',account_id:account.id,body:task,created_by:userId});
    }
    const artifact=artifactSchema.parse({id:randomUUID(),accountId:account.id,title:`${account.name} evaluation outline`,content:`# Fictional evaluation outline\n\n${account.name} is a made-up company.\n\n- Validate portable exports.\n- Review retention controls.\n- Confirm the operational handoff.\n\nRecorded demo sample: no model or external source was contacted.`,provider:'Recorded demo sample',model:'offline-fixture',sourceIds:[`account:${account.id}`],createdAt:stamp,updatedAt:stamp});
    await add('entries',{id:artifact.id,kind:'artifact',account_id:account.id,body:artifact,created_by:userId});
    const call=calls[index*2]!;
    const demo=demoInputSchema.parse({id:randomUUID(),expectedVersion:0,name:`${account.name} portable export walkthrough`,environment:'Fictional sandbox',status:(['ready','draft','archived']as const)[index%3],url:`https://${companies[index]![3]}.example.test/demo`,notes:'Recorded fictional environment. Nothing is provisioned or contacted.',customer:{type:'existing',id:account.id},callId:call.id});
    await add('demo_records',{id:demo.id,account_id:account.id,call_id:call.id,name:demo.name,environment:demo.environment,status:demo.status,url:demo.url,notes:demo.notes,create_input:demo,created_by:userId});
  }
  await add('user_experiences',{user_id:userId,body:uiPreferencesSchema.parse({enableAllFeatures:true,onboarding:{step:3,completed:true},tour:{step:4,completed:true}})});
  await add('audit_events',{user_id:userId,action:'demo.created',metadata:{synthetic:true}});
  const context:DemoSeedContext={client,workspaceId,userId,now,stamp,today,revision,accounts,calls,topics,add,owned:(table,row)=>add(table,{user_id:userId,...row})};
  const workflows=await seedDemoWorkflows(context);
  await seedDemoSources(context,workflows);
  return context;
}
