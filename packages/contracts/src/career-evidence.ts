import {z} from 'zod';

export const careerGatherRequestSchema=z.object({
  from:z.iso.date(),through:z.iso.date(),timezone:z.string().min(1).max(100),calendar:z.boolean().default(false),
  mailboxIds:z.array(z.uuid()).max(5).default([]),profiles:z.array(z.object({id:z.uuid(),version:z.number().int().positive()}).strict()).max(3).default([]),
  allowPartial:z.boolean().default(false),confirmedPrivatePurpose:z.literal(true),
}).strict().refine(value=>new Set(value.mailboxIds).size===value.mailboxIds.length&&new Set(value.profiles.map(profile=>profile.id)).size===value.profiles.length,'Choose each private source once.');
export const careerEvidenceBindingSchema=z.discriminatedUnion('kind',[
  z.object({kind:z.literal('calendar'),connectionId:z.uuid(),authorizationGeneration:z.number().int().nonnegative()}),
  z.object({kind:z.literal('mailbox'),connectionId:z.uuid(),authorizationGeneration:z.number().int().nonnegative()}),
  z.object({kind:z.literal('profile'),profileId:z.uuid(),version:z.number().int().positive(),configHash:z.string()}),
]);
export const careerEvidenceItemSchema=z.object({
  id:z.uuid(),sourceKey:z.string(),observedHash:z.string(),title:z.string().max(200),content:z.string().max(38_000),
  occurredAt:z.iso.date(),sourceLabel:z.string(),limitations:z.string(),binding:careerEvidenceBindingSchema,
  previousSourceId:z.uuid().optional(),previousSourceVersion:z.number().int().positive().optional(),previousExcerpt:z.string().max(1000).optional(),
  status:z.enum(['pending','applied','discarded']).default('pending'),
});
export const careerEvidenceBatchSchema=z.object({
  id:z.uuid(),version:z.number().int().positive(),createdAt:z.iso.datetime(),expiresAt:z.iso.datetime(),
  from:z.iso.date(),through:z.iso.date(),timezone:z.string(),items:z.array(careerEvidenceItemSchema).max(80),
  failures:z.array(z.object({source:z.string(),code:z.string(),message:z.string()})),coverage:z.string(),
});
