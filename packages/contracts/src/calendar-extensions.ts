import {z} from 'zod';

export const invitationResponseInputSchema=z.object({
  connectionId:z.uuid(),sourceId:z.string().min(1).max(500),expectedSourceHash:z.string().regex(/^[a-f0-9]{64}$/),
  response:z.enum(['accepted','tentative','declined']),comment:z.string().max(1000).default(''),sendResponse:z.boolean().default(true),
}).strict();
export const invitationResponseSchema=z.object({
  id:z.uuid(),connectionId:z.uuid(),sourceId:z.string(),title:z.string(),selfEmail:z.email(),organizerEmail:z.email(),
  start:z.iso.datetime({offset:true}),end:z.iso.datetime({offset:true}),
  response:z.enum(['accepted','tentative','declined']),comment:z.string(),sendResponse:z.boolean(),
  status:z.enum(['preview','dispatched','completed','unknown','failed','cancelled']),version:z.number().int().positive(),
  expiresAt:z.iso.datetime(),sourceVersion:z.string(),error:z.string().optional(),verification:z.string().optional(),
});
export const calendarAnalysisRequestSchema=z.object({
  timezone:z.string().min(1).max(100),mode:z.enum(['next-week','selected-week']).default('next-week'),start:z.iso.date().optional(),
  dueWeekday:z.number().int().min(1).max(7).default(5),dueHour:z.number().int().min(0).max(23).default(15),
}).strict().refine(value=>value.mode!=='selected-week'||Boolean(value.start),'Selected-week analysis requires its start date.');
export const calendarAnalysisSchema=z.object({
  id:z.uuid(),start:z.iso.date(),timezone:z.string(),version:z.number().int().positive(),acknowledged:z.boolean(),createdAt:z.iso.datetime(),
  eventRecords:z.number().int().nonnegative(),workdays:z.number().int().nonnegative(),busyMinutes:z.number().nonnegative(),
  focusGaps:z.array(z.object({start:z.string(),end:z.string(),label:z.string()})),conflicts:z.array(z.object({first:z.string(),second:z.string(),start:z.string(),end:z.string()})),
  summary:z.string(),coverage:z.string(),
});
export const alternateCalendarRequestSchema=z.object({profileId:z.uuid(),expectedVersion:z.number().int().positive(),start:z.iso.date(),timezone:z.string().min(1).max(100)}).strict();
export const alternateCalendarSchema=z.object({
  profileId:z.uuid(),sourceLabel:z.string(),start:z.iso.date(),timezone:z.string(),version:z.number().int().positive(),createdAt:z.iso.datetime(),
  events:z.array(z.object({sourceId:z.string(),title:z.string(),start:z.string(),end:z.string(),url:z.url().optional()})).max(500),coverage:z.string(),
});
