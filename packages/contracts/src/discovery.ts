import {z} from 'zod';

export const discoveryPurposeSchema=z.enum(['meeting','transcript','inbox','chat-request','reminder','issue-work','career-evidence','call-intelligence','prep-context','crm-commercial','release-contact','service-catalog']);
const field=z.string().max(500).refine(value=>!value||value.split('.').length<=20&&value.split('.').every(part=>/^(?:[A-Za-z_][A-Za-z0-9_]*|[0-9]+)$/.test(part)&&!['__proto__','prototype','constructor'].includes(part)),'Use a bounded dot-separated source field path.');
const argument=z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,99}$/).refine(value=>!['__proto__','prototype','constructor'].includes(value));
export const discoveryProfileInputSchema=z.object({
  id:z.uuid(),expectedVersion:z.number().int().nonnegative(),name:z.string().trim().min(1).max(200),
  purpose:discoveryPurposeSchema,connectorId:z.uuid(),toolName:z.string().min(1).max(200),
  accountId:z.uuid().optional(),callId:z.uuid().optional(),releaseId:z.uuid().optional(),
  extraArguments:z.record(argument,z.unknown()).default({}),
  bindings:z.record(argument,z.enum(['start','end','selfEmail','accountIdentity','meetingIdentity','releaseTitle'])).default({}),
  mapping:z.object({
    records:field,id:field.min(1),title:field.min(1),content:field.optional(),occurredAt:field.optional(),
    end:field.optional(),participants:field.optional(),requester:field.optional(),recipients:field.optional(),
    actionable:field.optional(),copied:field.optional(),url:field.optional(),meetingId:field.optional(),commercial:field.optional(),
    public:field.optional(),private:field.optional(),isDirect:field.optional(),isChannel:field.optional(),channelType:field.optional(),owner:field.optional(),dependencies:field.optional(),
  }).strict(),
}).strict().superRefine((value,context)=>{
  if(['crm-commercial','call-intelligence','prep-context'].includes(value.purpose)&&!value.accountId)context.addIssue({code:'custom',path:['accountId'],message:'This source requires one pinned customer.'});
  if(value.purpose==='transcript'&&!value.callId)context.addIssue({code:'custom',path:['callId'],message:'Targeted recovery requires one saved call.'});
  if(['release-contact','service-catalog'].includes(value.purpose)&&!value.releaseId)context.addIssue({code:'custom',path:['releaseId'],message:'Choose the release to enrich.'});
  if(Object.keys(value.bindings).some(key=>Object.hasOwn(value.extraArguments,key)))context.addIssue({code:'custom',path:['bindings'],message:'A derived argument cannot also be supplied manually.'});
});
export type DiscoveryProfileInput=z.infer<typeof discoveryProfileInputSchema>;
export const discoveryProfileSchema=z.object(discoveryProfileInputSchema.shape).omit({expectedVersion:true}).extend({version:z.number().int().positive()});
export type DiscoveryProfile=z.infer<typeof discoveryProfileSchema>;
export const discoveryWindowSchema=z.object({start:z.iso.datetime({offset:true}),end:z.iso.datetime({offset:true})}).strict().refine(value=>Date.parse(value.start)<Date.parse(value.end)&&Date.parse(value.end)-Date.parse(value.start)<=31*86400_000,'Use a positive discovery window of at most 31 days.');
export const commercialOpportunitySchema=z.object({
  id:z.string().min(1).max(200),accountId:z.string().min(1).max(200),stage:z.enum(['open','won','lost']),
  amount:z.number().finite().min(0).max(1e12),currency:z.string().regex(/^[A-Z]{3}$/),
  milestones:z.array(z.object({
    id:z.string().min(1).max(200),amount:z.number().finite().min(0).max(1e12),
    discountPercent:z.number().min(0).max(100).default(0),
    periodDays:z.number().int().positive().max(3660),yearDays:z.number().int().min(360).max(366),
  }).strict()).max(500).optional(),
}).strict();
export const commercialSnapshotSchema=z.object({
  accountId:z.string().min(1).max(200),paidSeats:z.number().int().nonnegative().max(1e9).optional(),
  segment:z.string().max(200).optional(),tier:z.string().max(200).optional(),
  opportunities:z.array(commercialOpportunitySchema).max(500),
}).strict();
export const verifiedCommercialSchema=commercialSnapshotSchema.extend({totals:z.record(z.string(),z.number().finite().min(0)),verifiedAt:z.iso.datetime(),sourceHash:z.string()});
export const discoveryRecordSchema=z.object({
  sourceId:z.string().min(1).max(500),title:z.string().min(1).max(200),content:z.string().max(250_000),
  occurredAt:z.iso.datetime({offset:true}),end:z.iso.datetime({offset:true}).optional(),url:z.url().optional(),
  participants:z.array(z.email()).max(100),requester:z.email().optional(),meetingId:z.string().max(500).optional(),
  accountIds:z.array(z.uuid()).max(100),commercial:verifiedCommercialSchema.optional(),
  owner:z.string().max(200).optional(),dependencies:z.array(z.string().min(1).max(200)).max(100).optional(),public:z.boolean().optional(),rankScore:z.number().int().nonnegative().optional(),
});
export type DiscoveryRecord=z.infer<typeof discoveryRecordSchema>;
export const discoveryCandidateSchema=z.object({
  id:z.uuid(),profileId:z.uuid(),purpose:discoveryPurposeSchema,version:z.number().int().positive(),
  status:z.enum(['pending','applied','dismissed']),record:discoveryRecordSchema,createdAt:z.iso.datetime(),
  targetId:z.uuid().optional(),
});
export const discoveryStateSchema=z.object({profiles:z.array(discoveryProfileSchema),candidates:z.array(discoveryCandidateSchema)});
