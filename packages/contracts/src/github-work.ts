import {z} from 'zod';

export const githubWorkSettingsSchema=z.object({
  roles:z.array(z.enum(['assigned','authored','review-requested'])).min(1).max(3).default(['assigned','authored','review-requested']),
  perRole:z.number().int().min(1).max(50).default(20),pullChecks:z.number().int().min(0).max(10).default(5),
  reminders:z.boolean().default(false),feedbackChecks:z.boolean().default(true),
}).strict().refine(value=>new Set(value.roles).size===value.roles.length,'Select each responsibility once.');
export const githubWorkSourceSchema=z.object({
  id:z.uuid(),connectorId:z.uuid(),repository:z.string(),version:z.number().int().positive(),settings:githubWorkSettingsSchema,
  actor:z.object({id:z.string(),login:z.string()}).optional(),checkedAt:z.iso.datetime().optional(),
});
export const githubWorkRequestSchema=z.object({sourceId:z.uuid(),expectedVersion:z.number().int().positive()}).strict();
export const githubWorkItemSchema=z.object({
  id:z.uuid(),sourceId:z.uuid(),sourceVersion:z.number().int().positive(),number:z.number().int().positive(),title:z.string().max(500),url:z.url(),
  kind:z.enum(['issue','pull']),state:z.enum(['open','closed']),reasons:z.array(z.enum(['assigned','authored','review-requested'])),
  actor:z.object({id:z.string(),login:z.string()}),updatedAt:z.iso.datetime(),checkedAt:z.iso.datetime(),score:z.number().int().min(0).max(200),
  ci:z.enum(['unknown','pending','success','failure']),coverage:z.string(),version:z.number().int().positive(),
  ignored:z.boolean(),snoozedUntil:z.iso.datetime().optional(),
});
export const githubFeedbackCheckSchema=z.object({
  id:z.uuid(),sourceId:z.uuid(),feedbackId:z.uuid(),feedbackVersion:z.number().int().positive(),sourceVersion:z.number().int().positive(),
  issueUrl:z.url(),title:z.string(),nativeState:z.enum(['open','closed']),nativeUpdatedAt:z.iso.datetime(),closedAt:z.iso.datetime().optional(),
  releases:z.array(z.object({title:z.string(),url:z.url(),publishedAt:z.iso.datetime(),prerelease:z.boolean(),quote:z.string().max(1000)})).max(20),
  coverage:z.string(),checkedAt:z.iso.datetime(),status:z.enum(['pending','ignored','applied']),version:z.number().int().positive(),
});
