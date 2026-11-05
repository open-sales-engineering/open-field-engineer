import {z} from 'zod';

export const nativeWorkSourceSchema=z.discriminatedUnion('kind',[
  z.object({kind:z.literal('chat'),id:z.uuid(),version:z.number().int().positive(),sourceGeneration:z.uuid(),authorizationGeneration:z.number().int().nonnegative().optional()}).strict(),
  z.object({kind:z.literal('mailbox'),id:z.uuid(),version:z.number().int().positive(),authorizationGeneration:z.number().int().nonnegative().optional()}).strict(),
  z.object({kind:z.literal('github'),id:z.uuid(),version:z.number().int().positive()}).strict(),
]);
export const reminderSourceSchema=z.discriminatedUnion('kind',[
  ...nativeWorkSourceSchema.options,
  z.object({kind:z.literal('profile'),id:z.uuid(),version:z.number().int().positive()}).strict(),
]);
export const sourceAdmissionInputSchema=z.object({
  id:z.uuid(),sources:z.array(reminderSourceSchema).min(1).max(10),lookbackDays:z.number().int().min(1).max(14).default(7),continueOnError:z.boolean().default(false),
}).strict().refine(value=>new Set(value.sources.map(source=>`${source.kind}:${source.id}`)).size===value.sources.length,'Select each reminder source once.');
export const sourceAdmissionChoiceSchema=z.object({source:reminderSourceSchema,label:z.string(),detail:z.string(),ready:z.boolean()});
export const sourceAdmissionEntrySchema=z.object({
  id:z.uuid(),source:reminderSourceSchema,label:z.string(),scheduleId:z.uuid().optional(),jobId:z.uuid().optional(),
  status:z.enum(['queued','running','waiting_approval','completed','failed','blocked','cancelled']),
  partial:z.boolean().default(false),diagnostics:z.array(z.object({code:z.string(),message:z.string()})).max(20).default([]),
  error:z.object({code:z.string(),message:z.string()}).optional(),coverage:z.string().optional(),
});
export const sourceAdmissionBatchSchema=z.object({
  id:z.uuid(),createdAt:z.iso.datetime(),status:z.enum(['queued','running','completed','partial','blocked','cancelled']),
  parentJobId:z.uuid().optional(),
  entries:z.array(sourceAdmissionEntrySchema).max(10),coverage:z.string(),
});
