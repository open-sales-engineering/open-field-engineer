import { z } from 'zod';

export const idSchema = z.uuid();
const shortText = z.string().trim().min(1).max(200);
const notes = z.string().max(40_000);
const date = z.iso.date();
const timestamp = z.iso.datetime();
const optionalDate = date.optional();
const metadata = { id: idSchema, createdAt: timestamp, updatedAt: timestamp };

export const stageSchema = z.enum(['discovery', 'evaluation', 'proposal', 'won', 'lost']);
export const engagementKindSchema = z.enum(['discovery', 'demo', 'evaluation', 'handoff', 'adoption', 'renewal']);
export const entitySchema = z.enum(['account', 'opportunity', 'engagement', 'task', 'artifact', 'thread']);
export type Entity = z.infer<typeof entitySchema>;

export const accountFields = z.object({
  name: shortText,
  industry: z.string().trim().max(200),
  website: z.union([z.literal(''), z.url().refine((value) => /^https?:\/\//.test(value), 'Use an HTTP or HTTPS website.')]),
  notes,
});
export const accountSchema = accountFields.extend(metadata);
export type Account = z.infer<typeof accountSchema>;

export const opportunityFields = z.object({
  accountId: idSchema,
  name: shortText,
  stage: stageSchema,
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
  date,
  notes,
});
export const engagementSchema = engagementFields.extend(metadata);
export type Engagement = z.infer<typeof engagementSchema>;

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
});
export type Thread = z.infer<typeof threadSchema>;

export const mutationSchema = z.discriminatedUnion('type', [
  accountFields.extend({ type: z.literal('save-account'), id: idSchema.optional() }),
  opportunityFields.extend({ type: z.literal('save-opportunity'), id: idSchema.optional() }),
  engagementFields.extend({ type: z.literal('save-engagement'), id: idSchema.optional() }),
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
  ...credentialFields,
}).superRefine((value, context) => {
  if (value.keyMode === 'environment' && !value.keyEnv) {
    context.addIssue({ code: 'custom', path: ['keyEnv'], message: 'Choose an environment variable for this key.' });
  }
  if (value.keyMode === 'none' && value.kind !== 'compatible') {
    context.addIssue({ code: 'custom', path: ['keyMode'], message: 'This provider requires an API key.' });
  }
});
export type ProviderConfig = z.infer<typeof providerConfigSchema>;
export type ProviderSummary = ProviderConfig & { hasKey: boolean };
export const providerSaveSchema = z.object({
  config: providerConfigSchema,
  apiKey: z.string().trim().min(1).max(4096).optional(),
});
export type ProviderSave = z.infer<typeof providerSaveSchema>;

export const connectorConfigSchema = z.object({
  id: idSchema,
  label: shortText,
  kind: z.enum(['mcp', 'issues']),
  url: endpointSchema,
  repository: z.string().regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/).optional(),
  enabled: z.boolean(),
  allowedTools: z.array(z.string().min(1).max(200)).max(20).refine((tools) => new Set(tools).size === tools.length, 'Choose each allowed tool once.'),
  ...credentialFields,
}).superRefine((value, context) => {
  if (value.keyMode === 'environment' && !value.keyEnv) {
    context.addIssue({ code: 'custom', path: ['keyEnv'], message: 'Choose an environment variable for this token.' });
  }
  if (value.kind === 'issues' && !value.repository) {
    context.addIssue({ code: 'custom', path: ['repository'], message: 'Choose one repository in owner/name form.' });
  }
});
export type ConnectorConfig = z.infer<typeof connectorConfigSchema>;
export type ConnectorSummary = ConnectorConfig & { hasKey: boolean };
export const connectorSaveSchema = z.object({
  config: connectorConfigSchema,
  apiKey: z.string().trim().min(1).max(4096).optional(),
});
export type ConnectorSave = z.infer<typeof connectorSaveSchema>;

export const runRequestSchema = z.object({
  runId: idSchema,
  threadId: idSchema,
  accountId: idSchema.optional(),
  providerId: idSchema,
  playbookId: z.string().max(100).optional(),
  prompt: z.string().trim().min(1).max(12_000),
  connectorIds: z.array(idSchema).max(4).refine((ids) => new Set(ids).size === ids.length, 'Choose each connector once.'),
});
export type RunRequest = z.infer<typeof runRequestSchema>;

export interface AppState {
  workspace: Workspace;
  providers: ProviderSummary[];
  connectors: ConnectorSummary[];
  secureStorage: boolean;
  version: string;
}

export interface AppError {
  code: string;
  message: string;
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
}

export interface DesktopBridge {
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
}
