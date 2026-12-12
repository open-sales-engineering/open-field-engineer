import type {OAuthClientAuthentication} from './connector-auth.js';

export const connectorCategories={
  crm:'CRM and revenue',
  code:'Code and issues',
  documents:'Documents and knowledge',
  mail:'Mail and calendar',
  communication:'Chat and communication',
  meetings:'Meetings and call recordings',
  work:'Work management',
  support:'Support and service',
  observability:'Observability and operations',
  analytics:'Product analytics and feedback',
  design:'Design and content',
  finance:'Finance, spend and travel',
  compliance:'Security and compliance',
  enrichment:'Account and contact research',
  agreements:'Agreements and scheduling',
  infrastructure:'Data and infrastructure',
} as const;
export type ConnectorCategory=keyof typeof connectorCategories;

export const connectorTiers={1:'Tier 1',2:'Tier 2',3:'Tier 3',4:'More'} as const;
export type ConnectorTier=keyof typeof connectorTiers;

// 'dynamic': the authorization server registers this client itself (RFC 7591).
// 'registered': you create an OAuth client with the vendor and enter its ID.
// 'token': a bearer credential created in the vendor's settings.
export type ConnectorAuthentication='dynamic'|'registered'|'token';

export interface DirectoryConnector{
  name:string;tier:ConnectorTier;category:ConnectorCategory;
  description:string;
  url:string;
  variants?:readonly{label:string;url:string;issuer?:string}[];
  authentication:readonly [ConnectorAuthentication,...ConnectorAuthentication[]];
  issuer?:string;
  scopes?:readonly string[];
  // Sign-in details this vendor needs, prefilled into the connection and still editable.
  oauth?:{clientAuthentication?:OAuthClientAuthentication;authorizationParameters?:Readonly<Record<string,string>>;resourceIndicator?:boolean};
  setup:string;
  docsUrl?:string;
}

const google=(name:string,host:string,description:string,scopes:readonly string[]):DirectoryConnector=>({
  name,tier:1,category:name==='Gmail'||name==='Google Calendar'?'mail':'documents',description,
  url:`https://${host}.googleapis.com/mcp/v1`,authentication:['registered'],issuer:'https://accounts.google.com/',scopes,
  // Google issues a refresh token only when offline access is requested with consent.
  oauth:{authorizationParameters:{access_type:'offline',prompt:'consent'}},
  setup:'Google does not register clients automatically. Create an OAuth client in your own Google Cloud project, enable this MCP service and add this server\'s callback URL.',
  docsUrl:'https://developers.google.com/workspace/guides/configure-mcp-servers',
});

// Endpoints are the vendors' own hosted Streamable HTTP servers. They are starting
// values for a connection you review, never credentials or tenant choices.
const directory={
  github:{
    name:'GitHub',tier:1,category:'code',description:'Repositories, issues, pull requests and code search.',
    url:'https://api.githubcopilot.com/mcp/',authentication:['token','registered'],issuer:'https://github.com/login/oauth',
    setup:'Use a fine-grained personal access token limited to the repositories you need, or your own registered OAuth app.',
    docsUrl:'https://docs.github.com/en/copilot/how-tos/provide-context/use-mcp/set-up-the-github-mcp-server',
  },
  'google-drive':google('Google Drive','drivemcp','Search and read files in Drive.',['https://www.googleapis.com/auth/drive.readonly']),
  gmail:google('Gmail','gmailmcp','Search threads and prepare drafts.',['https://www.googleapis.com/auth/gmail.readonly']),
  'google-calendar':google('Google Calendar','calendarmcp','Read events and availability.',['https://www.googleapis.com/auth/calendar.events.readonly']),
  'google-sheets':google('Google Sheets','sheetsmcp','Read and analyze spreadsheets.',['https://www.googleapis.com/auth/spreadsheets.readonly']),
  'google-docs':google('Google Docs','docsmcp','Read and summarize documents.',['https://www.googleapis.com/auth/documents.readonly']),
  'microsoft-365':{
    name:'Microsoft 365 (Work IQ)',tier:1,category:'documents',description:'Mail, meetings, files and chats through Microsoft Work IQ.',
    url:'https://workiq.svc.cloud.microsoft/mcp',authentication:['registered'],issuer:'https://login.microsoftonline.com/organizations/v2.0',
    scopes:['fdcc1f02-fc51-4226-8753-f668596af7f7/WorkIQAgent.Ask','offline_access'],
    // The Microsoft identity platform v2 endpoints reject the resource parameter; the scope names the resource.
    oauth:{resourceIndicator:false},
    setup:'Register an app in Microsoft Entra ID with this server\'s callback URL. A tenant administrator must consent to the Work IQ permission.',
    docsUrl:'https://learn.microsoft.com/en-us/microsoft-365/copilot/extensibility/work-iq/mcp/overview',
  },
  salesforce:{
    name:'Salesforce',tier:1,category:'crm',description:'Records and metadata through Salesforce hosted MCP servers.',
    url:'https://api.salesforce.com/platform/mcp/v1/platform/sobject-all',
    variants:[
      {label:'Production',url:'https://api.salesforce.com/platform/mcp/v1/platform/sobject-all'},
      {label:'Sandbox',url:'https://api.salesforce.com/platform/mcp/v1/sandbox/platform/sobject-all',issuer:'https://test.salesforce.com'},
    ],
    authentication:['registered'],issuer:'https://login.salesforce.com',scopes:['mcp_api','refresh_token'],
    setup:'Activate the MCP server in Setup, then create an External Client App with this server\'s callback URL. Connected Apps are not accepted. Replace the last path segment to use another activated server.',
    docsUrl:'https://developer.salesforce.com/docs/platform/hosted-mcp-servers/guide/client-connection-overview.html',
  },
  hubspot:{
    name:'HubSpot',tier:1,category:'crm',description:'CRM objects and engagement history.',
    url:'https://mcp.hubspot.com',authentication:['registered'],issuer:'https://mcp.hubspot.com',
    setup:'Create an MCP auth app in your HubSpot developer account with this server\'s callback URL, then enter its client ID and secret.',
    docsUrl:'https://developers.hubspot.com/docs/apps/developer-platform/build-apps/integrate-with-the-remote-hubspot-mcp-server',
  },
  atlassian:{
    name:'Atlassian',tier:1,category:'work',description:'Jira, Confluence and other Atlassian apps with your existing permissions.',
    url:'https://mcp.atlassian.com/v2/mcp',authentication:['dynamic'],
    setup:'Sign in and choose the sites to share. An organization administrator can restrict which clients and sites are allowed.',
    docsUrl:'https://support.atlassian.com/atlassian-rovo-mcp-server/docs/getting-started-with-the-atlassian-remote-mcp-server/',
  },
  vanta:{
    name:'Vanta',tier:1,category:'compliance',description:'Controls, evidence and security questionnaire answers.',
    url:'https://mcp.vanta.com/mcp',
    variants:[{label:'United States',url:'https://mcp.vanta.com/mcp'},{label:'Europe',url:'https://mcp.eu.vanta.com/mcp'},{label:'Australia',url:'https://mcp.aus.vanta.com/mcp'}],
    authentication:['dynamic'],setup:'Choose the region of your Vanta instance, then sign in as a Vanta user. Administrators see the full tool set.',
    docsUrl:'https://developer.vanta.com/docs/vanta-mcp',
  },
  expensify:{
    name:'Expensify',tier:1,category:'finance',description:'Search and analyze expenses and reports.',
    url:'https://www.expensify.com/mcp',authentication:['dynamic'],setup:'Sign in with your Expensify account.',
  },
  figma:{
    name:'Figma',tier:2,category:'design',description:'Design context, variables and FigJam content.',
    url:'https://mcp.figma.com/mcp',authentication:['dynamic'],
    setup:'Figma admits only clients listed in its MCP catalog. Registration is refused until this app is approved by Figma.',
    docsUrl:'https://developers.figma.com/docs/figma-mcp-server/remote-server-installation/',
  },
  notion:{
    name:'Notion',tier:2,category:'documents',description:'Search, read and update pages and data sources.',
    url:'https://mcp.notion.com/mcp',authentication:['dynamic','token'],
    setup:'Sign in and choose the pages to share. Workspace owners on Business or Enterprise can issue an MCP token instead.',
    docsUrl:'https://developers.notion.com/docs/get-started-with-mcp',
  },
  canva:{
    name:'Canva',tier:2,category:'design',description:'Search, create and export designs.',
    url:'https://mcp.canva.com/mcp',authentication:['dynamic'],setup:'Sign in with your Canva account.',
    docsUrl:'https://www.canva.com/help/mcp-agent-setup/',
  },
  asana:{
    name:'Asana',tier:2,category:'work',description:'Tasks, projects, portfolios and goals.',
    url:'https://mcp.asana.com/v2/mcp',authentication:['registered'],issuer:'https://app.asana.com',
    setup:'Create an MCP app in the Asana developer console with this server\'s callback URL. Enterprise administrators can block individual clients.',
    docsUrl:'https://developers.asana.com/docs/using-asanas-mcp-server',
  },
  linear:{
    name:'Linear',tier:2,category:'work',description:'Issues, projects, cycles and documents.',
    url:'https://mcp.linear.app/mcp',variants:[{label:'Read and write',url:'https://mcp.linear.app/mcp'},{label:'Read only',url:'https://mcp.linear.app/mcp/readonly'}],
    authentication:['dynamic','token'],setup:'Sign in, or use a Linear API key as the bearer token.',
    docsUrl:'https://linear.app/docs/mcp',
  },
  datadog:{
    name:'Datadog',tier:2,category:'observability',description:'Logs, metrics, traces, monitors and incidents.',
    url:'https://mcp.datadoghq.com/v1/mcp',
    variants:[
      {label:'US1',url:'https://mcp.datadoghq.com/v1/mcp'},{label:'US3',url:'https://mcp.us3.datadoghq.com/v1/mcp'},{label:'US5',url:'https://mcp.us5.datadoghq.com/v1/mcp'},
      {label:'EU1',url:'https://mcp.datadoghq.eu/v1/mcp'},{label:'AP1',url:'https://mcp.ap1.datadoghq.com/v1/mcp'},{label:'AP2',url:'https://mcp.ap2.datadoghq.com/v1/mcp'},
      {label:'UK1',url:'https://mcp.uk1.datadoghq.com/v1/mcp'},
    ],
    authentication:['dynamic','token'],
    setup:'Choose your Datadog site. An administrator must enable MCP access and allow this server\'s callback URL under MCP OAuth redirect URLs. A personal or service access token also works.',
    docsUrl:'https://docs.datadoghq.com/mcp_server/setup/',
  },
  stripe:{
    name:'Stripe',tier:2,category:'finance',description:'Customers, payments, subscriptions and Stripe documentation.',
    url:'https://mcp.stripe.com',authentication:['dynamic','token'],
    setup:'Sign in and choose live or sandbox access, or use a restricted agent API key as the bearer token.',
    docsUrl:'https://docs.stripe.com/mcp',
  },
  fireflies:{
    name:'Fireflies',tier:2,category:'meetings',description:'Meeting transcripts, summaries and action items.',
    url:'https://api.fireflies.ai/mcp',authentication:['dynamic','token'],
    setup:'Sign in, or use an API key from your Fireflies developer settings as the bearer token.',
    docsUrl:'https://docs.fireflies.ai/getting-started/mcp-configuration',
  },
  zoom:{
    name:'Zoom',tier:2,category:'meetings',description:'Meetings, recordings, summaries and documents.',
    url:'https://mcp.zoom.us/mcp/zoom/streamable',authentication:['registered'],issuer:'https://zoom.us',
    setup:'Create a General app in the Zoom App Marketplace with this server\'s callback URL. Zoom does not register clients automatically.',
    docsUrl:'https://developers.zoom.us/docs/mcp/',
  },
  brex:{
    name:'Brex',tier:2,category:'finance',description:'Cards, expenses, limits and reimbursements.',
    url:'https://api.brex.com/mcp',authentication:['dynamic','token'],
    setup:'An account or card administrator must accept the developer agreement and enable AI assistant access first.',
    docsUrl:'https://developer.brex.com/docs/mcp',
  },
  posthog:{
    name:'PostHog',tier:2,category:'analytics',description:'Product analytics, insights, feature flags and experiments.',
    url:'https://mcp.posthog.com/mcp',authentication:['dynamic'],setup:'Sign in. Your account decides whether US or EU data is used.',
    docsUrl:'https://posthog.com/docs/model-context-protocol',
  },
  navan:{
    name:'Navan',tier:2,category:'finance',description:'Travel bookings and expense data.',
    url:'https://mcp.navan.com/mcp',authentication:['dynamic'],setup:'Sign in with your Navan account.',
  },
  clickup:{
    name:'ClickUp',tier:3,category:'work',description:'Tasks, documents and workspace hierarchy.',
    url:'https://mcp.clickup.com/mcp',authentication:['dynamic'],setup:'Sign in. ClickUp limits daily MCP calls by plan.',
    docsUrl:'https://developer.clickup.com/docs/connect-an-ai-assistant-to-clickups-mcp-server',
  },
  ramp:{
    name:'Ramp',tier:3,category:'finance',description:'Spend, bills, cards and approvals.',
    url:'https://ramp-mcp-remote.ramp.com/mcp',authentication:['dynamic'],setup:'Sign in with your Ramp account.',
    docsUrl:'https://docs.ramp.com/developer-api/v1/guides/ramp-mcp-remote',
  },
  slack:{
    name:'Slack',tier:4,category:'communication',description:'Search messages, read channels and threads.',
    url:'https://mcp.slack.com/mcp',authentication:['registered'],issuer:'https://mcp.slack.com',
    scopes:['search:read.public','channels:read','channels:history'],
    setup:'Slack requires an approved registered Slack app. Its MCP server does not register clients automatically. Add this server\'s callback URL to the app.',
  },
  gong:{name:'Gong',tier:4,category:'meetings',description:'Account and deal questions answered from recorded calls.',url:'https://mcp.gong.io/mcp',authentication:['dynamic'],setup:'Sign in with your Gong account.'},
  zendesk:{
    name:'Zendesk',tier:4,category:'support',description:'Tickets, help center articles and incidents.',
    url:'https://mcp.zendesk.com/integrations/mcp',authentication:['registered'],issuer:'https://mcp.zendesk.com/integrations/mcp/oauth',
    setup:'Zendesk does not register clients automatically. Enter the OAuth client issued for your Zendesk account.',
  },
  intercom:{name:'Intercom',tier:4,category:'support',description:'Conversations and contacts.',url:'https://mcp.intercom.com/mcp',authentication:['dynamic'],setup:'Sign in with your Intercom workspace.'},
  sentry:{name:'Sentry',tier:4,category:'observability',description:'Errors, issues, releases and traces.',url:'https://mcp.sentry.dev/mcp',authentication:['dynamic'],setup:'Sign in and choose the organizations to share.'},
  grafana:{name:'Grafana Cloud',tier:4,category:'observability',description:'Metrics, logs, traces, dashboards and alerts.',url:'https://mcp.grafana.com/mcp',authentication:['dynamic'],setup:'Sign in with your Grafana Cloud account.'},
  box:{
    name:'Box',tier:4,category:'documents',description:'Search and read enterprise content.',
    url:'https://mcp.box.com/',authentication:['registered'],issuer:'https://api.box.com',
    setup:'Box does not register clients automatically. Create a Box platform app with this server\'s callback URL.',
  },
  miro:{name:'Miro',tier:4,category:'design',description:'Boards, diagrams and documents.',url:'https://mcp.miro.com/',authentication:['dynamic'],setup:'Sign in and choose a team.'},
  monday:{name:'monday.com',tier:4,category:'work',description:'Boards, items and updates.',url:'https://mcp.monday.com/mcp',authentication:['dynamic'],setup:'Sign in with your monday.com account.'},
  airtable:{name:'Airtable',tier:4,category:'work',description:'Bases, tables and records.',url:'https://mcp.airtable.com/mcp',authentication:['dynamic'],setup:'Sign in and choose the bases to share.'},
  pipedrive:{name:'Pipedrive',tier:4,category:'crm',description:'Deals, people, organizations and activities.',url:'https://mcp.pipedrive.ai/mcp',authentication:['dynamic'],setup:'Sign in with your Pipedrive account.'},
  attio:{name:'Attio',tier:4,category:'crm',description:'Records, notes, tasks and call recordings.',url:'https://mcp.attio.com/mcp',authentication:['dynamic'],setup:'Sign in with your Attio workspace.'},
  calendly:{name:'Calendly',tier:4,category:'agreements',description:'Event types, availability and scheduled meetings.',url:'https://mcp.calendly.com/',authentication:['dynamic'],setup:'Sign in with your Calendly account.'},
  pandadoc:{name:'PandaDoc',tier:4,category:'agreements',description:'Create, send and track documents.',url:'https://mcp.pandadoc.com/v1/mcp',authentication:['dynamic'],setup:'Sign in with your PandaDoc account.'},
  granola:{name:'Granola',tier:4,category:'meetings',description:'Meeting notes and transcripts.',url:'https://mcp.granola.ai/mcp',authentication:['dynamic'],setup:'Sign in with your Granola account.'},
  apollo:{name:'Apollo.io',tier:4,category:'enrichment',description:'People and company search and enrichment.',url:'https://mcp.apollo.io/mcp',authentication:['dynamic'],setup:'Sign in with your Apollo account.'},
  clay:{name:'Clay',tier:4,category:'enrichment',description:'Company and contact research.',url:'https://api.clay.com/v3/mcp',authentication:['dynamic'],setup:'Sign in with your Clay account. Lookups can spend Clay credits.'},
  zoominfo:{name:'ZoomInfo',tier:4,category:'enrichment',description:'Company and contact data with intent signals.',url:'https://mcp.zoominfo.com/mcp',authentication:['dynamic'],setup:'Sign in with your ZoomInfo account.'},
  outreach:{name:'Outreach',tier:4,category:'crm',description:'Prospects, accounts, sequences and meetings.',url:'https://api.outreach.io/mcp/',authentication:['dynamic'],setup:'Sign in with your Outreach account.'},
  mixpanel:{name:'Mixpanel',tier:4,category:'analytics',description:'Events, funnels and retention.',url:'https://mcp.mixpanel.com/mcp',authentication:['dynamic'],setup:'Sign in with your Mixpanel account.'},
  amplitude:{name:'Amplitude',tier:4,category:'analytics',description:'Charts, cohorts and user activity.',url:'https://mcp.amplitude.com/mcp',authentication:['dynamic'],setup:'Sign in with your Amplitude account.'},
  productboard:{name:'Productboard',tier:4,category:'analytics',description:'Customer feedback, features and roadmap.',url:'https://mcp.productboard.com/',authentication:['dynamic'],setup:'Sign in with your Productboard workspace.'},
  vercel:{name:'Vercel',tier:4,category:'infrastructure',description:'Projects, deployments and logs.',url:'https://mcp.vercel.com/',authentication:['dynamic'],setup:'Sign in and choose a team.'},
  supabase:{name:'Supabase',tier:4,category:'infrastructure',description:'Projects, databases and logs.',url:'https://mcp.supabase.com/mcp',authentication:['dynamic'],setup:'Sign in and choose an organization.'},
} as const satisfies Record<string,DirectoryConnector>;

export type ConnectorDirectoryId=keyof typeof directory;
export const connectorDirectoryIds=Object.keys(directory) as [ConnectorDirectoryId,...ConnectorDirectoryId[]];
export const connectorDirectory:readonly(DirectoryConnector&{id:ConnectorDirectoryId})[]=connectorDirectoryIds.map(id=>({id,...directory[id]}));
export const directoryConnector=(id:ConnectorDirectoryId|undefined)=>id?connectorDirectory.find(entry=>entry.id===id):undefined;
