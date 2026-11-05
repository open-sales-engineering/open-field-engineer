import {z} from 'zod';

export const chatSettingsSchema=z.object({
  conversationIds:z.array(z.string().trim().min(1).max(500)).max(8).default([]),
  discoverConversations:z.boolean().default(true),allowPrivate:z.boolean().default(false),
  lookbackDays:z.number().int().min(1).max(14).default(3),maxConversations:z.number().int().min(1).max(8).default(3),
  retentionDays:z.number().int().min(1).max(90).default(14),
  maxMessages:z.number().int().min(1).max(50).default(15),maxThreads:z.number().int().min(0).max(5).default(2),
  customerRequests:z.boolean().default(true),internalRequests:z.boolean().default(true),privateTriage:z.boolean().default(false),
  allowPartial:z.boolean().default(false),
  automatic:z.boolean().default(false),intervalMinutes:z.number().int().min(15).max(10080).default(30),
}).strict().refine(value=>new Set(value.conversationIds).size===value.conversationIds.length,'Select each native conversation once.').refine(value=>value.discoverConversations||value.conversationIds.length>0,'Choose native conversation IDs or explicitly enable bounded discovery.').refine(value=>value.retentionDays>=value.lookbackDays,'Source retention must cover the selected native lookback.');
export const chatIdentitySchema=z.object({id:z.string().min(1).max(500),email:z.email(),namespace:z.string().min(1).max(500),workspaceUrl:z.url().optional()}).strict();
export const chatConnectionSchema=z.object({
  id:z.uuid(),incarnation:z.uuid(),provider:z.enum(['slack','teams']),label:z.string(),connected:z.boolean(),version:z.number().int().positive(),
  authorizationGeneration:z.number().int().nonnegative(),settings:chatSettingsSchema,self:chatIdentitySchema.optional(),
  lastScanAt:z.iso.datetime().optional(),coverage:z.string().optional(),
});
export const chatMessageSchema=z.object({
  id:z.uuid(),connectionId:z.uuid(),sourceId:z.string().regex(/^[a-f0-9]{64}$/),messageId:z.string(),conversationId:z.string(),conversationLabel:z.string(),threadId:z.string(),
  provider:z.enum(['slack','teams']),sender:z.email(),senderId:z.string(),self:chatIdentitySchema,occurredAt:z.iso.datetime(),text:z.string().max(25_000),url:z.url().optional(),
  privacy:z.enum(['public','private','direct']),kind:z.enum(['customer-request','internal-request','triage']),accountIds:z.array(z.uuid()).max(100),
  authorizationGeneration:z.number().int().nonnegative(),sourceGeneration:z.uuid(),sourceVersion:z.number().int().positive(),status:z.enum(['pending','applied','ignored']),version:z.number().int().positive(),
});
export const chatWorkspaceSchema=z.object({connections:z.array(chatConnectionSchema),messages:z.array(chatMessageSchema),createdConnectionId:z.uuid().optional()});
export const chatScanRequestSchema=z.object({connectionId:z.uuid(),sourceGeneration:z.uuid(),expectedVersion:z.number().int().positive(),expectedAuthorizationGeneration:z.number().int().nonnegative().optional()}).strict();
