import {z} from 'zod';
import {commercialSourceRefSchema} from './commercial-history.js';
import {returnSourcesSchema} from './return-sources.js';

export const dailyRequestSchema=z.object({
  kind:z.enum(['morning','wrap-up','return']),date:z.iso.date().optional(),timezone:z.string().max(100),
  from:z.iso.date().optional(),through:z.iso.date().optional(),baselineId:z.uuid().optional(),
  weekdaysOnly:z.boolean().default(true),dueHour:z.number().int().min(0).max(23).default(9),
  leave:z.array(z.object({start:z.iso.date(),end:z.iso.date()}).strict().refine(value=>value.start<=value.end,'Leave end must not precede its start.')).max(30).default([]),
  commercialSources:z.array(commercialSourceRefSchema).max(3).default([]),
  commercialBaselineIds:z.array(z.uuid()).max(3).default([]),
  attendanceSources:z.array(z.object({sourceId:z.uuid(),sourceGeneration:z.uuid(),expectedVersion:z.number().int().positive()}).strict()).max(1).default([]),
  returnSources:returnSourcesSchema.optional(),
}).strict();
export const dailyPrioritySchema=z.object({id:z.uuid(),kind:z.enum(['prep','followup','reminder','github']),title:z.string(),accountId:z.uuid().optional(),score:z.number(),reason:z.string(),view:z.string()});
export const attendanceEvidenceSchema=z.object({sourceId:z.uuid(),sourceGeneration:z.uuid(),sourceVersion:z.number().int().positive(),sourceLabel:z.string(),remoteCallId:z.string(),url:z.url(),startedAt:z.iso.datetime(),checkedAt:z.iso.datetime(),actorId:z.string(),trustedEmail:z.email(),coverage:z.string()});
export const dailyRunSchema=z.object({id:z.uuid(),kind:z.enum(['morning','wrap-up','return']),date:z.iso.date(),timezone:z.string(),createdAt:z.iso.datetime(),priorities:z.array(dailyPrioritySchema),wrap:z.array(z.object({callId:z.uuid(),title:z.string(),accountId:z.uuid(),missingNotes:z.boolean(),attendance:z.enum(['recorded','native-confirmed']).default('recorded'),attendanceEvidence:attendanceEvidenceSchema.optional()})),changes:z.array(z.object({accountId:z.uuid(),name:z.string(),currency:z.string(),delta:z.number(),before:z.number(),after:z.number(),metric:z.string().optional()})),sections:z.array(z.object({title:z.string(),items:z.array(z.string()),coverage:z.string()})),coverage:z.string(),commercialObservationIds:z.array(z.uuid()).default([]),sourceBatchId:z.uuid().optional()});
