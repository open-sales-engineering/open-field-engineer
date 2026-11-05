import {z} from 'zod';
import {generationSourcesSchema} from './generation.js';

export const preparationSettingsSchema=z.object({
  accountId:z.uuid(),providerId:z.uuid(),calendarIds:z.array(z.uuid()).min(1).max(5),timezone:z.string().min(1).max(100),
  leadHours:z.number().int().min(1).max(168).default(24),maxCalls:z.number().int().min(1).max(3).default(2),
  intervalMinutes:z.number().int().min(15).max(10080).default(30),enabled:z.boolean().default(false),continueOnError:z.boolean().default(false),
  generationSources:generationSourcesSchema.optional(),
}).strict().refine(value=>new Set(value.calendarIds).size===value.calendarIds.length,'Select each native calendar once.');
export const preparationPolicySchema=z.object({
  id:z.uuid(),incarnation:z.uuid(),version:z.number().int().positive(),label:z.string(),settings:preparationSettingsSchema,
});
export const preparationScoutSchema=z.object({policyId:z.uuid(),incarnation:z.uuid(),version:z.number().int().positive()}).strict();
export const preparationAdmissionSchema=preparationScoutSchema.extend({id:z.uuid()});
export const preparationWorkspaceSchema=z.object({
  policies:z.array(preparationPolicySchema),
  calendars:z.array(z.object({id:z.uuid(),label:z.string(),connected:z.boolean()})),
  admissions:z.array(z.object({id:z.uuid(),policyId:z.uuid(),callId:z.uuid(),title:z.string(),createdAt:z.iso.datetime(),scheduleId:z.uuid().optional(),jobId:z.uuid().optional(),status:z.enum(['queued','running','waiting_approval','completed','failed','cancelled','blocked']),error:z.string().optional()})),
});
