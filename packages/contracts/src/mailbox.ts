import {z} from 'zod';

export const mailboxSettingsSchema=z.object({
  automatic:z.boolean().default(false),intervalMinutes:z.number().int().min(15).max(10080).default(60),
  lookbackDays:z.number().int().min(1).max(14).default(7),maxMessages:z.number().int().min(1).max(50).default(20),
  internalRequests:z.boolean().default(false),privateTriage:z.boolean().default(false),detectReplies:z.boolean().default(false),
}).strict();
export const mailboxConnectionSchema=z.object({
  id:z.uuid(),provider:z.enum(['google','outlook']),label:z.string(),connected:z.boolean(),writeEnabled:z.boolean(),
  authorizationGeneration:z.number().int().nonnegative(),version:z.number().int().positive(),settings:mailboxSettingsSchema,
  selfEmail:z.email().optional(),selfId:z.string().optional(),lastScanAt:z.iso.datetime().optional(),coverage:z.string().optional(),
});
export const mailboxMessageSchema=z.object({
  id:z.uuid(),connectionId:z.uuid(),sourceId:z.string().min(1).max(500),threadId:z.string().max(500),
  sender:z.email(),recipients:z.array(z.email()).max(100),subject:z.string().max(500),text:z.string().max(25_000),
  receivedAt:z.iso.datetime(),url:z.url().optional(),internetMessageId:z.string().max(1000).optional(),
  selfEmail:z.email(),accountIds:z.array(z.uuid()).max(100),kind:z.enum(['customer-request','internal-request','triage','reply']),
  status:z.enum(['pending','applied','ignored']),version:z.number().int().positive(),authorizationGeneration:z.number().int().nonnegative(),
});
export const mailboxWorkspaceSchema=z.object({connections:z.array(mailboxConnectionSchema),messages:z.array(mailboxMessageSchema)});
export const mailboxScanRequestSchema=z.object({connectionId:z.uuid(),expectedVersion:z.number().int().positive(),expectedAuthorizationGeneration:z.number().int().nonnegative().optional()}).strict();
export const mailboxDraftInputSchema=z.object({
  connectionId:z.uuid(),followupId:z.uuid(),expectedFollowupVersion:z.number().int().positive(),
  to:z.array(z.email()).min(1).max(20),subject:z.string().trim().min(1).max(500).refine(value=>!/[\r\n]/.test(value),'Mail subjects cannot contain line breaks.'),body:z.string().trim().min(1).max(25_000),
}).strict().refine(value=>new Set(value.to.map(email=>email.toLowerCase())).size===value.to.length,'Choose each recipient once.');
export const mailboxDraftSchema=z.object({
  id:z.uuid(),connectionId:z.uuid(),followupId:z.uuid(),accountId:z.uuid(),version:z.number().int().positive(),
  status:z.enum(['preview','dispatched','completed','unknown','failed']),to:z.array(z.email()),subject:z.string(),body:z.string(),
  selfEmail:z.email(),expiresAt:z.iso.datetime(),providerDraftId:z.string().optional(),error:z.string().optional(),sourceApplied:z.boolean().optional(),
});
