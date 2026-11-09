import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import type {Page,Locator} from '@playwright/test';
import {expect} from '@playwright/test';
import {TestClient,testRepository,type testServer} from './server';
import type {mcpFixture} from './mcp';
import type {apiFixture} from './api';
import {navigation,type Page as AppPage} from '../../apps/web/src/navigation';

export const galleryDirectory=resolve('docs/ui-evidence/screenshots');
export interface UiCapture{id:string;title:string;page:string;file:string;kind:'view'|'dialog'|'panel';}
export async function galleryCapture(page:Page,items:UiCapture[],id:string,title:string,appPage:string,element?:Locator){
  if(items.some(item=>item.id===id))throw new Error(`Duplicate UI capture: ${id}`);
  await mkdir(galleryDirectory,{recursive:true});
  await page.evaluate(()=>document.fonts.ready);
  await expect(page.getByText(/^Loading(?: .+)?\.\.\.$/)).toHaveCount(0);
  await page.mouse.move(8,8);
  const file=`${String(items.length+1).padStart(3,'0')}-${id}.png`;
  if(element){
    await expect(element).toBeVisible();
    const height=await element.evaluate(node=>node.scrollHeight);
    if(height>950)await page.setViewportSize({width:1440,height:Math.min(height+160,2600)});
    await element.screenshot({path:join(galleryDirectory,file),animations:'disabled'});
    await page.setViewportSize({width:1440,height:1100});
  }else await page.screenshot({path:join(galleryDirectory,file),fullPage:true,animations:'disabled'});
  const kind=element?(await element.evaluate(node=>node.tagName.toLowerCase()))==='dialog'?'dialog':'panel':'view';
  items.push({id,title,page:appPage,file,kind});
  console.log(`Captured ${id}`);
}
export async function galleryNavigate(page:Page,appPage:AppPage){
  const entry=navigation.find(item=>item.id===appPage);if(!entry)throw new Error('Unknown gallery page.');
  const trigger=page.getByRole('button',{name:'Open navigation',exact:true});
  if(await trigger.isVisible())await trigger.click();
  if('section'in entry){
    const group=page.locator(`details[data-section="${entry.section}"]`);
    if(await group.getAttribute('open')===null)await group.locator('summary').click();
  }
  await page.getByRole('navigation',{name:'Main navigation'}).getByRole('button',{name:entry.label,exact:true}).click();
  await expect(page.getByRole('heading',{name:entry.label,exact:true})).toBeVisible();
  await expect(page.locator('[role="status"]').filter({hasText:/^Loading.*\.\.\.$/})).toHaveCount(0);
}
export async function galleryJob(client:TestClient,request:Record<string,unknown>,approve=false){
  const runId=randomUUID();
  const response=await client.request('/api/v1/jobs','POST',{runId,threadId:randomUUID(),connectorIds:[],...request});
  if(response.status!==202)throw new Error(`Synthetic gallery task was rejected (${response.status}): ${JSON.stringify(await response.json())}`);
  await expect.poll(async()=>{
    const job=(await(await client.request(`/api/v1/jobs/${runId}`)).json()).value;
    if(job.status==='waiting_approval'&&approve)await client.request(`/api/v1/jobs/${runId}/decisions`,'POST',{callId:job.approval.callId,approved:true});
    return job.status;
  },{timeout:15000}).toMatch(/completed|failed|cancelled/);
  const job=(await(await client.request(`/api/v1/jobs/${runId}`)).json()).value;
  if(job.status!=='completed')throw new Error(`Synthetic gallery task failed: ${job.error?.code}: ${job.error?.message}`);
  return job;
}
export async function seedGallery(backend:Awaited<ReturnType<typeof testServer>>,remote:Awaited<ReturnType<typeof mcpFixture>>,api:Awaited<ReturnType<typeof apiFixture>>){
  await mkdir(galleryDirectory,{recursive:true});
  const client=new TestClient(backend.origin);await client.login();
  const ids={account:randomUUID(),secondAccount:randomUUID(),call:randomUUID(),provider:randomUUID(),mcp:randomUUID(),nativeApi:randomUUID(),customApi:randomUUID(),calendar:randomUUID(),otherCalendar:randomUUID(),period:randomUUID(),question:randomUUID(),source:randomUUID(),brag:randomUUID(),goal:randomUUID()};
  const today=new Date().toISOString().slice(0,10);
  const monday=new Date(`${today}T00:00:00Z`);monday.setUTCDate(monday.getUTCDate()-(monday.getUTCDay()+6)%7);
  const currentMonday=monday.toISOString().slice(0,10);monday.setUTCDate(monday.getUTCDate()-7);
  const previousMonday=monday.toISOString().slice(0,10);
  async function post(path:string,body:unknown,status=201){
    const response=await client.request(`/api/v1${path}`,'POST',body);
    if(response.status!==status)throw new Error(`Gallery seed ${path} failed (${response.status}): ${JSON.stringify(await response.json())}`);
    return(await response.json()).value;
  }
  await post('/catalog/fiscal-years',{label:'FY Synthetic',start:`${today.slice(0,4)}-01-01`,carryForward:false});
  for(const [kind,data]of[
    ['territory',{name:'Synthetic North'}],
    ['executive',{name:'Synthetic account lead',email:'account-lead@example.test',active:true}],
    ['topic',{name:'Platform evaluation',description:'Synthetic platform requirements.'}],
    ['competitor',{name:'Synthetic alternative',category:'Platform',tier:2}],
    ['partner',{name:'Synthetic delivery partner',website:'https://partner.example.test'}],
  ]as const)await post('/catalog/records',{kind,data});
  const catalog=(await(await client.request('/api/v1/catalog')).json()).value;
  const catalogId=(kind:string)=>catalog.find((row:{kind:string})=>row.kind===kind)?.id;
  for(const [id,name,status]of[[ids.account,'Synthetic Meridian Labs','in-progress'],[ids.secondAccount,'Synthetic Harbor Systems','at-risk']]as const)await post('/workspace/mutations',{type:'save-account',id,name,industry:'Synthetic software',website:'https://customer.example.test',notes:'Synthetic evaluation: validate data portability, deployment controls and operational handoff.',status,annualRevenue:42000,currency:'EUR',topics:['Platform evaluation'],redFlags:status==='at-risk'?['Synthetic decision date needs confirmation']:[],aliases:[],emailDomains:['customer.example.test'],periodIds:catalog.filter((row:{kind:string})=>row.kind==='period').slice(0,1).map((row:{id:string})=>row.id),executiveId:catalogId('executive'),territoryId:catalogId('territory'),competitorIds:[catalogId('competitor')],partnerIds:[catalogId('partner')]},200);
  const callTopic=catalog.find((row:{kind:string})=>row.kind==='topic');
  await post('/workspace/mutations',{type:'save-engagement',id:ids.call,accountId:ids.account,title:'Synthetic technical discovery',kind:'discovery',status:'completed',date:previousMonday,notes:'Synthetic customer asked for a portable evaluation plan and a data-retention control.',durationMinutes:45,topicId:callTopic.id,topicVersion:callTopic.version},200);
  for(const [name,stage,currency,amount]of[['Synthetic platform evaluation','evaluation','EUR',24000],['Synthetic adoption expansion','proposal','USD',12000]]as const)await post('/workspace/mutations',{type:'save-opportunity',accountId:ids.account,name,stage,currency,amount,closeDate:today,nextStep:'Review the recorded synthetic evaluation evidence.'},200);
  await post('/workspace/mutations',{type:'save-task',accountId:ids.account,title:'Confirm synthetic evaluation success criteria',dueDate:today,status:'open'},200);
  await post('/workspace/mutations',{type:'save-task',title:'Review synthetic handoff checklist',dueDate:today,status:'done'},200);
  await client.request(`/api/v1/providers/${ids.provider}`,'PUT',{config:{id:ids.provider,label:'Synthetic research model',kind:'compatible',baseUrl:`${remote.url}/v1`,model:'fixture-model',keyMode:'none',toolsEnabled:true,maxOutputTokens:4096,reasoningEffort:'medium'}});
  const mcp={id:ids.mcp,label:'Synthetic source MCP',kind:'mcp',authMode:'none',url:`${remote.url}/mcp`,keyMode:'none',enabled:false,allowedTools:[] as string[]};
  await client.request(`/api/v1/connectors/${ids.mcp}`,'PUT',{config:mcp});await post(`/connectors/${ids.mcp}/discoveries`,{},200);
  await client.request(`/api/v1/connectors/${ids.mcp}`,'PUT',{config:{...mcp,enabled:true,allowedTools:['fixture_read','fixture_crm']}});
  const native={id:ids.nativeApi,label:'Synthetic Zendesk API',kind:'api',url:api.url,authMode:'none',keyMode:'none',enabled:false,allowedTools:[] as string[],api:{service:'zendesk',authentication:'none'}};
  await client.request(`/api/v1/connectors/${ids.nativeApi}`,'PUT',{config:native});await post(`/connectors/${ids.nativeApi}/discoveries`,{},200);
  await client.request(`/api/v1/connectors/${ids.nativeApi}`,'PUT',{config:{...native,enabled:true,allowedTools:['list_organization_tickets','search']}});
  const generic={id:ids.customApi,label:'Synthetic custom REST',kind:'api',url:api.url,authMode:'none',keyMode:'none',enabled:false,allowedTools:[] as string[],api:{service:'generic',authentication:'none',operations:[{name:'read_reference',description:'Read one synthetic reference.',method:'GET',path:'/reference',readOnly:true,inputSchema:{type:'object',properties:{query:{type:'string'}},required:['query'],additionalProperties:false},bindings:[{argument:'query',location:'query',key:'q'}]}]}};
  await client.request(`/api/v1/connectors/${ids.customApi}`,'PUT',{config:generic});await post(`/connectors/${ids.customApi}/discoveries`,{},200);
  await client.request(`/api/v1/connectors/${ids.customApi}`,'PUT',{config:{...generic,enabled:true,allowedTools:['read_reference']}});
  await post('/demos',{id:randomUUID(),expectedVersion:0,name:'Synthetic local walkthrough',environment:'Local sandbox',status:'draft',url:'',notes:'Manually recorded environment reference. No provisioning or validation.',customer:{type:'existing',id:ids.account},callId:ids.call});
  api.setReply({tickets:[{id:71,organization_id:4242,subject:'Synthetic deployment handoff question',status:'open',priority:'high',assignee_id:9,updated_at:`${today}T08:00:00Z`}]});
  const ticket=await client.request(`/api/v1/accounts/${ids.account}/ticket-source`,'PUT',{expectedVersion:0,profile:{connectorId:ids.nativeApi,toolName:'list_organization_tickets',organizationId:'4242',zendeskUrl:'https://support.example.test',lookupParameter:'organization_id',lookupMode:'number',extraArguments:{per_page:100},mapping:{recordsPath:'tickets',idPath:'id',organizationIdPath:'organization_id',subjectPath:'subject',statusPath:'status',priorityPath:'priority',assigneePath:'assignee_id',updatedAtPath:'updated_at'}}});
  const ticketSource=(await ticket.json()).value.source;
  await galleryJob(client,{workflow:'zendesk-tickets',accountId:ids.account,prompt:'Fetch synthetic ticket evidence.',ticketSource:{sourceId:ticketSource.id,expectedVersion:ticketSource.version}},true);
  const quote='Please send the technical evaluation plan and confirm the next workshop.';
  const feedbackQuote='The product needs a configurable data retention setting for the evaluation.';
  const transcripts=await post(`/calls/${ids.call}/transcripts`,{content:`Synthetic customer: ${quote}\nSynthetic customer: ${feedbackQuote}`,sourceType:'manual'});
  const transcriptId=transcripts[0].id;
  remote.setModelReply(JSON.stringify({items:[{title:'Synthetic evaluation follow-up',body:'Thank you for the synthetic technical discussion. We will share the evaluation plan and confirm the next workshop.',channel:'email',sourceQuote:quote,tasks:[{title:'Prepare the portable evaluation plan'},{title:'Confirm the next workshop'}]}]}));
  await galleryJob(client,{workflow:'followup-extract',providerId:ids.provider,accountId:ids.account,prompt:'Extract source-quoted follow-ups.',call:{callId:ids.call,transcriptId}});
  remote.setModelReply(JSON.stringify({items:[{type:'feature-request',title:'Configurable retention for evaluations',detail:'Synthetic customer requested an explicit retention setting.',sourceQuote:feedbackQuote}]}));
  await galleryJob(client,{workflow:'feedback-extract',providerId:ids.provider,accountId:ids.account,prompt:'Extract source-quoted product feedback.',call:{callId:ids.call,transcriptId}});
  remote.setModelReply('# Synthetic call preparation\n\n## Recorded objectives\nValidate portable export, retention controls and handoff ownership.\n\n## Questions to confirm\n- Which evaluation evidence is still missing?\n- Who owns the next technical workshop?');
  await galleryJob(client,{workflow:'call-prep',providerId:ids.provider,accountId:ids.account,prompt:'Prepare from saved synthetic CRM facts and transcript.',call:{callId:ids.call,transcriptId}});
  const document=await post('/documents',{accountId:ids.account,title:'Synthetic platform reference',path:'knowledge/synthetic-platform.md',kind:'knowledge',content:'# Synthetic platform reference\n\nThe synthetic product exports portable JSON records.\n\n## Evaluation checklist\n- Record source evidence.\n- Review retention settings.\n- Confirm operational ownership.'});
  const rfi=await post('/rfi/documents',{title:'Synthetic evaluation questionnaire',description:'Customer-scoped technical requirements.',accountId:ids.account});
  const rfiDocument=rfi.documents[0];
  const questions=await post('/rfi/questions',{documentId:rfiDocument.id,question:'Can the synthetic product export portable records?',category:'Data portability',answer:'',status:'unanswered'});
  const rfiQuestion=questions.questions[0];
  const sourceQuote='The synthetic product exports records as portable JSON files.';
  const evidence=await post('/rfi/sources',{documentId:rfiDocument.id,title:'Synthetic capability evidence',content:sourceQuote,url:'https://reference.example.test/data'});
  const rfiSource=evidence.sources[0];
  remote.setModelReply(JSON.stringify({answer:'The supplied synthetic reference documents portable JSON export.',citations:[{sourceId:rfiSource.id,quote:sourceQuote}]}));
  await galleryJob(client,{workflow:'rfi-answer',providerId:ids.provider,accountId:ids.account,prompt:'Answer from selected synthetic evidence.',rfi:{documentId:rfiDocument.id,questionId:rfiQuestion.id,sourceIds:[rfiSource.id]}});
  for(const [kind,id,data]of[
    ['period',ids.period,{label:'Synthetic completed review period',start:previousMonday,end:today}],
    ['question',ids.question,{prompt:'What outcome is supported by the recorded evidence?',order:0}],
    ['source',ids.source,{title:'Synthetic workshop evidence',content:'A synthetic customer workshop produced a documented evaluation plan and a reviewed operational handoff.',sourceType:'manual',url:''}],
    ['brag',ids.brag,{title:'Recorded synthetic evaluation workshop',description:'Prepared a synthetic workshop and captured its evaluation criteria. Attribution remains a user-reviewed record.',date:previousMonday,sourceType:'manual',sourceId:randomUUID(),evidenceUrl:'https://evidence.example.test/workshop',evidenceLabel:'Synthetic workshop reference'}],
    ['goal',ids.goal,{title:'Strengthen technical evaluation practice',description:'Use explicit evidence and clear operational handoffs.',targetDate:today,manualProgress:40,status:'active'}],
  ]as const)await post('/career/records',{id,kind,data});
  await post('/career/records',{kind:'contribution',data:{goalId:ids.goal,bragId:ids.brag,description:'Recorded synthetic workshop evidence',points:20,sourceDetached:false}});
  await post('/career/records',{kind:'answer',data:{periodId:ids.period,questionId:ids.question,content:'The saved synthetic evidence supports an evaluation plan and clear handoff responsibilities.',sourceIds:[ids.source]}});
  remote.setModelReply('The supplied synthetic evidence supports a documented evaluation plan and a reviewed operational handoff. This proposal remains uncommitted until explicitly reviewed.');
  await galleryJob(client,{workflow:'career-draft',providerId:ids.provider,prompt:'Draft a private synthetic reflection proposal.',career:{periodId:ids.period,questionId:ids.question,sourceIds:[ids.source]}});
  remote.setModelReply(JSON.stringify({weekOf:previousMonday,title:'Synthetic completed-week impact draft',bullets:Array.from({length:5},(_,index)=>({text:`Synthetic evidence-backed observation ${index+1}: documented evaluation planning and handoff work.`,sourceIds:[ids.brag]}))}));
  await galleryJob(client,{workflow:'weekly-impact',providerId:ids.provider,prompt:'Summarize private synthetic Brag evidence.',career:{sourceIds:[],weekOf:previousMonday}});
  await post('/memory',{purpose:'work',kind:'preference',accountId:ids.account,content:'Use concise technical updates for this synthetic customer.'});
  await post('/memory',{purpose:'career',kind:'fact',content:'Synthetic career evidence stays separate from customer-facing drafting.'});
  await post('/reminders',{title:'Prepare synthetic evaluation checklist',description:'Confirm the recorded success criteria before the workshop.',priority:'high',status:'open',dueDate:today});
  await post('/reminders',{title:'Review synthetic handoff notes',description:'Keep private planning separate from shared customer follow-ups.',priority:'medium',status:'open',dueDate:today});
  await post('/field-events',{title:'Synthetic technical workshop',kind:'workshop',start:previousMonday,end:previousMonday,location:'Synthetic demo room',attendees:5,accountIds:[ids.account],notes:'Synthetic evidence review.',outcomes:'Recorded evaluation questions and handoff responsibilities.'});
  remote.setModelReply('## Synthetic research summary\n\nThe saved customer context describes an evaluation plan and explicit handoff questions.\n\n[Open customer calls]('+backend.origin+'/?view=engagements&account='+ids.account+')\n\nThis is fictional fixture content, not a live vendor or customer claim.');
  const research=await galleryJob(client,{workflow:'research',providerId:ids.provider,accountId:ids.account,prompt:'Summarize the saved synthetic evaluation context.'});
  await post('/schedules',{name:'Synthetic daily context review',intervalMinutes:1440,enabled:false,request:research.request});
  await post('/workspace/mutations',{type:'save-artifact',accountId:ids.account,title:'Synthetic reviewed evaluation outline',content:'# Synthetic evaluation outline\n\n- Confirm data portability.\n- Review retention controls.\n- Agree the operational handoff.',provider:'Synthetic model',model:'fixture-model',sourceIds:[`account:${ids.account}`]},200);
  const repo=await testRepository(backend,client);
  for(const [id,provider,label,kind,url]of[[ids.calendar,'google','Synthetic Google calendar','calendar-google','https://www.googleapis.com'],[ids.otherCalendar,'outlook','Synthetic Outlook calendar','calendar-outlook','https://graph.microsoft.com']]as const){
    await repo.saveConfig('connector',{id,label,kind,url,keyMode:'none',authMode:'oauth',allowedTools:[],enabled:true});
    await repo.transaction(async db=>{
      await db.query('INSERT INTO calendar_connections(workspace_id,user_id,id,provider,label,is_connected,write_enabled) VALUES($1,$2,$3,$4,$5,true,true)',[client.workspaceId,repo.principal.user.id,id,provider,label]);
      await repo.saveSecretWith(db,id,'calendar-tokens',JSON.stringify({access_token:'synthetic-calendar-access-token',expires_at:Date.now()+3600000}));
      const event={sourceId:`synthetic-${provider}-meeting`,title:`Synthetic ${provider} evaluation meeting`,start:`${currentMonday}T10:00:00Z`,end:`${currentMonday}T10:45:00Z`,allDay:false,busy:true,status:'confirmed'};
      await db.query('INSERT INTO calendar_events(workspace_id,user_id,id,connection_id,source_id,body) VALUES($1,$2,$3,$4,$5,$6)',[client.workspaceId,repo.principal.user.id,randomUUID(),id,event.sourceId,event]);
    },true);
  }
  await repo.transaction(async db=>{
    for(const status of['completed','unknown'])await db.query('INSERT INTO calendar_actions(workspace_id,user_id,id,connection_id,status,body,provider_event_id,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,now()+interval \'10 minutes\')',[client.workspaceId,repo.principal.user.id,randomUUID(),ids.calendar,status,{connectionId:ids.calendar,title:`Synthetic ${status} focus block`,description:'Synthetic action history.',start:`${currentMonday}T14:00:00Z`,end:`${currentMonday}T14:45:00Z`,timezone:'UTC',conflicts:[]},status==='completed'?'synthetic-event-id':null]);
    const sourceId=randomUUID();
    await db.query("INSERT INTO release_sources(workspace_id,id,name,url,format,is_enabled,created_by) VALUES($1,$2,$3,$4,'json-feed',true,$5)",[client.workspaceId,sourceId,'Synthetic product feed','https://feed.example.test/releases.json',repo.principal.user.id]);
    await db.query("INSERT INTO product_releases(workspace_id,id,source_id,source_ref,body,metadata) VALUES($1,$2,$3,$4,$5,$6)",[client.workspaceId,randomUUID(),sourceId,'synthetic-release-1',{title:'Synthetic portable export release',url:'https://release.example.test/portable-export',summary:'Synthetic source excerpt: portable export is available for evaluation.',stage:'ga',publishedAt:`${today}T08:00:00Z`},{favorite:true,owner:'Synthetic product owner',contactUrl:'https://contact.example.test/support',notes:'Synthetic metadata only.'}]);
  },true);
  const profileId=randomUUID();
  await post('/discovery/profiles',{id:profileId,expectedVersion:0,name:'Synthetic private evidence source',purpose:'career-evidence',connectorId:ids.mcp,toolName:'fixture_read',mapping:{records:'records',id:'id',title:'title',content:'content',occurredAt:'occurredAt'},bindings:{},extraArguments:{}});
  remote.setToolReply(JSON.stringify({records:[{id:'synthetic-source-evidence',title:'Synthetic external evidence awaiting review',content:'A bounded synthetic source describes a documented workshop outcome. Import requires explicit review.',occurredAt:`${today}T08:00:00Z`}]}));
  await galleryJob(client,{workflow:'source-discover',prompt:'Read synthetic private evidence for review.',discovery:{profileId,expectedVersion:1,start:`${today}T00:00:00Z`,end:`${today}T23:59:59Z`}},true);
  await galleryJob(client,{workflow:'daily-brief',prompt:'Build a synthetic recorded morning review.',daily:{kind:'morning',date:today,timezone:'UTC',weekdaysOnly:false,dueHour:0,leave:[]}});
  await writeFile(resolve('docs/ui-evidence/capture-context.json'),JSON.stringify({appVersion:'0.2.0',fixtureDate:today,synthetic:true,liveTenantsAccessed:false,codeCommit:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()},null,2)+'\n');
  return{client,repo,ids,transcriptId,document,rfiDocument,rfiQuestion,rfiSource,quote,feedbackQuote,currentMonday,previousMonday,today};
}
