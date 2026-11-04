import {z} from 'zod';

export const gongIdSchema=z.string().regex(/^[0-9]{1,20}$/);
export const gongSettingsSchema=z.object({
  userId:gongIdSchema,workspaceId:gongIdSchema,crmSystem:z.enum(['Salesforce','HubSpot','MicrosoftDynamic','Generic']),
  timezone:z.string().min(1).max(100),hostedOnly:z.boolean().default(true),metadataPages:z.number().int().min(1).max(3).default(1),
  lookbackDays:z.number().int().min(1).max(14).default(7),maxCalls:z.number().int().min(1).max(5).default(3),
  automaticScout:z.boolean().default(false),automaticImport:z.boolean().default(false),intervalMinutes:z.number().int().min(30).max(10080).default(60),
  allowPartial:z.boolean().default(false),
}).strict();
export const gongSourceSchema=z.object({
  id:z.uuid(),incarnation:z.uuid(),connectorId:z.uuid(),version:z.number().int().positive(),label:z.string(),settings:gongSettingsSchema,
  self:z.object({id:gongIdSchema,email:z.email(),trustedEmail:z.email()}).optional(),lastScanAt:z.iso.datetime().optional(),
});
export const gongReadRequestSchema=z.object({
  sourceId:z.uuid(),sourceGeneration:z.uuid(),expectedVersion:z.number().int().positive(),mode:z.enum(['target','scout','account-context']),
  callId:z.uuid().optional(),expectedCallUpdatedAt:z.iso.datetime().optional(),remoteCallId:gongIdSchema.optional(),
  importTranscript:z.boolean().default(false),
  accountId:z.uuid().optional(),expectedAccountUpdatedAt:z.iso.datetime().optional(),
}).strict().superRefine((value,context)=>{
  if(value.mode==='target'&&(!value.callId||!value.expectedCallUpdatedAt))context.addIssue({code:'custom',message:'Choose the exact saved call and its current version.'});
  if(value.mode==='account-context'&&(!value.accountId||!value.expectedAccountUpdatedAt))context.addIssue({code:'custom',message:'Choose the exact current commercial customer.'});
  if(value.mode==='scout'&&(value.callId||value.accountId||value.remoteCallId))context.addIssue({code:'custom',message:'Native scouting derives its own bounded owned-call scope.'});
  if(value.importTranscript&&value.mode!=='target')context.addIssue({code:'custom',message:'Explicit import belongs to one target call; scouting follows its separately saved import policy.'});
});
export const gongEvidenceSchema=z.object({
  id:z.uuid(),sourceId:z.uuid(),sourceGeneration:z.uuid(),sourceVersion:z.number().int().positive(),accountId:z.uuid(),callId:z.uuid().optional(),
  remoteCallId:gongIdSchema,title:z.string(),url:z.url(),started:z.iso.datetime(),duration:z.number().int().positive(),
  self:z.object({id:gongIdSchema,email:z.email(),trustedEmail:z.email()}),customerEmails:z.array(z.email()).min(1).max(100),
  crmAccountId:z.string(),crmSystem:z.string(),commercialVerifiedAt:z.iso.datetime(),attended:z.literal(true),
  content:z.string().max(250_000),contentHash:z.string(),unknownSpeakers:z.array(z.string()).max(100),
  coverage:z.string(),status:z.enum(['pending','imported']),version:z.number().int().positive(),transcriptId:z.uuid().optional(),createdAt:z.iso.datetime(),
});
export const gongWorkspaceSchema=z.object({sources:z.array(gongSourceSchema),evidence:z.array(gongEvidenceSchema)});
