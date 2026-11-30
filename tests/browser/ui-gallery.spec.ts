import {writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import type {Route} from '@playwright/test';
import {test as base,expect} from './fixtures';
import {testServer,testRepository} from '../support/server';
import {apiFixture} from '../support/api';
import {mcpFixture} from '../support/mcp';
import {galleryCapture,galleryNavigate,galleryJob,seedGallery,type UiCapture} from '../support/ui-gallery';
import {navigation,type Page as AppPage} from '../../apps/web/src/navigation';
import {nativeFixture,seedNativeConnections} from '../support/native';
import {mailboxFixture,seedMailbox} from '../support/mailbox';
import {githubWorkFixture,seedGitHubWork} from '../support/github-work';
import {invitationFixture,seedInvitation} from '../support/calendar-responses';
import {slackChatFixture,seedSlackSource,teamsChatFixture,seedTeamsSource} from '../support/chat';
import {gongFixture,seedGong} from '../support/gong';
import {incidentFixture,seedIncident} from '../support/incidents';
import {preparationFixture,seedPreparation} from '../support/preparation';
import {commercialFixture,seedCommercialHistory} from '../support/commercial-history';

const test=base.extend({
  backend:async({browserName},use)=>{
    if(browserName!=='chromium')throw new Error('UI evidence uses isolated Chromium.');
    const backend=await testServer({
      OFE_OIDC_ISSUER:'https://identity.example.test',OFE_OIDC_CLIENT_ID:'synthetic-ui-client',
      OFE_GOOGLE_CLIENT_ID:'synthetic-google-client',OFE_GOOGLE_CLIENT_SECRET:'synthetic-google-secret',
      OFE_MICROSOFT_CLIENT_ID:'synthetic-outlook-client',OFE_MICROSOFT_CLIENT_SECRET:'synthetic-outlook-secret',
    });
    try{await use(backend);}finally{await backend.close();}
  },
  remote:async({browserName},use)=>{
    if(browserName!=='chromium')throw new Error('UI evidence uses synthetic transports.');
    const remote=await mcpFixture({includeCrm:true});try{await use(remote);}finally{await remote.close();}
  },
});
test.skip(process.env.OFE_CAPTURE_UI_GALLERY!=='1','Opt-in documentation capture; no real user profile or tenant.');

test('captures every app destination and significant workflow/configuration surface',async({page,backend,remote,api,browser})=>{
  test.setTimeout(300000);
  page.setDefaultTimeout(15000);
  const items:UiCapture[]=[];const errors:string[]=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.setViewportSize({width:1440,height:1100});await page.emulateMedia({colorScheme:'light',reducedMotion:'reduce'});
  const capture=(id:string,title:string,appPage:string,element?:ReturnType<typeof page.locator>)=>galleryCapture(page,items,id,title,appPage,element);
  const go=(id:AppPage)=>galleryNavigate(page,id);
  const dialog=()=>page.getByRole('dialog');
  const close=async()=>{await dialog().getByRole('button',{name:'Close dialog',exact:true}).click();await expect(dialog()).toHaveCount(0);};
  const panel=(name:string)=>page.locator('section.panel').filter({has:page.getByRole('heading',{name,exact:true})});
  const previousFetch=globalThis.fetch;
  const monday=new Date();monday.setUTCDate(monday.getUTCDate()-(monday.getUTCDay()+6)%7);
  const week=monday.toISOString().slice(0,10);
  const externalRequests:string[]=[];
  const browserExternalRequests:string[]=[];
  const allowOnlyLoopback=async(route:Route)=>{
    const url=new URL(route.request().url());
    if(['127.0.0.1','localhost','[::1]'].includes(url.hostname)){await route.continue();return;}
    browserExternalRequests.push(`${url.origin}${url.pathname}`);
    await route.abort('blockedbyclient');
  };
  await page.context().route('**/*',allowOnlyLoopback);
  globalThis.fetch=async(input,init)=>{
    const url=new URL(typeof input==='string'?input:input instanceof URL?input.toString():input.url);
    if(['127.0.0.1','localhost','[::1]'].includes(url.hostname))return previousFetch(input,init);
    externalRequests.push(`${url.origin}${url.pathname}`);
    if(url.hostname==='www.googleapis.com'&&url.pathname==='/calendar/v3/calendars/primary/events'&&(!init?.method||init.method==='GET'))return new Response(JSON.stringify({items:[{id:'synthetic-google-meeting',summary:'Synthetic google evaluation meeting',start:{dateTime:`${week}T10:00:00Z`},end:{dateTime:`${week}T10:45:00Z`},status:'confirmed'}]}),{headers:{'Content-Type':'application/json'}});
    if(url.hostname==='graph.microsoft.com'&&url.pathname==='/v1.0/me/calendarView'&&(!init?.method||init.method==='GET'))return new Response(JSON.stringify({value:[{id:'synthetic-outlook-meeting',subject:'Synthetic outlook evaluation meeting',start:{dateTime:`${week}T10:00:00Z`},end:{dateTime:`${week}T10:45:00Z`},showAs:'busy',isAllDay:false}]}),{headers:{'Content-Type':'application/json'}});
    throw new Error('UI evidence forbids live external network access.');
  };
  try{
    const seed=await seedGallery(backend,remote,api);const{client,ids}=seed;
    await page.goto(backend.origin);await expect(page.getByRole('heading',{name:'Sign in to your workspace'})).toBeVisible();
    await capture('sign-in','Password sign-in and optional SSO entry','authentication');
    await page.getByLabel('Email',{exact:true}).fill('not-a-user@example.test');await page.getByLabel('Password',{exact:true}).fill('Synthetic-invalid-password!');await page.getByRole('button',{name:'Sign in',exact:true}).click();
    await expect(page.getByRole('alert')).toContainText('Invalid email or password');
    await capture('sign-in-error','Safe authentication error and retry','authentication');
    await page.getByLabel('Email',{exact:true}).fill('owner@example.test');await page.getByLabel('Password',{exact:true}).fill(backend.ownerPassword);await page.getByRole('button',{name:'Sign in',exact:true}).click();
    await expect(page.getByRole('heading',{name:'Overview',exact:true})).toBeVisible();
    await capture('overview','Overview metrics, next steps and playbooks','overview');
    await go('accounts');await page.locator('button.account-row').filter({hasText:'Synthetic Meridian Labs'}).click();
    await capture('accounts','Customer registry, fiscal scope and saved account context','accounts');
    await page.getByRole('button',{name:'Edit Synthetic Meridian Labs',exact:true}).click();
    await capture('account-editor','Customer fields, catalog assignments, risks, aliases and domains','accounts',dialog());await close();
    await page.getByRole('button',{name:'More account actions',exact:true}).click();await page.getByRole('button',{name:'Enrich from CRM',exact:true}).click();
    await capture('crm-lookup','Structured API/MCP account lookup and observed-field mapping','accounts',dialog());
    await dialog().getByRole('combobox',{name:'CRM connection',exact:true}).selectOption(ids.mcp);
    await dialog().getByRole('combobox',{name:'Allowed account lookup tool',exact:true}).selectOption('fixture_crm');
    await dialog().getByLabel('Lookup parameter name').fill('accountName');
    await dialog().locator('summary').click();await dialog().getByLabel('Records path (blank for the root)',{exact:true}).fill('records');
    await dialog().getByRole('button',{name:'Preview CRM enrichment',exact:true}).click();
    const approval=page.getByRole('dialog',{name:'Approve this external tool call?'});
    await expect(approval).toBeVisible();await capture('mcp-approval','Exact MCP tool identity and argument approval','runs',approval);
    await approval.getByRole('button',{name:'Approve this call',exact:true}).click();
    await expect(approval).toBeHidden();
    await expect(page.getByRole('heading',{name:'Observed account candidates'})).toBeVisible();
    await capture('crm-review','Observed CRM candidate review before applying shared fields','accounts',dialog());await close();
    await go('pipeline');await capture('pipeline','Opportunity stages, next decisions and original currencies','pipeline');
    await page.getByRole('button',{name:'Add opportunity',exact:true}).first().click();await capture('opportunity-editor','Opportunity value, currency, stage and next action form','pipeline',dialog());await close();
    await go('engagements');await capture('engagements','Recorded calls and draft/scheduled/completed state','engagements');
    await page.getByRole('button',{name:'Edit Synthetic technical discovery',exact:true}).click();await capture('call-editor','Call metadata, state, date and document bindings','engagements',dialog());await close();
    await page.getByRole('button',{name:'Transcripts, prep and extraction',exact:true}).click();await capture('call-workspace','Call transcript selection, preparation and extraction actions','engagements',dialog());
    await dialog().getByText('Inspect original transcript',{exact:true}).click();await dialog().getByText('Add or upload a transcript',{exact:true}).click();
    await capture('transcripts','Bound transcript inspection and manual/file ingestion','engagements',dialog());await close();
    await go('demos');await expect(page.getByRole('heading',{name:'Synthetic local walkthrough',exact:true})).toBeVisible();await capture('demos','Manual environment registry with customer and call links','demos');
    await page.getByRole('button',{name:'Add demo',exact:true}).click();await capture('demo-editor','Manual demo fields and draft-reference creation controls','demos',dialog());await close();
    await go('tickets');await expect(page.getByRole('table')).toBeVisible();await capture('tickets','Saved organization-scoped Zendesk ticket evidence and filters','tickets');
    await page.locator('details.ticket-source > summary').click();await capture('ticket-mapping','Saved API/MCP ticket source, organization identity and field paths','tickets',panel('Zendesk source'));
    await page.locator('details.ticket-source > summary').click();
    await page.getByRole('button',{name:'Fetch Zendesk tickets',exact:true}).click();await expect(approval).toBeVisible();await capture('api-approval','Actual API method, credential-free URL and exact request approval','tickets',approval);
    await approval.getByRole('button',{name:'Deny and stop',exact:true}).click();await expect(page.getByRole('button',{name:'Fetch Zendesk tickets',exact:true})).toBeEnabled();
    await go('tasks');await capture('next-steps','Shared customer-linked and general next steps','tasks');
    await page.getByRole('button',{name:'Add next step',exact:true}).first().click();await capture('next-step-editor','Task ownership scope and optional due date','tasks',dialog());await close();
    await go('followups');await expect(page.getByRole('heading',{name:'Synthetic evaluation follow-up',exact:true})).toBeVisible();await capture('follow-ups','Source-grounded follow-up drafts, lifecycle and task checklists','followups');
    await page.getByText('Original source evidence',{exact:true}).first().click();await capture('follow-up-evidence','Verbatim original grounding and source identity','followups');
    await page.getByRole('button',{name:'Review / update',exact:true}).first().click();await capture('follow-up-review','Manual content/channel/status/checklist review without sending','followups',dialog());await close();
    await go('feedback');await expect(page.getByRole('heading',{name:'Configurable retention for evaluations',exact:true})).toBeVisible();await capture('feedback','Quoted product feedback with manual review/link/resolution state','feedback');
    await go('drafts');await capture('drafts','Saved playbook output and human review/export actions','drafts');
    await page.getByRole('button',{name:'Edit Synthetic reviewed evaluation outline',exact:true}).click();await capture('draft-editor','Saved draft text editing without outbound effects','drafts',dialog());await close();
    await go('vault');await expect(page.getByRole('button',{name:'Synthetic platform reference',exact:false})).toBeVisible();
    await capture('vault','Server Note Vault, Markdown preview and explicit synchronization','vault');
    await page.getByRole('button',{name:'Add Markdown document',exact:true}).click();await capture('vault-editor','Relative Markdown path, customer/type bindings and projection','vault',dialog());await close();
    await go('rfi');await expect(page.getByRole('heading',{name:'Can the synthetic product export portable records?',exact:true})).toBeVisible();await capture('rfi','Customer/shared questionnaire, selected sources and answer proposal','rfi');
    await page.getByRole('button',{name:'Add RFI workspace',exact:true}).click();await capture('rfi-workspace-editor','RFI workspace scope and description','rfi',dialog());await close();
    await page.getByRole('button',{name:'Add question',exact:true}).click();await capture('rfi-question-editor','Question, category, saved answer and review state','rfi',dialog());await close();
    await page.getByRole('button',{name:'Add text evidence',exact:true}).click();await capture('rfi-evidence-editor','Explicit source text and evidence URL','rfi',dialog());await close();
    await capture('rfi-import','Questionnaire/evidence formats and parser limits','rfi',panel('Import questionnaire or evidence'));
    await page.getByRole('button',{name:'Review cited answer',exact:true}).click();await capture('rfi-review','Cited answer review and explicit application','rfi',dialog());await close();
    await go('career');await expect(page.getByRole('heading',{name:'What outcome is supported by the recorded evidence?',exact:true})).toBeVisible();await capture('career-reflections','Private period/question workspace and saved answer','career');
    await page.getByRole('button',{name:'Add period',exact:true}).click();await capture('career-period','Private review period editor','career',dialog());await close();
    await page.getByRole('button',{name:'Add question',exact:true}).click();await capture('career-question','Private reflection question editor','career',dialog());await close();
    await page.getByRole('button',{name:'Review proposal',exact:true}).click();await capture('career-review','Uncommitted reflection proposal and reviewed apply/discard','career',dialog());await close();
    await page.getByRole('button',{name:'Evidence',exact:true}).click();await capture('career-evidence','Private selected evidence library','career');
    await page.getByRole('button',{name:'Add private evidence',exact:true}).click();await capture('career-evidence-editor','Private evidence text and source URL form','career',dialog());await close();
    await page.getByRole('button',{name:'Brag',exact:true}).click();await capture('career-impact','Evidence-backed impact ledger and recorded-work capture','career');
    await page.getByRole('button',{name:'Add Brag entry',exact:true}).click();await capture('career-impact-editor','Manual impact outcome, date and evidence binding','career',dialog());await close();
    await page.getByRole('button',{name:'Goals',exact:true}).click();await capture('career-goals','Promotion goals and explicit progress contributions','career');
    await page.getByRole('button',{name:'Add promotion goal',exact:true}).click();await capture('career-goal-editor','Promotion goal, dates, status and manual progress override','career',dialog());await close();
    await page.getByRole('button',{name:'Add explicit evidence contribution',exact:true}).click();await capture('career-contribution','Explicit goal/evidence association and progress points','career',dialog());await close();
    await page.getByRole('button',{name:'Weekly',exact:true}).click();await capture('career-weekly','Validated completed-week private impact draft','career');
    await go('memory');await expect(page.getByText('Use concise technical updates for this synthetic customer.',{exact:false})).toBeVisible();await capture('memory-work','Private work/customer memory and retention indicators','memory');
    await page.getByRole('button',{name:'Add explicit memory',exact:true}).click();await capture('memory-editor','Explicit fact/preference and customer/purpose scope','memory',dialog());await close();
    await page.getByRole('button',{name:'Forget memory',exact:true}).first().click();await capture('memory-forget','Source suppression confirmation without source deletion','memory',dialog());await close();
    await page.getByRole('combobox',{name:'Memory purpose',exact:true}).selectOption('career');await expect(page.getByText('Synthetic career evidence stays separate from customer-facing drafting.',{exact:false})).toBeVisible();await capture('memory-career','Separated private career memory','memory');
    await go('releases');await expect(page.getByRole('heading',{name:'Synthetic portable export release',exact:true})).toBeVisible();await capture('release-radar','Configured feed cache, source summaries and favorites','releases');
    await page.getByRole('button',{name:'Add release feed',exact:true}).click();await capture('release-feed-editor','Organization-neutral JSON/RSS/Atom source form','releases',dialog());await close();
    await go('reminders');await expect(page.getByRole('heading',{name:'Prepare synthetic evaluation checklist',exact:true})).toBeVisible();await capture('reminders','Private priorities, due dates, snooze, order and history','reminders');
    await page.getByRole('button',{name:'Add private reminder',exact:true}).click();await capture('reminder-editor','Reminder content, priority, lifecycle and due date','reminders',dialog());await close();
    await capture('schedules','Durable interval schedules with run/pause/delete controls','reminders',panel('Persisted task schedules'));
    await page.getByRole('button',{name:'Schedule an existing workflow',exact:true}).click();await capture('schedule-editor','Previously admitted workflow and interval configuration','reminders',dialog());await close();
    await go('week');await page.getByLabel('Week starts',{exact:true}).fill(seed.currentMonday);await page.getByLabel('IANA timezone',{exact:true}).fill('UTC');await page.getByRole('button',{name:'Load cached week',exact:true}).click();
    await expect(page.getByRole('heading',{name:'Meetings and availability'})).toBeVisible();await capture('work-week','Private Google/Outlook event cache and deterministic focus suggestions','week');
    await page.getByRole('button',{name:'Add Google / Outlook calendar',exact:true}).click();await capture('calendar-connection','Calendar provider and separately requested write scope','week',dialog());await close();
    await page.getByRole('button',{name:'Preview self-only block',exact:true}).first().click();await capture('calendar-block-editor','Self-only focus block title, calendar and description','week',dialog());
    await dialog().getByRole('combobox',{name:'Writable calendar',exact:true}).selectOption(ids.calendar);await dialog().getByRole('button',{name:'Check conflicts and preview',exact:true}).click();
    await expect(page.getByRole('dialog',{name:'Confirm this calendar write?',exact:true})).toBeVisible();await capture('calendar-confirmation','Persisted single-use calendar write confirmation and zoned/UTC details','week',dialog());await close();
    await page.getByRole('button',{name:'Reconcile after checking provider',exact:true}).first().click();await capture('calendar-reconciliation','Uncertain external write reconciliation without retrying','week',dialog());await close();
    await go('events');await expect(page.getByRole('heading',{name:'Synthetic technical workshop',exact:true})).toBeVisible();await capture('events','Recorded field events, customer associations and outcomes','events');
    await page.getByRole('button',{name:'Add field event',exact:true}).click();await capture('event-editor','Event dates, category, attendees, customer scope and outcomes','events',dialog());await close();
    await page.getByRole('button',{name:'Recorded-work analytics',exact:true}).click();await page.getByRole('button',{name:'Calculate recorded-work metrics',exact:true}).click();await expect(page.getByRole('heading',{name:'Pipeline by currency'})).toBeVisible();await capture('analytics','Period/customer reporting with separate-currency pipeline and source coverage','events');
    await go('assistant');await page.getByRole('button',{name:'Summarize the saved synthetic evaluation context.',exact:false}).first().click();await capture('chat','Private saved research conversation, source controls and workflow links','assistant');
    await go('cfp');await capture('cfp-criteria','Explicit private speaking criteria and approved-source selection','cfp');
    const sourceQuote='Synthetic Platform Forum welcomes architecture sessions. Applications close 2027-01-31.';
    remote.setToolReply(`${sourceQuote} https://events.example.test/forum/cfp`);
    remote.setModelReply(JSON.stringify({findings:[{eventName:'Synthetic Platform Forum',cfpUrl:'https://events.example.test/forum/cfp',deadlineText:'2027-01-31',relevance:'Matches explicitly supplied platform interests.',pitchIdea:'A proposed evidence-led architecture workshop.',sourceQuote}],coverage:'One explicitly approved synthetic source; not an exhaustive event search.'}));
    await galleryJob(client,{workflow:'cfp-research',providerId:ids.provider,connectorIds:[ids.mcp],prompt:'Find synthetic CFPs.',cfp:{topics:'Platform architecture',background:'Synthetic workshop experience',region:'Remote',formats:'Talks and workshops'}},true);
    await go('overview');await go('cfp');await expect(page.getByRole('heading',{name:'Synthetic Platform Forum',exact:true})).toBeVisible();await capture('cfp-report','Source-checked private CFP report with observed links, quotes and coverage','cfp');
    await go('runs');await expect(page.locator('article.panel').first()).toBeVisible();await capture('server-tasks','Durable private task history, progress, errors and result references','runs');
    await go('settings');await capture('appearance-light','Light appearance, saved/system controls and shared settings context','settings',panel('Appearance'));
    await page.getByRole('switch',{name:'Dark mode',exact:true}).check();await capture('appearance-dark','Settings-only dark-mode switch and semantic palette','settings',panel('Appearance'));
    await go('overview');await capture('overview-dark','Complete dark-mode application shell and overview','overview');
    for(const group of await page.locator('details[data-section]').all())if(await group.getAttribute('open')!==null)await group.locator('summary').click();
    await capture('navigation-collapsed','Collapsible customer, product, work, event and meta groups with pinned Chat','overview');
    await go('settings');
    await page.getByRole('switch',{name:'Dark mode',exact:true}).uncheck();
    await capture('catalogs','Shared customer catalogs and complete fiscal hierarchy','settings',panel('Customer catalogs and fiscal periods'));
    await page.getByRole('button',{name:'Add fiscal year',exact:true}).click();await capture('fiscal-year-editor','Fiscal year creation and explicit active-account carry-forward','settings',dialog());await close();
    for(const kind of['executive','territory','competitor','partner']){
      await page.getByRole('combobox',{name:'Catalog type',exact:true}).selectOption(kind);
      await page.getByRole('button',{name:'Add catalog item',exact:true}).click();await capture(`catalog-${kind}`,`Configurable ${kind} metadata`,'settings',dialog());await close();
    }
    await page.getByRole('button',{name:'Add call topic',exact:true}).click();await capture('catalog-topic','Workspace-managed call topics with ordering, retirement and historical identity','settings',dialog());await close();
    await capture('ai-customization','Private model tiers, workflow wording, run budgets and memory retention','settings',panel('AI customization and memory retention'));
    await page.getByRole('button',{name:'Check server connection',exact:true}).click();await expect(page.getByText('Server and database are responding.',{exact:true})).toBeVisible();await capture('operations','Client/server health and source-safe diagnostic download controls','settings',panel('Client and server operations'));
    await capture('invitations','Workspace invitation roles and single-use account admission','settings',panel('Invite a workspace member'));
    await capture('api-options','Native API choices and configurable REST beside MCP','settings',panel('API integrations / API-first routing'));
    await capture('providers','Saved provider availability and model discovery controls','settings',panel('Model providers'));
    for(const [kind,title]of[['openai','OpenAI'],['anthropic','Anthropic'],['gemini','Gemini'],['compatible','OpenAI-compatible']]as const){
      await page.getByRole('button',{name:'Add provider',exact:true}).click();await dialog().getByRole('combobox',{name:'Provider protocol',exact:true}).selectOption(kind);await capture(`provider-${kind}`,`${title} endpoint, key and model/reasoning controls`,'settings',dialog());await close();
    }
    await page.getByRole('button',{name:'Test and list models',exact:true}).click();await expect(page.getByRole('dialog',{name:'Available models: Synthetic research model',exact:true})).toBeVisible();await capture('model-list','Models returned by the configured endpoint','settings',dialog());await close();
    await page.getByRole('button',{name:'Add connector',exact:true}).click();await capture('mcp-editor','Trusted MCP endpoint and credential source editor','settings',dialog());
    await dialog().getByRole('combobox',{name:'Authentication',exact:true}).selectOption('oauth');await capture('mcp-oauth','Registered OAuth client, issuer and scopes without ambient sign-in','settings',dialog());await close();
    const mcpCard=page.locator('article.configuration-card').filter({hasText:'Synthetic source MCP'});
    await mcpCard.getByRole('button',{name:'Discover and allow tools',exact:true}).click();await capture('tool-selection','Live discovered schemas, permission hints and explicit tool grants','settings',dialog());await close();
    for(const service of['Slack','GitHub','Zendesk']){
      await page.getByRole('button',{name:`Connect ${service} API`,exact:true}).click();await capture(`api-${service.toLowerCase()}`,`${service} native API authentication and operation-review setup`,'settings',dialog());await close();
    }
    await page.getByRole('button',{name:'Add REST API',exact:true}).click();await capture('api-generic','Reviewed non-executable JSON REST operation definitions','settings',dialog());await close();
    await mcpCard.getByRole('button',{name:'API-first pairings',exact:true}).click();await capture('api-routing','Per-operation API preference, variant selectors and observed-field mappings','settings',dialog());await close();
    await capture('connectors','API/MCP coexistence, credential availability and explicit enablement','settings',panel('External connectors'));
    await capture('core-export','Core JSON export boundary versus full server backup','settings',panel('Core workspace export'));
    const invitation=await client.request('/api/v1/invitations','POST',{email:'gallery-invite@example.test',role:'viewer'});
    const inviteUrl=(await invitation.json()).value.url;
    const anonymous=await browser.newContext({viewport:{width:1440,height:1100},colorScheme:'light'});
    try{
      await anonymous.route('**/*',allowOnlyLoopback);
      const signup=await anonymous.newPage();signup.on('pageerror',error=>errors.push(error.message));await signup.goto(inviteUrl);await expect(signup.getByRole('heading',{name:'Accept your invitation'})).toBeVisible();
      await galleryCapture(signup,items,'invitation-acceptance','Invitation-only account creation with password and optional SSO','authentication');
      await signup.getByLabel('Your display name',{exact:true}).fill('Synthetic read-only reviewer');
      await signup.getByLabel('Password',{exact:true}).fill('Synthetic-invited-password-42!');
      await signup.getByRole('button',{name:'Create invited account',exact:true}).click();
      await expect(signup.getByRole('heading',{name:'Overview',exact:true})).toBeVisible();
      await galleryNavigate(signup,'demos');await expect(signup.getByRole('button',{name:'Add demo',exact:true})).toBeDisabled();
      await expect(signup.getByRole('heading',{name:'Synthetic local walkthrough',exact:true})).toBeVisible();
      await galleryCapture(signup,items,'reader-role','Shared demo visibility with read-only controls for a viewer','demos');
      await galleryNavigate(signup,'career');await expect(signup.getByText('Add a review period and question to start a reflection.',{exact:true})).toBeVisible();
      await galleryCapture(signup,items,'private-owner-boundary','Private career data is not visible to a different workspace user','career');
    }finally{await anonymous.close();}
    await go('discovery');await expect(page.getByRole('heading',{name:'Synthetic external evidence awaiting review',exact:true})).toBeVisible();await capture('source-discovery','Original source evidence, private suggestions and explicit domain review','discovery');
    await page.getByRole('button',{name:'Review source mapping',exact:true}).click();await capture('source-profile','Pinned source-purpose mapping and derived arguments','discovery',dialog());await close();
    await go('daily');await expect(page.getByLabel('Saved daily history')).toBeVisible();await capture('daily-priorities','Deterministic recorded priorities, explanations and private history','daily');
    await page.getByText('Configure weekday/leave-aware automatic daily admission',{exact:true}).click();await capture('daily-scheduling','Weekday/leave-aware daily schedule admission','daily');
    await go('career');await page.getByRole('button',{name:'Load private file history',exact:true}).click();await capture('career-files','Private Markdown projection, external-write conflict state and history','career');
    await page.getByRole('button',{name:'Weekly',exact:true}).click();await capture('career-catch-up','Completed-week private catch-up with bounded retries and Markdown artifacts','career');
    await go('settings');await capture('personal-navigation','Owner-private navigation, shortcuts and setup controls','settings',panel('Your role, navigation, keyboard and onboarding'));
    await page.getByRole('button',{name:'Resume guided setup',exact:true}).click();await capture('guided-setup','Real role/provider/source setup without seeded production records','settings',dialog());await close();
    await page.getByRole('button',{name:'Replay product tour',exact:true}).click();await capture('product-tour','Replayable anchored product walkthrough','overview',dialog());await close();
    await page.getByRole('button',{name:'Open notification center',exact:true}).click();await capture('notification-center','Owner-private durable notifications and grouped error history','overview',dialog());await close();
    await page.getByRole('button',{name:'App help / bug report',exact:true}).click();await capture('app-help','Committed independent app help and source-safe support cards','overview',dialog());await close();
    await page.goto('about:blank');
    const native=await nativeFixture();
    try{
      const nativeIds=await seedNativeConnections(client,native);
      const lookup=await galleryJob(client,{workflow:'native-source',accountId:nativeIds.accountId,prompt:'Verify a synthetic native customer.',native:{purpose:'crm-lookup',connectorId:nativeIds.salesforceId,teamAction:'inspect'}},true);
      await client.request(`/api/v1/crm/proposals/${lookup.result.native.proposalId}/reviews`,'POST',{action:'apply',candidateId:native.account});
      await client.request('/api/v1/state');
      await galleryJob(client,{workflow:'native-source',accountId:nativeIds.accountId,prompt:'Preview an observed native self role.',native:{purpose:'crm-team',connectorId:nativeIds.salesforceId,teamAction:'assign',role:'Synthetic partner'}},true);
      let action=(await(await client.request(`/api/v1/native-actions?accountId=${nativeIds.accountId}`)).json()).value[0];
      await page.goto(backend.origin);await go('accounts');await page.locator('button.account-row').filter({hasText:'Synthetic native customer'}).click();await page.getByRole('button',{name:'More account actions',exact:true}).click();await page.getByRole('button',{name:'Enrich from CRM',exact:true}).click();
      await page.getByRole('button',{name:'Review exact native action',exact:true}).click();const exact=page.getByRole('dialog',{name:'Confirm this exact native action',exact:true});
      await capture('native-account-team-confirmation','Observed native self/role and exact immutable account-team request','accounts',exact);await exact.getByRole('button',{name:'Close dialog',exact:true}).click();await close();
      await page.goto('about:blank');await galleryJob(client,{workflow:'native-action',accountId:nativeIds.accountId,prompt:'Confirm the exact synthetic native role.',nativeAction:{id:action.id,expectedVersion:action.version,confirmed:true}},true);
      await page.goto(backend.origin);await go('accounts');await page.locator('button.account-row').filter({hasText:'Synthetic native customer'}).click();await page.getByRole('button',{name:'More account actions',exact:true}).click();await page.getByRole('button',{name:'Enrich from CRM',exact:true}).click();
      await expect(page.getByText(/completed \/ version/)).toBeVisible();await capture('native-account-team-history','Native-confirmed self membership and owner-private outcome history','accounts',dialog());await close();
      action=(await(await client.request(`/api/v1/native-actions?accountId=${nativeIds.accountId}`)).json()).value[0];expect(action.status).toBe('completed');
      await go('settings');await page.getByRole('button',{name:'Connect Salesforce API',exact:true}).click();await capture('api-salesforce','Instance/version configuration without private organization or role defaults','settings',dialog());await close();
    }finally{await native.close();}
    await page.goto('about:blank');
    const mailbox=mailboxFixture('outlook');
    try{
      const mailboxIds=await seedMailbox(backend,client,'outlook');
      mailbox.setMessages([mailbox.message('synthetic-gallery-inbox','Please share the synthetic evaluation plan and confirm its checklist.')]);
      await galleryJob(client,{workflow:'mailbox-scan',prompt:'Read a bounded original synthetic native inbox.',mailbox:{connectionId:mailboxIds.connectionId,expectedVersion:1}});
      const message=(await(await client.request('/api/v1/mailboxes')).json()).value.messages[0];
      await page.goto(backend.origin);await go('discovery');await expect(page.getByRole('heading',{name:'Synthetic original customer request',exact:true})).toBeVisible();
      await capture('native-inbox-review','Native self/sender/customer proof with original private mailbox review choices','discovery');
      await page.getByRole('button',{name:'Edit bounded mailbox policy',exact:true}).click();await capture('native-mailbox-policy','Explicit native read cadence, copy-safe scope, triage and reply controls','discovery',dialog());await close();
      await page.goto('about:blank');await client.request(`/api/v1/mailboxes/messages/${message.id}/reviews`,'POST',{expectedVersion:message.version,action:'followup',accountId:mailboxIds.accountId});
      let followup=(await(await client.request('/api/v1/follow-ups')).json()).value.find((row:{accountId:string})=>row.accountId===mailboxIds.accountId);
      followup=(await(await client.request(`/api/v1/follow-ups/${followup.id}`,'PATCH',{expectedVersion:followup.version,title:followup.title,body:'Here is the explicitly reviewed synthetic evaluation plan.',status:'pending',channel:'email',tasks:[]})).json()).value.find((row:{accountId:string})=>row.accountId===mailboxIds.accountId);
      const preview=(await(await client.request('/api/v1/mailbox-drafts','POST',{connectionId:mailboxIds.connectionId,followupId:followup.id,expectedFollowupVersion:followup.version,to:['requester@customer.example.test'],subject:followup.title,body:followup.body})).json()).value[0];
      await page.goto(backend.origin);await go('followups');await page.getByText('Reviewed native mailbox drafts / never send mail',{exact:true}).click();await page.getByRole('button',{name:'Review exact mailbox draft confirmation',exact:true}).click();
      const exact=page.getByRole('dialog',{name:'Create this mailbox draft without sending?',exact:true});await capture('native-mailbox-draft-confirmation','Exact owned mailbox, customer recipients and reviewed unsent draft body','followups',exact);await close();
      await page.goto('about:blank');await client.request(`/api/v1/mailbox-drafts/${preview.id}/confirmations`,'POST',{expectedVersion:preview.version,confirmed:true});
      await page.goto(backend.origin);await go('followups');await page.getByText('Reviewed native mailbox drafts / never send mail',{exact:true}).click();await expect(page.getByText(/Verified native draft ID:/)).toBeVisible();await capture('native-mailbox-draft-history','Native-verified unsent draft and durable one-use outcome history','followups');expect(mailbox.drafts.size).toBe(1);
    }finally{mailbox.close();}
    await page.goto('about:blank');
    const github=await githubWorkFixture();
    try{
      const source=await seedGitHubWork(client,github,{feedbackChecks:true});
      const feedback=(await(await client.request('/api/v1/feedback')).json()).value[0];
      await client.request(`/api/v1/feedback/${feedback.id}`,'PATCH',{expectedVersion:feedback.version,status:'linked',issueUrl:github.issues.get(9)!.html_url});
      await galleryJob(client,{workflow:'github-work',prompt:'Acquire synthetic native repository responsibilities and release-linked issue evidence.',githubWork:{sourceId:source.source.id,expectedVersion:source.source.version}});
      await page.goto(backend.origin);await go('daily');await expect(page.getByRole('heading',{name:'Synthetic own PR needs CI repair',exact:true})).toBeVisible();
      await capture('native-github-queue','Proved native self responsibilities, exact-commit CI, private scores and decisions','daily',panel('Native issue and PR responsibility queue'));
      await page.getByRole('button',{name:'Edit native read policy',exact:true}).click();await capture('native-github-policy','Explicit fixed repository read consent without generic tool or external-write authority','daily',dialog());await close();
      await go('feedback');await expect(page.getByText('Synthetic release with explicit issue reference',{exact:true})).toBeVisible();await capture('feedback-release-check','Private native closure and exact quoted release-note references awaiting review','feedback',panel('Native issue closure and release-reference checks'));
      await page.getByRole('button',{name:'Review native closure as resolution',exact:true}).click();await capture('feedback-resolution-review','Human-reviewed issue-closure basis with fresh native and stale-feedback guards','feedback',dialog());await close();
      await page.goto('about:blank');
    }finally{await github.close();}
    await seed.repo.transaction(db=>db.query('UPDATE calendar_connections SET is_connected=false WHERE workspace_id=$1 AND user_id=$2',[client.workspaceId,seed.repo.principal.user.id]));
    const calendar=invitationFixture('google');
    try{
      const invitation=await seedInvitation(backend,client,'google');
      await galleryJob(client,{workflow:'week-analysis',prompt:'Analyze the exact synthetic invitation week without writes.',weekAnalysis:{timezone:'UTC',mode:'selected-week',start:'2031-03-24',dueWeekday:5,dueHour:15}});
      const alternateId=randomUUID();await client.request('/api/v1/discovery/profiles','POST',{id:alternateId,expectedVersion:0,name:'Synthetic self-participant alternate calendar',purpose:'meeting',connectorId:ids.mcp,toolName:'fixture_read',mapping:{records:'records',id:'id',title:'title',occurredAt:'start',end:'end',participants:'participants'},bindings:{query:'start'},extraArguments:{}});
      remote.setToolReply(JSON.stringify({records:[{id:'synthetic-alternate-source-event',title:'Synthetic read-only alternate meeting',start:'2031-03-24T11:00:00Z',end:'2031-03-24T11:45:00Z',participants:['owner@example.test','customer@customer.example.test']}]}));
      await galleryJob(client,{workflow:'calendar-alternate',prompt:'Read only the explicitly selected synthetic alternate week.',alternateCalendar:{profileId:alternateId,expectedVersion:1,start:'2031-03-24',timezone:'UTC'}},true);
      await page.goto(backend.origin);await go('week');await page.getByLabel('Week starts',{exact:true}).fill('2031-03-24');await page.getByLabel('IANA timezone',{exact:true}).fill('UTC');await page.getByRole('button',{name:'Load cached week',exact:true}).click();
      await expect(page.getByRole('heading',{name:'Synthetic self-participant alternate calendar / 2031-03-24 / UTC',exact:true})).toBeVisible();
      await capture('calendar-alternate','Separate approved self-participant alternate week, never automatic API failover or native write proof','week',panel('Explicit alternate calendar source'));
      await page.getByText('Configure automatic next-week analysis',{exact:true}).click();await capture('calendar-analysis','Persisted native availability analysis, acknowledgement and target-week schedule controls','week',panel('Native week analysis and acknowledgement'));
      const responsePanel=panel('Confirmed invitation responses');await responsePanel.getByRole('combobox',{name:'Native invitation in this week',exact:true}).selectOption(invitation.event.id);
      await responsePanel.getByRole('button',{name:'Preview this native invitation response',exact:true}).click();await capture('native-invitation-confirmation','Exact self-only invitation response, native organizer and unchanged guest authority','week',dialog());await close();
      await page.goto('about:blank');const preview=(await(await client.request('/api/v1/calendars/responses')).json()).value[0];
      const confirmed=await client.request(`/api/v1/calendars/responses/${preview.id}/confirmations`,'POST',{expectedVersion:preview.version,confirmed:true});expect(confirmed.status).toBe(200);expect(calendar.writes).toHaveLength(1);
      await galleryJob(client,{workflow:'career-gather',prompt:'Gather synthetic native metadata only as explicitly private review proposals.',careerGather:{from:'2031-03-24',through:'2031-03-30',timezone:'UTC',calendar:true,mailboxIds:[],profiles:[],allowPartial:false,confirmedPrivatePurpose:true}});
      const batch=(await(await client.request('/api/v1/career/evidence-batches')).json()).value[0];await client.request(`/api/v1/career/evidence-batches/${batch.id}/reviews`,'POST',{expectedVersion:batch.version,itemId:batch.items[0].id,action:'apply',replaceExistingSource:false,allowPreviouslyRemoved:false,confirmed:true});
      await page.goto(backend.origin);await go('week');await expect(page.getByText(/accepted \/ completed \/ self/)).toBeVisible();await capture('native-invitation-history','Native-confirmed participant-only response and non-replayable outcome history','week',panel('Confirmed invitation responses'));
      await go('career');await page.getByRole('button',{name:'Evidence',exact:true}).click();await page.getByText(/^Private evidence 2031-03-24 to 2031-03-30/).click();
      await capture('native-career-evidence','Explicit private dated native metadata, review status and no-inferred-impact limitations','career',panel('Private native/source evidence gathering'));
      await capture('career-source-provenance','Reviewed source versions/provenance and automatically mirrored private evidence ledger','career',panel('Reviewed private source provenance and limitations'));
      await page.goto('about:blank');
    }finally{calendar.close();}
    const call=(await seed.repo.snapshot()).engagements.find(row=>row.id===ids.call)!;
    expect((await client.request(`/api/v1/calls/${call.id}/note-scaffolds`,'POST',{expectedCallUpdatedAt:call.updatedAt,confirm:true})).status).toBe(201);
    const note=(await(await client.request('/api/v1/documents')).json()).value.find((row:{path:string})=>row.path===`call-notes/${call.id}.md`),noteQuote='Please share a short synthetic migration checklist after this source-note review.';
    expect((await client.request('/api/v1/documents','POST',{id:note.id,expectedVersion:note.version,accountId:call.accountId,title:note.title,path:note.path,content:`${note.content}\nSynthetic customer: ${noteQuote}`,kind:'call-notes'})).status).toBe(201);
    remote.setModelReply(JSON.stringify({items:[{title:'Synthetic source-note checklist',body:'Draft the specifically requested synthetic migration checklist.',channel:'email',sourceQuote:noteQuote,tasks:[{title:'Prepare the checklist'}]}]}));
    await galleryJob(client,{workflow:'note-scan',providerId:ids.provider,prompt:'Process the actual edited synthetic call note without inventing a transcript.',noteScan:{documentIds:[note.id],workflows:['followup-extract'],sync:false,limit:10,continueOnSourceError:false}});
    await page.goto(backend.origin);await go('vault');await page.getByRole('button',{name:'Notes: Synthetic technical discovery',exact:false}).click();await page.getByText('Call-note action and feedback ingestion',{exact:true}).click();
    await page.getByRole('combobox',{name:'Note-scan model provider',exact:true}).selectOption(ids.provider);await page.getByRole('combobox',{name:'Note source scope',exact:true}).selectOption('selected');
    await capture('note-ingestion','Bound completed-call note ingestion, independent workflow receipts and automatic source controls','vault',page.locator('details.panel').filter({has:page.getByText('Call-note action and feedback ingestion',{exact:true})}));
    await go('settings');await capture('note-template','Real safe-placeholder Markdown scaffold editor, independent from model instructions','settings',panel('AI customization and memory retention'));
    await capture('portable-skills','Real neutral Agent Skill bundle export and private preference-only import controls','settings',panel('Portable workflow skills'));
    await page.goto('about:blank');
    await client.request('/api/v1/private-imports','POST',{confirmOwnedData:true,file:{format:'ofe-legacy-memory',schemaVersion:1,entries:[{content:'Use concise synthetic evidence-backed professional reflections.',kind:'preference',purposeHint:'career',label:'Synthetic private legacy preference'}]}});
    await page.goto(backend.origin);await go('memory');await page.getByText(/^Private import .*version 1/).click();await capture('legacy-memory-review','Owner-private legacy quarantine and explicit Career/Work scope review, not automatic recall','memory',panel('Private legacy memory quarantine and history'));
    await page.goto('about:blank');
    const slack=await slackChatFixture(),teams=teamsChatFixture();
    try{
      const slackSource=await seedSlackSource(client,slack,{allowPrivate:true,conversationIds:[slack.publicId,slack.privateId],maxConversations:2,privateTriage:true}),teamsSource=await seedTeamsSource(backend,client,teams,{privateTriage:true});
      const batchId=randomUUID();expect((await client.request('/api/v1/source-admissions','POST',{id:batchId,sources:[{kind:'chat',id:slackSource.source.id,version:slackSource.source.version,sourceGeneration:slackSource.source.incarnation},{kind:'chat',id:teamsSource.source.id,version:teamsSource.source.version,sourceGeneration:teamsSource.source.incarnation}],lookbackDays:7,continueOnError:false})).status).toBe(202);
      await expect.poll(async()=>(await(await client.request('/api/v1/source-admissions')).json()).value.find((batch:{id:string})=>batch.id===batchId)?.status,{timeout:10_000}).toBe('completed');
      await page.goto(backend.origin);await go('discovery');await expect(page.getByRole('heading',{name:'Synthetic native Slack requests',exact:true})).toBeVisible();
      await capture('native-chat-sources','Original native Slack/Teams requester, recipient, conversation privacy and owner-private review','discovery',panel('Native private Slack and Teams sources'));
      const slackCard=page.locator('article.panel').filter({has:page.getByRole('heading',{name:'Synthetic native Slack requests',exact:true})});await slackCard.getByRole('button',{name:'Edit native chat policy',exact:true}).click();
      await capture('native-chat-private-policy','Separate private/direct read consent, native bounds, retention and automatic admission','discovery',dialog());await close();
      await capture('native-chat-private-share','Additional explicit private-to-customer sharing consent, never automatic promotion of triage','discovery',page.locator('article.panel').filter({has:page.getByText('slack / direct / customer-request / pending',{exact:true})}));
      await page.getByText('Multi-source reminder admission and diagnostics',{exact:true}).click();await capture('source-admission','Durable selected-source collection with unchanged native/MCP permissions and explicit partial policy','discovery',page.locator('details.panel').filter({has:page.getByText('Multi-source reminder admission and diagnostics',{exact:true})}));
      await page.getByText(/^Source batch .*completed/).click();await capture('source-admission-history','Independent source jobs, immutable admission identities and per-source results without auto-accepting suggestions','discovery',page.locator('details.panel').filter({has:page.getByText('Multi-source reminder admission and diagnostics',{exact:true})}));
      await page.goto('about:blank');await galleryJob(client,{workflow:'daily-brief',prompt:'Build a bounded owner-private native message return review.',daily:{kind:'return',timezone:'UTC',from:seed.today,through:seed.today,weekdaysOnly:false,dueHour:0,leave:[]}});
      await page.goto(backend.origin);await go('daily');await expect(page.getByRole('heading',{name:'Private native message triage',exact:true})).toBeVisible();await capture('private-native-triage','Bounded native authored-message groups and source observations stay private to the return review','daily',panel('Private native message triage'));
      await page.goto('about:blank');
    }finally{teams.close();await slack.close();}
    const gong=await gongFixture(),incidents=await incidentFixture(),preparationApi=await apiFixture();
    try{
      const recorded=await seedGong(backend,client,gong,{automaticScout:true}),incident=await seedIncident(client,incidents),repo=await testRepository(backend,client),profileId=randomUUID(),profileConnector=randomUUID(),followupId=randomUUID();
      await repo.transaction(async db=>{
        await db.query('UPDATE accounts SET body=body||$3::jsonb WHERE workspace_id=$1 AND id=$2',[client.workspaceId,recorded.accountId,JSON.stringify({emailDomains:['customer.example.test','recording-context.example.test'],notes:'Review Synthetic Service and the recorded technical evaluation.'})]);
        await db.query('INSERT INTO customer_followups(workspace_id,id,account_id,call_id,body,source_quote,source_fingerprint,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[client.workspaceId,followupId,recorded.accountId,recorded.callId,{title:'Synthetic source-coordinated follow-up',body:'Review the recorded evaluation facts before responding.',channel:'email',status:'pending',tasks:[]},'Please review Synthetic Service and the technical evaluation plan.',randomUUID(),repo.principal.user.id]);
      });
      preparationApi.setReply({records:[{id:'synthetic-preparation-reference',title:'Synthetic reviewed technical context',content:'Observed synthetic deployment requirements from the separately approved preparation source.',occurredAt:new Date().toISOString(),participants:['requester@recording-context.example.test'],public:true}]});
      const config={id:profileConnector,label:'Synthetic shareable preparation API',kind:'api',url:preparationApi.url,enabled:false,allowedTools:[] as string[],keyMode:'none',authMode:'none',api:{service:'generic',authentication:'none',operations:[{name:'read_preparation',description:'Read the exact bounded synthetic preparation context.',method:'GET',path:'/preparation',readOnly:true,inputSchema:{type:'object',properties:{start:{type:'string'},end:{type:'string'}},required:['start','end'],additionalProperties:false},bindings:[{argument:'start',location:'query',key:'start'},{argument:'end',location:'query',key:'end'}]}]}};
      expect((await client.request(`/api/v1/connectors/${profileConnector}`,'PUT',{config})).status).toBe(200);await client.request(`/api/v1/connectors/${profileConnector}/discoveries`,'POST');await client.request(`/api/v1/connectors/${profileConnector}`,'PUT',{config:{...config,enabled:true,allowedTools:['read_preparation']}});
      expect((await client.request('/api/v1/discovery/profiles','POST',{id:profileId,expectedVersion:0,name:'Synthetic customer preparation context',purpose:'prep-context',accountId:recorded.accountId,connectorId:profileConnector,toolName:'read_preparation',extraArguments:{},bindings:{start:'start',end:'end'},mapping:{records:'records',id:'id',title:'title',content:'content',occurredAt:'occurredAt',participants:'participants',public:'public'}})).status).toBe(201);
      await galleryJob(client,{workflow:'gong-read',prompt:'Scout only owned native recordings with exact positive evidence.',gong:{sourceId:recorded.source.id,sourceGeneration:recorded.source.incarnation,expectedVersion:recorded.source.version,mode:'scout',importTranscript:false}});
      await page.goto(backend.origin);await go('discovery');await page.getByRole('button',{name:'Edit recorded-call policy',exact:true}).click();
      await capture('native-gong-policy','Native trusted identity, commercial/participant scopes and durable missing-transcript scout policy','discovery',dialog());await close();
      await page.getByRole('button',{name:'Edit public incident policy',exact:true}).click();await capture('public-incident-policy','Fixed unauthenticated public page/component/service-term grant, not customer impact inference','discovery',dialog());await close();
      await go('engagements');await page.getByRole('combobox',{name:'Working account',exact:true}).selectOption(recorded.accountId);await page.getByRole('button',{name:'Transcripts, prep and extraction',exact:true}).click();
      await dialog().getByText('Native commercial/participant-qualified transcript recovery',{exact:true}).click();await dialog().getByRole('combobox',{name:'Native recorded-call source',exact:true}).selectOption(recorded.source.id);
      await capture('native-gong-recovery','Complete uniquely proved saved-meeting recording stays pending until shared import review','engagements',dialog());
      await dialog().getByRole('button',{name:'Review shared native transcript import',exact:true}).click();const sharing=page.getByRole('dialog',{name:'Confirm this shared native transcript import',exact:true});
      await capture('native-gong-import','Fresh native privacy, participant, CRM, saved-version and exact pending-evidence confirmation','engagements',sharing);await sharing.getByRole('button',{name:'Import only this proved native transcript',exact:true}).click();await expect(sharing).not.toBeVisible();await close();
      await page.goto('about:blank');const account=(await(await client.request('/api/v1/state')).json()).value.workspace.accounts.find((account:{id:string})=>account.id===recorded.accountId);
      await galleryJob(client,{workflow:'gong-read',accountId:recorded.accountId,prompt:'Acquire separate native historical account context, not a substitute meeting transcript.',gong:{sourceId:recorded.source.id,sourceGeneration:recorded.source.incarnation,expectedVersion:recorded.source.version,mode:'account-context',accountId:recorded.accountId,expectedAccountUpdatedAt:account.updatedAt,importTranscript:false}});
      await page.goto(backend.origin);await go('discovery');await page.getByRole('combobox',{name:'Commercial customer for native context',exact:true}).selectOption(recorded.accountId);await capture('native-gong-context','Private commercial/customer/participant-qualified historical context never becomes another meeting','discovery',panel('Native recorded-call intelligence and scout'));
      await go('followups');await page.getByRole('combobox',{name:'Writing model',exact:true}).selectOption(ids.provider);await page.getByRole('combobox',{name:'Saved follow-up to refine',exact:true}).selectOption(followupId);
      const refinement=page.getByRole('dialog',{name:'Refine the current follow-up answer',exact:true});await refinement.getByRole('textbox',{name:'Refinement instruction',exact:true}).fill('Keep saved facts, historical recordings and possible service context separate.');
      await refinement.getByText('External evidence for this drafting run',{exact:true}).click();await refinement.getByRole('checkbox',{name:/Synthetic customer preparation context/}).check();await refinement.getByRole('combobox',{name:/^Qualified historical native recordings/}).selectOption(recorded.source.id);await refinement.getByRole('checkbox',{name:/Synthetic Service public incidents/}).check();await refinement.getByRole('checkbox',{name:/I confirm these exact 3 source selections/}).check();
      await capture('generation-source-plan','Per-run shared-context selection retains exact generic approvals and native source qualifications','followups',refinement);await close();await page.goto('about:blank');
      const catalog=(await(await client.request('/api/v1/generation-sources')).json()).value,profile=catalog.profiles.find((profile:{id:string})=>profile.id===profileId);
      remote.setModelReply('Synthetic source-separated answer: review observed deployment requirements and the historical evaluation; public service context does not establish customer impact.');
      const writing=await galleryJob(client,{workflow:'followup-refine',providerId:ids.provider,accountId:recorded.accountId,prompt:'Refine with separate saved and observed external evidence only.',writing:{followupId,expectedVersion:1,exampleIds:[]},generationSources:{profiles:[{id:profile.id,incarnation:profile.incarnation,version:profile.version}],recordings:[{sourceId:recorded.source.id,sourceGeneration:recorded.source.incarnation,expectedVersion:recorded.source.version}],incidents:[incident.ref],sharedContextConfirmed:true,allowPartial:false,lookbackDays:14}},true);
      expect(writing.result.sourceEvidence.sections.map((source:{count:number})=>source.count)).toEqual([1,1,1]);
      await page.goto(backend.origin);await go('followups');await page.getByText('Inspect acquired drafting sources and partial coverage',{exact:true}).first().click();await capture('generation-source-coverage','Real separately gathered profile, complete recording and native incident provenance with original-source guards','followups',page.locator('section.panel').filter({has:page.getByText('Synthetic source-separated answer: review observed deployment requirements and the historical evaluation; public service context does not establish customer impact.',{exact:true})}).last());
      await page.goto('about:blank');
    }finally{await Promise.all([gong.close(),incidents.close(),preparationApi.close()]);}
    for(const calendar of(await(await client.request('/api/v1/calendars/connections')).json()).value)if(calendar.connected)await client.request(`/api/v1/calendars/connections/${calendar.id}/disconnections`,'POST');
    const upcoming=preparationFixture(1,'proactive.example.test');
    try{
      const automatic=await seedPreparation(backend,client,upcoming,remote.url);
      const saved=await client.request('/api/v1/preparation-policies','POST',{label:'Synthetic reviewed upcoming meeting preparation',expectedVersion:0,settings:{accountId:automatic.accountId,providerId:automatic.providerId,calendarIds:[automatic.calendarId],timezone:'UTC',leadHours:4,maxCalls:1,enabled:true},confirmed:true});expect(saved.status).toBe(201);const policy=(await saved.json()).value.policies[0];
      await page.goto(backend.origin);await go('engagements');await page.getByRole('combobox',{name:'Working account',exact:true}).selectOption(automatic.accountId);await page.getByRole('button',{name:'Edit or renew preparation policy',exact:true}).click();await capture('proactive-prep-policy','Explicit customer/model/native-calendar lead-window policy with durable task and no-overwrite bounds','engagements',dialog());await close();
      await page.goto('about:blank');remote.setModelReply('# Synthetic proactive meeting briefing\n\nReview saved goals, source limitations and open technical questions without invented customer commitments.');
      await galleryJob(client,{workflow:'prep-scout',prompt:'Admit exact reviewed upcoming meetings under this explicit native policy.',prepScout:{policyId:policy.id,incarnation:policy.incarnation,version:policy.version}});
      await expect.poll(async()=>(await(await client.request('/api/v1/preparation-policies')).json()).value.admissions[0]?.status,{timeout:15000}).toBe('completed');
      await page.goto(backend.origin);await go('engagements');await expect(page.getByText(/Preparation task: completed/)).toBeVisible();await capture('proactive-prep-outcomes','Actual claimed child task produces a projected linked briefing, not a duplicate call or placeholder','engagements',panel('Proactive calendar-led preparation').last());
      await page.goto('about:blank');
    }finally{upcoming.close();}
    const portfolio=await commercialFixture();
    try{
      const observed=await seedCommercialHistory(backend,client,portfolio),baseline=await galleryJob(client,{workflow:'commercial-read',prompt:'Observe the actual synthetic native commercial baseline without backdating.',commercialRead:observed.ref});
      await page.goto(backend.origin);await go('daily');await page.getByRole('button',{name:'Edit or renew native baseline policy',exact:true}).click();await capture('native-account-baseline-policy','Observed native actor, exact verified account pins and fixed amount/currency read consent','daily',dialog());await close();
      await page.goto('about:blank');portfolio.setAmount(2100);
      await galleryJob(client,{workflow:'daily-brief',prompt:'Compare actual native observed endpoints with unknown currencies left unknown.',daily:{kind:'return',timezone:'UTC',from:seed.today,through:seed.today,weekdaysOnly:false,dueHour:0,leave:[],commercialSources:[observed.ref],commercialBaselineIds:[baseline.result.observationId]}});
      await page.goto(backend.origin);await go('daily');await expect(page.getByRole('heading',{name:'Ranked live native account changes',exact:true})).toBeVisible();await capture('native-account-changes','Actual native opportunity/currency endpoints, ranked deltas and explicit no-backdating/no-ARR limits','daily',panel('Ranked live native account changes'));
      await page.goto('about:blank');
    }finally{await portfolio.close();}
    const attended=await gongFixture({remoteId:'302',crmId:'001000000000002',meetingUrl:'https://meet.example.test/synthetic-daily-wrapup'});
    try{
      const meeting=await seedGong(backend,client,attended);expect((await client.request(`/api/v1/calls/${meeting.callId}/note-scaffolds`,'POST',{expectedCallUpdatedAt:meeting.call.updatedAt,confirm:true})).status).toBe(201);
      await galleryJob(client,{workflow:'daily-brief',prompt:'Prove actual native attended-meeting wrap-up without fetching a transcript.',daily:{kind:'wrap-up',date:attended.date,timezone:'UTC',weekdaysOnly:false,dueHour:0,leave:[],attendanceSources:[{sourceId:meeting.source.id,sourceGeneration:meeting.source.incarnation,expectedVersion:meeting.source.version}]}});
      await page.goto(backend.origin);await go('daily');const nativeCard=page.locator('article.panel').filter({has:page.getByText('Actual self/customer attendance proved by the native recording.',{exact:true})});
      await capture('native-daily-wrapup','Actual native recording attendance remains separate from recorded completion and calendar acceptance','daily',nativeCard);
      await nativeCard.getByRole('button',{name:'Backfill explicitly reviewed notes',exact:true}).click();await dialog().getByRole('textbox',{name:'Human-reviewed call note content',exact:true}).fill('# Actual synthetic wrap-up notes\n\nThe customer discussed concrete evaluation goals and open technical questions.');await capture('wrapup-backfill','Human original notes replace only a pristine scaffold under current call/document guards','daily',dialog());await dialog().getByRole('button',{name:'Save and link reviewed call notes',exact:true}).click();await expect(dialog()).toHaveCount(0);expect(attended.api.requests.filter(request=>request.path==='/v2/calls/transcript')).toEqual([]);
      await page.goto('about:blank');
    }finally{await attended.close();}
    const returnChat=await slackChatFixture(),returnFeed=await apiFixture();
    try{
      const liveChat=await seedSlackSource(client,returnChat,{privateTriage:true},'Synthetic live return Slack'),releaseId=randomUUID(),from=new Date(Date.now()-86400_000).toISOString().slice(0,10);
      returnFeed.setReply({version:'https://jsonfeed.org/version/1.1',items:[{id:'synthetic-gallery-live-release',title:'Synthetic live return release',url:'https://releases.example.test/gallery-live',content_text:'Observed synthetic current public announcement.',date_published:`${seed.today}T08:00:00Z`}]});
      expect((await client.request('/api/v1/releases/sources','POST',{id:releaseId,name:'Synthetic live return feed',url:returnFeed.url,format:'json-feed',enabled:true})).status).toBe(201);
      await page.goto(backend.origin);await go('daily');await page.getByRole('combobox',{name:'Brief kind',exact:true}).selectOption('return');await page.getByLabel('Window from',{exact:true}).fill(from);await page.getByLabel('Window through',{exact:true}).fill(seed.today);await page.getByLabel('Review timezone',{exact:true}).fill('UTC');
      await page.getByText('Acquire live sources for this private return review',{exact:true}).click();await page.getByRole('checkbox',{name:/Synthetic live return Slack \/ native chat/}).check();await page.getByRole('checkbox',{name:/Synthetic live return feed \/ policy 1/}).check();await page.getByRole('checkbox',{name:/I confirm these exact 2 source selections/}).check();
      await capture('live-return-source-plan','Exact private native/public-feed selection, authorization generations, partial policy and no shared write grant','daily',page.locator('details.panel').filter({has:page.getByText('Acquire live sources for this private return review',{exact:true})}));
      await page.goto('about:blank');const options=(await(await client.request('/api/v1/daily-source-options')).json()).value,source=options.workSources.find((choice:{source:{id:string}})=>choice.source.id===liveChat.source.id).source,release=options.releases.find((release:{id:string})=>release.id===releaseId);
      const live=await galleryJob(client,{workflow:'daily-brief',prompt:'Acquire the exact live native/private return sources before compiling their owner-private report.',daily:{kind:'return',timezone:'UTC',from,through:seed.today,weekdaysOnly:false,dueHour:0,leave:[],returnSources:{workSources:[source],releases:[{id:release.id,version:release.version}],continueOnError:false,confirmed:true}}});
      expect(live.result.sourceBatchId).toBe(live.id);expect(returnChat.api.requests.length).toBeGreaterThan(0);expect(returnFeed.requests).toHaveLength(1);
      await page.goto(backend.origin);await go('daily');await expect(page.getByRole('heading',{name:'Live native return-source acquisition',exact:true})).toBeVisible();await capture('live-return-source-outcomes','Actual parent-bound native source tasks complete before the private return snapshot, without old-cache substitution','daily',panel('Live native return-source acquisition'));
      await page.goto('about:blank');
    }finally{await returnChat.close();await returnFeed.close();}
    remote.setSourcePlanReply(JSON.stringify({selected:[{id:ids.mcp,reason:'The actual reviewed evidence-reader capability answers this synthetic evaluation request.'}],coverage:'Only the necessary reviewed source was selected; every source read still requires exact approval.'}));
    remote.setModelReply('# Synthetic reviewed routing\n\nThe selected source was actually read under its exact approval. Routing metadata alone is not evidence.');
    const planned=await galleryJob(client,{workflow:'research',providerId:ids.provider,accountId:ids.account,prompt:'Inspect the explicitly reviewed synthetic source for the saved evaluation.',sourceSelection:'semantic',readOnly:true},true);
    expect(planned.result.sourcePlan.selected[0].id).toBe(ids.mcp);
    await page.goto(backend.origin);await go('accounts');await page.locator('button.account-row').filter({hasText:'Synthetic Meridian Labs'}).click();await go('assistant');await page.getByRole('combobox',{name:'Model provider',exact:true}).selectOption(ids.provider);
    await page.getByRole('button',{name:'Inspect the explicitly reviewed synthetic source for the saved evaluation.',exact:false}).first().click();
    await expect(page.getByRole('checkbox',{name:'Plan relevant sources semantically before connecting (default)',exact:true})).toBeChecked();
    await capture('chat-source-default','Default semantic reviewed-capability planning with explicit/all/source-free controls','assistant');
    await page.getByText('Reviewed source plan / planned',{exact:true}).click();
    await capture('chat-source-plan','Durable private semantic plan with actual selected capabilities, excluded scope and exact-call approval boundary','assistant');
    const modelControls=page.locator('details').filter({has:page.getByText('Live model capabilities',{exact:true})});
    await page.getByText('Live model capabilities',{exact:true}).click();await page.getByRole('button',{name:'Refresh native model metadata (no inference)',exact:true}).click();
    await expect(page.getByText(/Unknown is not supported or unsupported/)).toBeVisible();
    await capture('model-capability-unknown','Live catalog identity without fabricated reasoning support or automatic inference','assistant',modelControls);
    remote.setReasoningBehavior('supported');await page.getByRole('checkbox',{name:/I approve these two fixed synthetic requests/}).check();
    await capture('model-capability-consent','Explicit bounded synthetic setting and invalid-value probe consent, without customer context or tools','assistant',modelControls);
    await page.getByRole('button',{name:'Run confirmed synthetic probe',exact:true}).click();
    await expect(page.getByRole('combobox',{name:'Per-turn reasoning',exact:true}).locator('option[value="native:low"]')).toHaveCount(1);
    await capture('model-capability-observed','Private model-bound observed reasoning with real telemetry, parameter validation and independent expiry','assistant',modelControls);
    await go('settings');await page.getByRole('button',{name:'Check server connection',exact:true}).click();await expect(page.getByText('Server and database are responding.',{exact:true})).toBeVisible();
    await capture('rotating-runtime-diagnostics','Actual runtime health, bounded private source-safe rotating logs and explicit degraded/recovery guidance','settings',panel('Client and server operations'));
    const failure=await client.request(`/api/v1/calls/${randomUUID()}`);expect(failure.status).toBe(404);const correlation=failure.headers.get('x-request-id');if(!correlation)throw new Error('Synthetic failed request has no correlation ID.');
    await page.getByLabel('Operational log request ID',{exact:true}).fill(correlation);await page.getByRole('checkbox',{name:/Confirm an integrity\/writability and expired-task check only/}).check();await page.getByRole('button',{name:'Check interrupted-task recovery without retries',exact:true}).click();await expect(page.getByText(/expired owned tasks reconciled\. No queued task or uncertain external action was retried\./)).toBeVisible();
    await capture('operational-log-recovery','Exact request correlation and real interrupted-lease/log integrity recovery without queued or uncertain-action replay','settings',panel('Client and server operations'));
    for(const item of navigation)expect(items.some(capture=>capture.page===item.id),`Missing UI evidence for ${item.id}`).toBe(true);
    expect(errors).toEqual([]);
    expect(browserExternalRequests).toEqual([]);
    await writeFile(resolve('docs/ui-evidence/screenshots.json'),JSON.stringify({capturedAt:new Date().toISOString(),synthetic:true,liveExternalRequests:0,calendarTransport:'fixture-only',captures:items},null,2)+'\n');
    await writeFile(resolve('docs/ui-evidence/capture-validation.json'),JSON.stringify({pages:navigation.length,captures:items.length,uncaughtPageErrors:errors.length,liveExternalRequests:0,calendarFixtureRequests:externalRequests.length},null,2)+'\n');
  }finally{globalThis.fetch=previousFetch;}
});
