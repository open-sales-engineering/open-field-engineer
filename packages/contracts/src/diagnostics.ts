import {z} from 'zod';

export const operationalScopeSchema=z.object({userId:z.uuid(),workspaceId:z.uuid()}).strict();
export const operationalEventSchema=z.enum(['runtime.started','runtime.stopped','runtime.failed','http.failed','operation.failed','job.failed','native.failed','recovery.checked']);
export const operationalRecordSchema=z.object({
  at:z.iso.datetime(),runtimeId:z.uuid(),source:z.enum(['server','desktop']),
  event:operationalEventSchema,level:z.enum(['info','warning','error']),
  code:z.string().regex(/^OFE_[A-Z0-9_]{1,80}$/),
  category:z.enum(['OperationError','ValidationError','AbortError','TimeoutError','DatabaseError','NativeError','Error','Runtime']),
  requestId:z.uuid().optional(),jobId:z.uuid().optional(),scope:operationalScopeSchema.optional(),
}).strict();
export const publicOperationalRecordSchema=operationalRecordSchema.omit({scope:true}).strip();
export const operationalLogDirectorySchema=z.string().min(1).max(1024).refine(value=>value.trim().length>0&&!Array.from(value).some(character=>character.charCodeAt(0)<32||character.charCodeAt(0)===127),'Use a nonempty log directory without control characters.');
export const operationalLogOptionsSchema=z.object({
  maxBytes:z.number().int().min(256).max(5_242_880).default(1_048_576),
  retentionDays:z.number().int().min(1).max(365).default(30),
  maxQueuedRecords:z.number().int().min(1).max(1024).default(256),
  files:z.number().int().min(2).max(10).optional(),
}).strict();
export const logHealthSchema=z.object({
  state:z.enum(['ready','degraded']),failures:z.number().int().nonnegative(),lastFailureAt:z.iso.datetime().optional(),
  files:z.number().int().positive(),maxBytes:z.number().int().positive(),
  retentionDays:z.number().int().positive().optional(),rotationTimezone:z.literal('UTC').optional(),
  maxQueuedRecords:z.number().int().positive().optional(),fileLimit:z.number().int().positive().optional(),
}).strict();
export const operationalExportSchema=z.object({
  generatedAt:z.iso.datetime(),runtimeId:z.uuid(),health:logHealthSchema,
  events:z.array(publicOperationalRecordSchema).max(2000),coverage:z.string(),
}).strict();
export const runtimeDiagnosticsSchema=z.object({
  uptimeSeconds:z.number().nonnegative(),platform:z.string(),architecture:z.string(),node:z.string(),
  memoryMiB:z.number().nonnegative(),runtimeId:z.uuid(),
}).strict();
export const diagnosticsSchema=z.object({
  application:z.literal('Open Field Engineer'),version:z.string(),architecture:z.string(),generatedAt:z.iso.datetime(),node:z.string(),
  credentialStorage:z.string(),database:z.string(),jobs:z.record(z.string(),z.number().int().nonnegative()),coverage:z.string(),
  runtime:runtimeDiagnosticsSchema,logging:logHealthSchema,recovery:z.array(z.string()).max(10),
  storage:z.object({mode:z.enum(['operator-protected','operator-unconfigured']),state:z.enum(['verified','unconfigured','fenced']),checkedAt:z.iso.datetime().optional(),coverage:z.string()}).strict(),
}).strict();
export const nativeDiagnosticsSchema=z.object({
  application:z.literal('Open Field Engineer'),version:z.string(),electron:z.string(),chromium:z.string(),
  runtime:runtimeDiagnosticsSchema,logs:operationalExportSchema,
}).strict();
export const runtimeRecoverySchema=z.object({checkedAt:z.iso.datetime(),interrupted:z.number().int().nonnegative(),logging:logHealthSchema,coverage:z.string()}).strict();
export type OperationalScope=z.infer<typeof operationalScopeSchema>;
export type OperationalRecord=z.infer<typeof operationalRecordSchema>;
export type OperationalEvent=z.infer<typeof operationalEventSchema>;
export type OperationalExport=z.infer<typeof operationalExportSchema>;
export type RuntimeDiagnostics=z.infer<typeof runtimeDiagnosticsSchema>;
