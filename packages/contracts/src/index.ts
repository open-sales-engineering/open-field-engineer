import { z } from 'zod';
import {verifiedCommercialSchema} from './discovery.js';
import type {UiExperience} from './ui.js';
import type {CompanyConfigurationState} from './company.js';
import type {DemoWorkspaceInfo} from './demo.js';
export * from './demo.js';
export * from './connector-directory.js';
export * from './connector-auth.js';
import {connectorDirectoryIds} from './connector-directory.js';
import {connectorAuthSchema,oauthClientAuthentications,oauthParametersSchema,secretHeaderValuesSchema} from './connector-auth.js';
import {dailyRequestSchema} from './daily.js';
import {nativeSourceRequestSchema,nativeActionRequestSchema} from './native.js';
import {mailboxScanRequestSchema} from './mailbox.js';
import {calendarAnalysisRequestSchema,alternateCalendarRequestSchema} from './calendar-extensions.js';
import {careerGatherRequestSchema} from './career-evidence.js';
import {noteScanRequestSchema} from './notes.js';
import {githubWorkRequestSchema} from './github-work.js';
import {chatScanRequestSchema} from './chats.js';
import {gongReadRequestSchema} from './gong.js';
import {generationSourcesSchema} from './generation.js';
import {preparationScoutSchema,preparationAdmissionSchema} from './preparation.js';
import {commercialSourceRefSchema} from './commercial-history.js';
import {sourceSelectionSchema} from './source-planning.js';
import {reasoningEffortSchema,reasoningModeSchema,modelCapabilityRequestSchema,modelCapabilityRefSchema} from './model-capabilities.js';

export const idSchema = z.uuid();
const shortText = z.string().trim().min(1).max(200);
const notes = z.string().max(40_000);
const date = z.iso.date();
const timestamp = z.iso.datetime();
const optionalDate = date.optional();
const metadata = { id: idSchema, createdAt: timestamp, updatedAt: timestamp };

// Built-in values are replaceable starting points. A workspace can define its own stages and
// engagement types in Settings; records then keep only the neutral 'open'/'won'/'lost' or 'general' meaning.
export const stageSchema = z.enum(['discovery', 'evaluation', 'proposal', 'won', 'lost', 'open']);
export const defaultStages = ['discovery', 'evaluation', 'proposal', 'won', 'lost'] as const satisfies readonly z.infer<typeof stageSchema>[];
export const stageOutcomeSchema = z.enum(['open', 'won', 'lost']);
export const engagementKindSchema = z.enum(['general', 'discovery', 'demo', 'evaluation', 'handoff', 'adoption', 'renewal']);
export const engagementStatusSchema=z.enum(['draft','scheduled','completed']);
export const entitySchema = z.enum(['account', 'opportunity', 'engagement', 'task', 'artifact', 'thread']);
export type Entity = z.infer<typeof entitySchema>;
export const accountStatusSchema=z.enum(['draft','in-progress','won','lost','upsell','renewal','at-risk']);

export const accountFields = z.object({
  name: shortText,
  industry: z.string().trim().max(200),
  website: z.union([z.literal(''), z.url().refine((value) => /^https?:\/\//.test(value), 'Use an HTTP or HTTPS website.')]),
  notes,
  status:accountStatusSchema.optional(),
  customStatusId:idSchema.nullable().optional(),
  executiveId:idSchema.nullable().optional(),
  territoryId:idSchema.nullable().optional(),
  annualRevenue:z.number().finite().min(0).max(1e12).optional(),
  currency:z.string().regex(/^[A-Z]{3}$/).optional(),
  periodIds:z.array(idSchema).max(100).optional(),
  topics:z.array(z.string().trim().min(1).max(200)).max(30).optional(),
  redFlags:z.array(z.string().trim().min(1).max(500)).max(30).optional(),
  aliases:z.array(z.string().trim().min(1).max(200)).max(30).optional(),
  emailDomains:z.array(z.string().trim().toLowerCase().regex(/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/)).max(30).optional(),
  competitorIds:z.array(idSchema).max(100).optional(),
  competitorResponses:z.record(z.string().min(1).max(100).refine(value=>!['__proto__','prototype','constructor'].includes(value)),z.discriminatedUnion('status',[
    z.object({status:z.literal('selected'),competitorIds:z.array(idSchema).min(1).max(100)}).strict(),
    z.object({status:z.enum(['none','unknown','withheld'])}).strict(),
  ])).optional(),
  partnerIds:z.array(idSchema).max(100).optional(),
  crm:z.object({connectorId:idSchema,accountId:z.string().max(200),accountUrl:z.url().optional(),verifiedAt:z.iso.datetime().optional()}).optional(),
  commercial:verifiedCommercialSchema.optional(),
});
export const accountSchema = accountFields.extend(metadata);
export type Account = z.infer<typeof accountSchema>;

export const opportunityFields = z.object({
  accountId: idSchema,
  name: shortText,
  stage: stageSchema,
  customStageId: idSchema.nullable().optional(),
  amount: z.number().finite().min(0).max(1e12),
  currency: z.string().regex(/^[A-Z]{3}$/, 'Use a three-letter currency code.'),
  closeDate: optionalDate,
  nextStep: z.string().max(4000),
});
export const opportunitySchema = opportunityFields.extend(metadata);
export type Opportunity = z.infer<typeof opportunitySchema>;

export const engagementFields = z.object({
  accountId: idSchema,
  title: shortText,
  kind: engagementKindSchema,
  customKindId: idSchema.nullable().optional(),
  date:z.union([z.literal(''),date]),
  status:engagementStatusSchema.optional(),
  notes,
  durationMinutes:z.number().int().min(0).max(1440).optional(),
  topic:z.string().max(200).optional(),
  topicId:idSchema.nullable().optional(),
  topicVersion:z.number().int().positive().optional(),
  attendees:z.array(z.object({name:z.string().max(200),email:z.email().optional()})).max(100).optional(),
  meetingUrl:z.url().optional(),
  notesDocumentId:idSchema.optional(),
  prepDocumentId:idSchema.optional(),
}).refine(value=>value.status==='draft'||Boolean(value.date),'A scheduled or completed call requires a date.');
export const engagementSchema = engagementFields.safeExtend({...metadata,calendarSource:z.object({key:z.string().regex(/^[a-f0-9]{64}$/),meetingIdentity:z.string(),start:timestamp,end:timestamp,timezone:z.string()}).optional()});
export type Engagement = z.infer<typeof engagementSchema>;
export const isCompletedEngagement=(value:Pick<Engagement,'status'>)=>!value.status||value.status==='completed';

export const taskFields = z.object({
  accountId: idSchema.optional(),
  title: shortText,
  dueDate: optionalDate,
  status: z.enum(['open', 'done']),
});
export const taskSchema = taskFields.extend(metadata);
export type Task = z.infer<typeof taskSchema>;

export const artifactFields = z.object({
  accountId: idSchema.optional(),
  title: shortText,
  content: z.string().min(1).max(100_000),
  playbookId: z.string().max(100).optional(),
  provider: z.string().max(200),
  model: z.string().max(200),
  sourceIds: z.array(z.string().max(100)).max(200),
});
export const artifactSchema = artifactFields.extend(metadata);
export type Artifact = z.infer<typeof artifactSchema>;

export const messageSchema = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string().min(1).max(100_000),
  createdAt: timestamp,
});
export const threadSchema = z.object({
  ...metadata,
  accountId: idSchema.optional(),
  title: shortText,
  messages: z.array(messageSchema).max(200),
  purpose:z.enum(['work','career']).default('work'),
});
export type Thread = z.infer<typeof threadSchema>;

export const mutationSchema = z.discriminatedUnion('type', [
  accountFields.extend({ type: z.literal('save-account'), id: idSchema.optional() }),
  opportunityFields.extend({ type: z.literal('save-opportunity'), id: idSchema.optional() }),
  engagementFields.safeExtend({ type: z.literal('save-engagement'), id: idSchema.optional() }),
  taskFields.extend({ type: z.literal('save-task'), id: idSchema.optional() }),
  artifactFields.extend({ type: z.literal('save-artifact'), id: idSchema.optional() }),
  z.object({ type: z.literal('delete'), entity: entitySchema, id: idSchema }),
]);
export type Mutation = z.infer<typeof mutationSchema>;

export const workspaceSchema = z.object({
  revision: z.number().int().nonnegative(),
  accounts: z.array(accountSchema),
  opportunities: z.array(opportunitySchema),
  engagements: z.array(engagementSchema),
  tasks: z.array(taskSchema),
  artifacts: z.array(artifactSchema),
  threads: z.array(threadSchema),
});
export type Workspace = z.infer<typeof workspaceSchema>;

export const endpointSchema = z.url().max(2000).refine((value) => {
  let url: URL;
  try { url = new URL(value); } catch { return false; }
  return !url.username && !url.password && !url.search && !url.hash &&
    (url.protocol === 'https:' ||
      (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)));
}, 'Use HTTPS, or HTTP on localhost. Do not put credentials, query parameters or fragments in the URL.');

const credentialFields = {
  keyMode: z.enum(['stored', 'environment', 'none']),
  keyEnv: z.string().regex(/^[A-Z][A-Z0-9_]{0,99}$/).optional(),
};
export const providerConfigSchema = z.object({
  id: idSchema,
  label: shortText,
  kind: z.enum(['openai', 'compatible', 'anthropic', 'gemini']),
  baseUrl: endpointSchema,
  model: shortText,
  toolsEnabled: z.boolean().optional(),
  maxOutputTokens:z.number().int().min(256).max(32768).optional(),
  reasoningEffort:reasoningEffortSchema.optional(),
  reasoningMode:reasoningModeSchema.optional(),
  ...credentialFields,
}).superRefine((value, context) => {
  if (value.keyMode === 'environment' && !value.keyEnv) {
    context.addIssue({ code: 'custom', path: ['keyEnv'], message: 'Choose an environment variable for this key.' });
  }
  if (value.keyMode === 'none' && value.kind !== 'compatible') {
    context.addIssue({ code: 'custom', path: ['keyMode'], message: 'This provider requires an API key.' });
  }
  if(value.reasoningMode&&(value.kind==='gemini'&&value.reasoningMode!=='budget'||(value.kind==='openai'||value.kind==='compatible')&&value.reasoningMode!=='native')){
    context.addIssue({code:'custom',path:['reasoningMode'],message:'Choose the reasoning control belonging to this native provider protocol.'});
  }
  if(value.kind==='anthropic'&&value.reasoningMode&&value.reasoningMode!=='budget'&&value.reasoningEffort==='minimal'){
    context.addIssue({code:'custom',path:['reasoningEffort'],message:'Minimal is not an Anthropic native/adaptive effort control.'});
  }
});
export type ProviderConfig = z.infer<typeof providerConfigSchema>;
export type ProviderSummary = ProviderConfig & { hasKey: boolean };
export const providerSaveSchema = z.object({
  config: providerConfigSchema,
  apiKey: z.string().trim().min(1).max(4096).optional(),
});
export type ProviderSave = z.infer<typeof providerSaveSchema>;

const apiField=z.string().regex(/^[A-Za-z_][A-Za-z0-9_-]{0,99}$/).refine(value=>!['__proto__','prototype','constructor'].includes(value));
export const apiOperationSchema=z.object({
  name:z.string().regex(/^[A-Za-z_][A-Za-z0-9_-]{0,63}$/),
  description:z.string().trim().min(1).max(2000),
  method:z.enum(['GET','POST','PUT','PATCH','DELETE']),
  path:z.string().min(1).max(1500).regex(/^\/(?!\/)[^?#\s\\]*$/),
  readOnly:z.boolean(),
  inputSchema:z.record(z.string(),z.unknown()),
  bindings:z.array(z.object({argument:apiField,location:z.enum(['path','query','body']),key:z.string().max(500)}).strict()).max(100),
  body:z.unknown().optional(),
}).strict().refine(value=>!value.readOnly||value.method==='GET'||value.method==='POST','Only GET or an explicitly declared read-only POST can be read-only.');
export type ApiOperation=z.infer<typeof apiOperationSchema>;
export const apiSettingsSchema=z.object({
  service:z.enum(['generic','slack','github','zendesk','salesforce','gong','statuspage']),
  authentication:z.enum(['none','bearer','basic','header']),
  username:z.string().max(500).optional(),
  headerName:z.string().regex(/^[A-Za-z][A-Za-z0-9-]{0,99}$/).optional(),
  operations:z.array(apiOperationSchema).max(100).optional(),
  version:z.string().regex(/^v[1-9][0-9]{1,2}\.0$/).optional(),
}).strict().superRefine((value,context)=>{
  if(value.authentication==='basic'&&!value.username)context.addIssue({code:'custom',path:['username'],message:'Basic authentication requires a username. Zendesk API tokens use email/token.'});
  if(value.authentication==='header'&&(!value.headerName||/^(?:authorization|host|cookie|origin|content-length|content-type|connection|transfer-encoding|proxy-authorization|accept)$/i.test(value.headerName)))context.addIssue({code:'custom',path:['headerName'],message:'Choose a dedicated API-key header, not a reserved HTTP header.'});
  if(value.service==='generic'&&!value.operations?.length)context.addIssue({code:'custom',path:['operations'],message:'Define at least one reviewed JSON REST operation.'});
  if(value.operations&&new Set(value.operations.map(operation=>operation.name)).size!==value.operations.length)context.addIssue({code:'custom',path:['operations'],message:'Give each API operation a unique name.'});
  if(value.service!=='generic'&&value.operations?.length)context.addIssue({code:'custom',path:['operations'],message:'Built-in services use their native operation catalog. Choose Generic REST for custom definitions.'});
  if(value.service==='salesforce'&&!value.version)context.addIssue({code:'custom',path:['version'],message:'Enter the Salesforce REST API version supported by your instance, such as v66.0.'});
  if(value.service!=='salesforce'&&value.version)context.addIssue({code:'custom',path:['version'],message:'An instance API version belongs to the Salesforce service.'});
  if(value.service==='statuspage'&&value.authentication!=='none')context.addIssue({code:'custom',path:['authentication'],message:'The public incident API does not accept a credential. Never send private/admin API keys to a public page.'});
});
export const apiAlternativeSchema=z.object({
  connectorId:idSchema,toolName:z.string().min(1).max(200),
  argumentMap:z.record(apiField,apiField).default({}),
  responseMap:z.record(apiField,z.string().max(500)).optional(),
  targetFingerprint:z.string().regex(/^[a-f0-9]{64}$/).optional(),
  conditions:z.record(apiField,z.union([z.string().max(2000),z.number().finite(),z.boolean(),z.null()])).default({}),
}).strict().refine(value=>!Object.keys(value.conditions).some(key=>Object.hasOwn(value.argumentMap,key)),'A routing selector cannot also be an argument rename.');
export type ApiAlternative=z.infer<typeof apiAlternativeSchema>;
export const connectorConfigSchema = z.object({
  id: idSchema,
  label: shortText,
  kind: z.enum(['mcp', 'api', 'issues','calendar-google','calendar-outlook','mail-google','mail-outlook','chat-teams']),
  preset: z.enum(connectorDirectoryIds).optional(),
  authMode: z.enum(['token', 'oauth', 'none']).optional(),
  oauth: z.object({
    registration: z.enum(['registered','dynamic']).optional(),
    clientId: z.string().trim().min(1).max(500).optional(),
    scopes: z.array(z.string().min(1).max(200)).max(50),
    issuer: endpointSchema.optional(),
    clientAuthentication: z.enum(oauthClientAuthentications).optional(),
    authorizationParameters: oauthParametersSchema.optional(),
    resourceIndicator: z.boolean().optional(),
  }).optional(),
  auth: connectorAuthSchema.optional(),
  url: endpointSchema,
  repository: z.string().regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/).optional(),
  enabled: z.boolean(),
  allowedTools: z.array(z.string().min(1).max(200)).max(1000).refine((tools) => new Set(tools).size === tools.length, 'Choose each allowed tool once.'),
  api:apiSettingsSchema.optional(),
  apiAlternatives:z.record(z.string().min(1).max(200),z.union([z.array(apiAlternativeSchema).min(1).max(20),apiAlternativeSchema]).transform(value=>Array.isArray(value)?value:[value])).optional(),
  ...credentialFields,
}).superRefine((value, context) => {
  if (value.keyMode === 'environment' && !value.keyEnv) {
    context.addIssue({ code: 'custom', path: ['keyEnv'], message: 'Choose an environment variable for this token.' });
  }
  if(value.oauth&&value.oauth.registration!=='dynamic'&&!value.oauth.clientId)context.addIssue({code:'custom',path:['oauth','clientId'],message:'Enter the registered OAuth client ID, or choose automatic client registration.'});
  if(value.oauth?.registration==='dynamic'&&(value.oauth.clientId||value.oauth.issuer))context.addIssue({code:'custom',path:['oauth','registration'],message:'Automatic registration discovers its own client and authorization server. Remove the client ID and issuer.'});
  if(value.auth&&value.kind!=='mcp')context.addIssue({code:'custom',path:['auth'],message:'Header options belong to MCP connections.'});
  if(value.auth&&value.authMode!=='token'&&(value.auth.tokenHeader!==undefined||value.auth.tokenScheme!==undefined))context.addIssue({code:'custom',path:['auth','tokenHeader'],message:'A token header applies only to token authentication.'});
  if (value.kind === 'issues' && !value.repository) {
    context.addIssue({ code: 'custom', path: ['repository'], message: 'Choose one repository in owner/name form.' });
  }
  if(value.kind==='api'&&!value.api)context.addIssue({code:'custom',path:['api'],message:'Choose an API service and authentication mode.'});
  if(value.kind==='api'&&value.api?.service==='github'&&!value.repository)context.addIssue({code:'custom',path:['repository'],message:'Choose the one repository this GitHub API connection can access.'});
  if(value.kind==='api'&&value.authMode==='oauth')context.addIssue({code:'custom',path:['authMode'],message:'Use a server-encrypted API/OAuth access token here. Registered calendar OAuth remains in Work Week; MCP OAuth remains on MCP connections.'});
  if(value.kind==='api'&&value.api?.authentication!=='none'&&value.keyMode==='none')context.addIssue({code:'custom',path:['keyMode'],message:'This API authentication mode requires a stored or administrator-allowlisted credential.'});
  if(value.kind!=='api'&&value.api)context.addIssue({code:'custom',path:['api'],message:'API definitions belong to API connections.'});
  if(value.kind!=='mcp'&&Object.keys(value.apiAlternatives??{}).length)context.addIssue({code:'custom',path:['apiAlternatives'],message:'Map API alternatives on an MCP connection.'});
  if(Object.values(value.apiAlternatives??{}).some(routes=>routes.some(alternative=>alternative.connectorId===value.id)))context.addIssue({code:'custom',path:['apiAlternatives'],message:'An API alternative must be a separate connection.'});
});
export type ConnectorConfig = z.infer<typeof connectorConfigSchema>;
// signIn: 'renewing' when the stored OAuth sign-in can refresh itself, 'expiring' when the service issued no refresh token.
export type ConnectorSummary = ConnectorConfig & { hasKey: boolean; signIn?: 'renewing' | 'expiring'; storedSecretHeaders?: string[] };
export const connectorSaveSchema = z.object({
  config: connectorConfigSchema,
  apiKey: z.string().trim().min(1).max(4096).optional(),
  clientSecret: z.string().min(1).max(4096).optional(),
  secretHeaders: secretHeaderValuesSchema.optional(),
});
export type ConnectorSave = z.infer<typeof connectorSaveSchema>;

export const runRequestSchema = z.object({
  runId: idSchema,
  threadId: idSchema,
  accountId: idSchema.optional(),
  providerId: idSchema.optional(),
  playbookId: z.string().max(100).optional(),
  prompt: z.string().trim().min(1).max(12_000),
  connectorIds: z.array(idSchema).max(20).refine((ids) => new Set(ids).size === ids.length, 'Choose each connector once.'),
  workflow: z.enum(['chat','research','career-chat','cfp-research','career-draft','career-gather','weekly-impact','crm-enrich','mcp-tool','zendesk-tickets','source-discover','meeting-inventory','vault-sync','note-scan','github-work','chat-scan','gong-read','prep-scout','commercial-read','model-capabilities','daily-brief','native-source','native-action','mailbox-scan','week-analysis','calendar-alternate','call-prep','followup-extract','feedback-extract','followup-refine','style-analyze','release-summarize','release-refresh','rfi-answer']).optional(),
  readOnly:z.boolean().optional(),
  sourceSelection:sourceSelectionSchema.optional(),
  modelOptions:z.object({reasoningEffort:reasoningEffortSchema.optional(),reasoningMode:reasoningModeSchema.optional(),maxOutputTokens:z.number().int().min(256).max(32768).optional()}).strict().optional(),
  modelCapability:modelCapabilityRefSchema.optional(),
  capabilityRequest:modelCapabilityRequestSchema.optional(),
  modelTier:z.enum(['fast','balanced','deep']).optional(),
  career: z.object({
    periodId:idSchema.optional(),questionId:idSchema.optional(),sourceIds:z.array(idSchema).max(30),weekOf:z.iso.date().optional(),timezone:z.string().max(100).optional(),catchUp:z.boolean().optional(),
    refinement:z.object({proposalId:idSchema,expectedVersion:z.number().int().positive(),currentContent:z.string().max(40_000)}).strict().optional(),
  }).optional(),
  integration:z.object({
    connectorId:idSchema,toolName:z.string().min(1).max(200),
    arguments:z.record(z.string(),z.unknown()).optional(),
    lookupParameter:z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,100}$/).optional(),
    mapping:z.object({
      recordsPath:z.string().max(500),idPath:z.string().max(200),namePath:z.string().max(200),
      revenuePath:z.string().max(200).optional(),currencyPath:z.string().max(200).optional(),
      websitePath:z.string().max(200).optional(),accountUrlPath:z.string().max(200).optional(),
    }).optional(),
  }).optional(),
  call:z.object({callId:idSchema,transcriptId:idSchema.optional(),documentId:idSchema.optional()}).refine(value=>!value.transcriptId||!value.documentId,'Select a transcript or call-note document, not both.').optional(),
  rfi:z.object({documentId:idSchema,questionId:idSchema,sourceIds:z.array(idSchema).min(1).max(30)}).optional(),
  cfp:z.object({topics:z.string().trim().min(1).max(2000),background:z.string().max(4000),region:z.string().max(500),formats:z.string().max(500)}).strict().optional(),
  ticketSource:z.object({sourceId:idSchema,expectedVersion:z.number().int().positive()}).strict().optional(),
  discovery:z.object({profileId:idSchema,expectedVersion:z.number().int().positive(),start:z.iso.datetime({offset:true}),end:z.iso.datetime({offset:true})}).strict().optional(),
  inventory:z.object({start:z.iso.date(),timezone:z.string().max(100)}).strict().optional(),
  writing:z.object({followupId:idSchema.optional(),expectedVersion:z.number().int().positive().optional(),currentBody:z.string().max(40_000).optional(),exampleIds:z.array(idSchema).max(20).default([])}).strict().optional(),
  release:z.object({sourceId:idSchema.optional(),releaseIds:z.array(idSchema).max(20).default([])}).strict().optional(),
  daily:dailyRequestSchema.optional(),
  native:nativeSourceRequestSchema.optional(),
  nativeAction:nativeActionRequestSchema.optional(),
  mailbox:mailboxScanRequestSchema.optional(),
  weekAnalysis:calendarAnalysisRequestSchema.optional(),
  alternateCalendar:alternateCalendarRequestSchema.optional(),
  careerGather:careerGatherRequestSchema.optional(),
  noteScan:noteScanRequestSchema.optional(),
  githubWork:githubWorkRequestSchema.optional(),
  chatSource:chatScanRequestSchema.optional(),
  sourceBatch:z.object({id:idSchema,entryId:idSchema}).strict().optional(),
  gong:gongReadRequestSchema.optional(),
  generationSources:generationSourcesSchema.optional(),
  prepScout:preparationScoutSchema.optional(),
  prepAdmission:preparationAdmissionSchema.optional(),
  commercialRead:commercialSourceRefSchema.optional(),
});
export type RunRequest = z.infer<typeof runRequestSchema>;

export interface AppState {
  workspace: Workspace;
  providers: ProviderSummary[];
  connectors: ConnectorSummary[];
  secureStorage: boolean;
  version: string;
  jobs: JobSummary[];
  workspaceId: string;
  workspaceName: string;
  demo?:DemoWorkspaceInfo;
  role: WorkspaceRole;
  user: UserSummary;
  allowedEnvironmentKeys: string[];
  catalog:CatalogRecord[];
  company?:CompanyConfigurationState;
  experience?:UiExperience;
}
export interface CatalogRecord {
  id:string;
  kind:'period'|'executive'|'territory'|'topic'|'competitor'|'partner'|'status'|'stage'|'engagement-type';
  data:Record<string,unknown>;
  version:number;
}

export interface AppError {
  code: string;
  message: string;
  requestId?: string;
}
export type Result<T> = { ok: true; value: T } | { ok: false; error: AppError };
export type RunEvent =
  | { runId: string; type: 'progress'; message: string }
  | { runId: string; type: 'approval'; callId: string; tool: string; connector: string; arguments: string };

export interface DiscoveredTool {
  name: string;
  description: string;
  readOnlyHint: boolean;
  unsupportedReason?: string;
  inputSchema?: Record<string, unknown>;
  destructiveHint?: boolean;
  openWorldHint?: boolean;
}

export interface FieldClient {
  load(): Promise<Result<AppState>>;
  mutate(mutation: Mutation): Promise<Result<AppState>>;
  saveProvider(input: ProviderSave): Promise<Result<AppState>>;
  removeProvider(id: string): Promise<Result<AppState>>;
  listModels(id: string): Promise<Result<string[]>>;
  saveConnector(input: ConnectorSave): Promise<Result<AppState>>;
  removeConnector(id: string): Promise<Result<AppState>>;
  discoverTools(id: string): Promise<Result<DiscoveredTool[]>>;
  run(request: RunRequest): Promise<Result<AppState>>;
  cancelRun(runId: string): Promise<Result<void>>;
  decideTool(runId: string, callId: string, approved: boolean): Promise<Result<void>>;
  exportWorkspace(): Promise<Result<boolean>>;
  exportArtifact(id: string): Promise<Result<boolean>>;
  copyText(text: string): Promise<Result<void>>;
  openLink(url: string): Promise<Result<void>>;
  onRunEvent(callback: (event: RunEvent) => void): () => void;
  authorizeConnector(id: string): Promise<Result<{ url: string }>>;
  disconnectConnector(id: string): Promise<Result<AppState>>;
}

export const roleSchema = z.enum(['owner', 'admin', 'member', 'viewer']);
export type WorkspaceRole = z.infer<typeof roleSchema>;
export interface UserSummary {
  id: string;
  displayName: string;
  email: string;
  isPlatformAdmin: boolean;
  passwordChangeRequired?: boolean;
}
export interface WorkspaceMembership {
  id: string;
  name: string;
  role: WorkspaceRole;
  demo?:DemoWorkspaceInfo;
}
export interface AuthSession {
  user: UserSummary;
  workspaces: WorkspaceMembership[];
  csrfToken: string;
}
export interface InvitationJoinResult extends AuthSession{joinedWorkspaceId:string}
export const loginSchema = z.object({
  email: z.union([z.email().max(254),z.literal('admin')]),
  password: z.string().min(1).max(1024),
}).strict();
export const passwordChangeSchema=z.object({
  currentPassword:z.string().min(1).max(1024),
  newPassword:z.string().min(12).max(1024),
  confirmPassword:z.string().min(12).max(1024),
}).strict().superRefine((value,context)=>{
  if(value.newPassword!==value.confirmPassword)context.addIssue({code:'custom',path:['confirmPassword'],message:'The new passwords must match.'});
  if(value.newPassword===value.currentPassword)context.addIssue({code:'custom',path:['newPassword'],message:'Choose a different password.'});
});
export type PasswordChangeInput=z.input<typeof passwordChangeSchema>;
export const inviteSchema = z.object({
  email: z.email().max(254),
  role: roleSchema.exclude(['owner']),
}).strict();
export const acceptInviteSchema = z.object({
  token: z.string().min(32).max(200),
  displayName: z.string().trim().min(1).max(200),
  password: z.string().min(12).max(1024),
}).strict();
export const jobStatusSchema = z.enum([
  'queued', 'running', 'waiting_approval', 'completed', 'failed', 'cancelled',
]);
export type JobStatus = z.infer<typeof jobStatusSchema>;
export interface JobSummary {
  id: string;
  kind: string;
  status: JobStatus;
  createdAt: string;
  updatedAt: string;
  progress: string;
  request: RunRequest;
  error?: AppError;
  approval?: Extract<RunEvent, { type: 'approval' }>;
  result?:Record<string,unknown>;
}
export interface ConnectionAuthorization {
  url: string;
}
