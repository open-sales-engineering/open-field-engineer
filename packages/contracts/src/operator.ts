import {z} from 'zod';

export const operatorActionSchema=z.enum(['initialize','start','stop','backup','restore','activate']);
export const operatorBackupSchema=z.object({
  id:z.uuid(),installationId:z.uuid(),createdAt:z.iso.datetime(),bytes:z.number().int().positive(),
  sha256:z.string().regex(/^[a-f0-9]{64}$/),entries:z.number().int().nonnegative(),plaintextBytes:z.number().int().nonnegative(),
}).strict();
export const operatorStatusSchema=z.object({
  revision:z.string().regex(/^[a-f0-9]{64}$/),storage:z.object({state:z.literal('verified'),luksUuid:z.uuid(),mountId:z.number().int().positive(),device:z.string(),checkedAt:z.iso.datetime()}).strict(),
  initialized:z.boolean(),installationId:z.uuid().optional(),generationId:z.uuid().optional(),needsReview:z.boolean(),
  running:z.boolean(),busy:z.boolean(),backups:z.array(operatorBackupSchema).max(100),
  lastOutcome:z.string().max(1000),coverage:z.string(),maximumPlaintextBytes:z.number().int().positive(),maximumEntries:z.number().int().positive(),
}).strict();
export const operatorPlanRequestSchema=z.object({action:operatorActionSchema,expectedRevision:z.string().regex(/^[a-f0-9]{64}$/),backupId:z.uuid().optional()}).strict();
export const operatorPlanSchema=z.object({
  id:z.uuid(),action:operatorActionSchema,expiresAt:z.iso.datetime(),confirmation:z.string().min(1).max(200),
  installationId:z.uuid().optional(),generationId:z.uuid().optional(),backupId:z.uuid().optional(),sha256:z.string().regex(/^[a-f0-9]{64}$/).optional(),bytes:z.number().int().positive().optional(),
  effects:z.array(z.string().max(1000)).min(1).max(10),requiresPassphrase:z.boolean(),requiresSourceFenced:z.boolean(),
}).strict();
export const operatorExecutionSchema=z.object({
  planId:z.uuid(),confirmation:z.string().min(1).max(200),passphrase:z.string().min(16).max(1024).optional(),sourceFenced:z.boolean().default(false),
}).strict();
export type OperatorAction=z.infer<typeof operatorActionSchema>;
export type OperatorBackup=z.infer<typeof operatorBackupSchema>;
export type OperatorStatus=z.infer<typeof operatorStatusSchema>;
export type OperatorPlan=z.infer<typeof operatorPlanSchema>;
