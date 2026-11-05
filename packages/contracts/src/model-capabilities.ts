import {z} from 'zod';

export const reasoningEffortSchema=z.enum(['none','minimal','low','medium','high','xhigh','max']);
export const reasoningModeSchema=z.enum(['native','budget','adaptive']);
export const reasoningChoiceSchema=z.object({
  effort:reasoningEffortSchema,
  mode:reasoningModeSchema,
  evidence:z.enum(['metadata','probe']),
  observedAt:z.iso.datetime(),
  reasoningTokens:z.number().int().nonnegative().optional(),
}).strict();
export const modelCapabilitySnapshotSchema=z.object({
  id:z.uuid(),providerId:z.uuid(),model:z.string().min(1).max(200),
  choices:z.array(reasoningChoiceSchema).max(21),
  observedAt:z.iso.datetime(),expiresAt:z.iso.datetime(),
  outputTokenLimit:z.number().int().positive().optional(),
  outputLimitObservedAt:z.iso.datetime().optional(),
  coverage:z.string().min(1).max(2500),
}).strict();
export const modelCapabilitiesSchema=z.object({
  providerId:z.uuid(),model:z.string().min(1).max(200),bindingId:z.string().regex(/^[a-f0-9]{64}$/),
  defaultMode:reasoningModeSchema,snapshot:modelCapabilitySnapshotSchema.nullable(),
}).strict();
export const modelCapabilityRequestSchema=z.discriminatedUnion('action',[
  z.object({action:z.literal('metadata'),bindingId:z.string().regex(/^[a-f0-9]{64}$/)}).strict(),
  z.object({
    action:z.literal('probe'),bindingId:z.string().regex(/^[a-f0-9]{64}$/),
    effort:reasoningEffortSchema,mode:reasoningModeSchema,confirmedInference:z.literal(true),
  }).strict(),
]);
export const modelCapabilityRefSchema=z.object({
  bindingId:z.string().regex(/^[a-f0-9]{64}$/),snapshotId:z.uuid().optional(),
  unverified:z.boolean().default(false),
}).strict().refine(value=>value.unverified||Boolean(value.snapshotId),'Choose a current observed capability or explicitly confirm an unverified override.');
export type ReasoningEffort=z.infer<typeof reasoningEffortSchema>;
export type ReasoningMode=z.infer<typeof reasoningModeSchema>;
export type ReasoningChoice=z.infer<typeof reasoningChoiceSchema>;
export type ModelCapabilities=z.infer<typeof modelCapabilitiesSchema>;
export type ModelCapabilitySnapshot=z.infer<typeof modelCapabilitySnapshotSchema>;
export type ModelCapabilityRef=z.infer<typeof modelCapabilityRefSchema>;
