import { z } from 'zod';
import {generationSummarySchema} from './generation.js';
import {accountStatusSchema,engagementKindSchema,stageOutcomeSchema} from './index.js';
import {topicDataSchema} from './company.js';
export * from './company.js';
export * from './demo.js';
export * from './discovery.js';
export * from './customer-data.js';
export * from './ui.js';
export * from './intent.js';
export * from './daily.js';
export * from './native.js';
export * from './mailbox.js';
export * from './calendar-extensions.js';
export * from './portability.js';
export * from './career-evidence.js';
export * from './notes.js';
export * from './github-work.js';
export * from './chats.js';
export * from './source-admission.js';
export * from './gong.js';
export * from './generation.js';
export * from './preparation.js';
export * from './commercial-history.js';
export * from './return-sources.js';
export * from './source-planning.js';
export * from './model-capabilities.js';
export * from './desktop.js';
export * from './diagnostics.js';
export * from './custody.js';
export * from './desktop-preferences.js';
export * from './updates.js';
export * from './version.js';
export * from './operator.js';
import {callNoteTemplateSchema,defaultCallNoteTemplate} from './notes.js';

const id = z.uuid();
const title = z.string().trim().min(1).max(200);
const text = z.string().max(40_000);
export const normalizeCustomerName=(value:string)=>value.normalize('NFC').trim().replace(/\s+/g,' ').toLowerCase();
export const demoStatusSchema=z.enum(['draft','ready','archived']);
const demoFields={
  name:title,environment:z.string().trim().max(200),status:demoStatusSchema,
  url:z.union([z.literal(''),z.url().refine(value=>{const url=URL.parse(value);return Boolean(url&&['http:','https:'].includes(url.protocol)&&!url.username&&!url.password);},'Use an HTTP(S) reference link without embedded credentials.')]),
  notes:text,
};
export const demoInputSchema=z.object({
  id,expectedVersion:z.number().int().nonnegative(),...demoFields,
  customer:z.discriminatedUnion('type',[z.object({type:z.literal('existing'),id}).strict(),z.object({type:z.literal('name'),name:title}).strict()]),
  callId:id.optional(),
}).strict();
export type DemoInput=z.infer<typeof demoInputSchema>;
export const demoSchema=z.object({
  id,accountId:id,callId:id,...demoFields,version:z.number().int().positive(),
  customerName:title,callTitle:title,callDate:z.string(),callStatus:z.enum(['draft','scheduled','completed']),
  createdAt:z.iso.datetime(),updatedAt:z.iso.datetime(),
});
export type Demo=z.infer<typeof demoSchema>;
export const demoListSchema=z.object({records:z.array(demoSchema).max(50),total:z.number().int().nonnegative(),page:z.number().int().positive(),pageSize:z.literal(50)});
export const demoSaveResultSchema=z.object({demo:demoSchema,created:z.object({customer:z.boolean(),call:z.boolean()})});
export const careerKindSchema = z.enum(['period','question','source','answer','proposal','brag','goal','contribution','weekly']);
export type CareerKind = z.infer<typeof careerKindSchema>;
export const careerFields = {
  period: z.object({ label:title,start:z.iso.date(),end:z.iso.date() }).refine((value)=>value.start<=value.end,'The period end must not precede its start.'),
  question: z.object({ prompt:z.string().trim().min(1).max(4000),order:z.number().int().min(0).max(1000).default(0) }),
  source: z.object({
    title,content:text,sourceType:z.enum(['manual','engagement','artifact','brag','external']),sourceId:id.optional(),
    url:z.union([z.literal(''),z.url()]).optional(),occurredAt:z.iso.date().optional(),
    provenance:z.object({sourceKey:z.string(),sourceLabel:z.string(),capturedAt:z.iso.datetime(),limitations:z.string(),userEdited:z.boolean().default(false)}).strict().optional(),
  }),
  answer: z.object({periodId:id,questionId:id,content:text,sourceIds:z.array(id).max(30)}),
  proposal: z.object({
    periodId:id,questionId:id,content:text,sourceIds:z.array(id).max(30),baseAnswerVersion:z.number().int().nonnegative(),
    questionHash:z.string(),periodHash:z.string(),sourceVersions:z.record(z.uuid(),z.number().int().positive()),status:z.enum(['pending','applied','discarded']),
  }),
  brag: z.object({
    title,description:text,date:z.iso.date(),sourceType:z.enum(['manual','engagement','artifact','task','feedback','event','followup']),
    sourceId:id,evidenceUrl:z.union([z.literal(''),z.url()]),evidenceLabel:z.string().max(300),sourceDetached:z.boolean().default(false),
  }),
  goal: z.object({title,description:text,targetDate:z.iso.date().optional(),manualProgress:z.number().min(0).max(100).optional(),status:z.enum(['active','achieved','archived'])}),
  contribution: z.object({goalId:id,bragId:id.optional(),description:z.string().min(1).max(4000),points:z.number().min(0).max(100),sourceDetached:z.boolean().default(false)}),
  weekly: z.object({weekOf:z.iso.date(),timezone:z.string().optional(),title,bullets:z.array(z.object({text:z.string().min(1).max(2000),sourceIds:z.array(id).min(1).max(20)})).min(5).max(8)}),
} as const;
export const careerMutationSchema = z.object({
  kind:careerKindSchema,id:id.optional(),expectedVersion:z.number().int().positive().optional(),
  data:z.record(z.string(),z.unknown()),
}).strict();
export const careerRecordSchema = z.object({
  id,kind:careerKindSchema,data:z.record(z.string(),z.unknown()),version:z.number().int().positive(),
  createdAt:z.iso.datetime(),updatedAt:z.iso.datetime(),
});
export type CareerRecord = z.infer<typeof careerRecordSchema>;
export const careerFileSchema=z.object({path:z.string(),status:z.enum(['ready','conflict','external','error']),version:z.number().int().positive(),desiredHash:z.string(),diskHash:z.string().nullable(),updatedAt:z.string()});
export const careerFileVersionSchema=z.object({id:z.uuid(),path:z.string(),content:z.string(),hash:z.string(),origin:z.enum(['records','external']),createdAt:z.string()});
export const weeklyCatchUpInputSchema=z.object({fromWeek:z.iso.date(),timezone:z.string().min(1).max(100),providerId:id,retryFailed:z.boolean().default(false)}).strict();
export const weeklyCatchUpResultSchema=z.object({queuedWeeks:z.array(z.iso.date()),remainingWeeks:z.array(z.iso.date()),coverage:z.string()});
export const weeklyQueueSchema=z.array(z.object({id,weekOf:z.iso.date(),timezone:z.string(),enabled:z.boolean(),attempts:z.number().int().nonnegative(),error:z.string().optional(),jobId:id.optional(),jobStatus:z.enum(['queued','running','waiting_approval','completed','failed','cancelled']).optional()}));
export interface CareerState { records: CareerRecord[]; revision?:number; files?:z.infer<typeof careerFileSchema>[] }
export const careerStateSchema = z.object({records:z.array(careerRecordSchema),revision:z.number().int().nonnegative().default(0),files:z.array(careerFileSchema).default([])});
export const careerReviewSchema = z.object({expectedVersion:z.number().int().positive(),action:z.enum(['apply','discard']),content:text.optional()}).strict();
export const catalogKindSchema=z.enum(['period','executive','territory','topic','competitor','partner','status','stage','engagement-type']);
export const catalogFields={
  period:z.object({label:title,type:z.enum(['year','half','quarter']),start:z.iso.date(),end:z.iso.date(),parentId:id.optional()}),
  executive:z.object({name:title,email:z.union([z.literal(''),z.email()]),territoryId:id.optional(),active:z.boolean()}),
  territory:z.object({name:title}),
  topic:topicDataSchema,
  competitor:z.object({name:title,category:z.string().max(100),tier:z.number().int().min(1).max(10).optional(),aliases:z.array(title).max(30).optional()}),
  partner:z.object({name:title,website:z.union([z.literal(''),z.url()])}),
  status:z.object({name:title,semanticStatus:accountStatusSchema}),
  stage:z.object({name:title,outcome:stageOutcomeSchema}),
  'engagement-type':z.object({name:title}),
} as const;
// Display name of a workspace-defined value, or the capitalized built-in value when none is assigned.
export function catalogLabel(catalog:readonly{id:string;data:Record<string,unknown>}[],id:string|null|undefined,builtIn:string){
  const name=id?catalog.find(row=>row.id===id)?.data.name:undefined;
  return typeof name==='string'?name:`${builtIn.charAt(0).toUpperCase()}${builtIn.slice(1)}`;
}
export const catalogRecordSchema=z.object({id,kind:catalogKindSchema,data:z.record(z.string(),z.unknown()),version:z.number().int().positive()});
export const catalogMutationSchema=z.object({id:id.optional(),kind:catalogKindSchema,data:z.record(z.string(),z.unknown()),expectedVersion:z.number().int().positive().optional()}).strict();
export const fiscalYearSchema=z.object({label:title,start:z.iso.date(),carryForward:z.boolean()}).strict();
export const crmCandidateSchema=z.object({
  accountId:z.string().min(1).max(200),name:title,
  annualRevenue:z.number().finite().min(0).max(1e12).optional(),
  currency:z.string().regex(/^[A-Z]{3}$/).optional(),
  website:z.string().max(2000).optional(),accountUrl:z.string().max(2000).optional(),
});
export const crmProposalSchema=z.object({
  id:z.uuid(),accountId:z.uuid(),connectorId:z.uuid(),status:z.enum(['pending','applied','discarded']),
  candidates:z.array(crmCandidateSchema).max(30),createdAt:z.string(),
});
export const integrationExecutionSchema=z.object({transport:z.enum(['api','mcp']),connectorId:z.uuid(),operationName:z.string().min(1).max(200)});
export type IntegrationExecution=z.infer<typeof integrationExecutionSchema>;
const ticketFieldPath=z.string().max(500).refine(value=>!value||value.split('.').length<=20&&value.split('.').every(key=>/^(?:[A-Za-z_][A-Za-z0-9_]*|[0-9]+)$/.test(key)&&!['__proto__','prototype','constructor'].includes(key)),'Use dot-separated field names without prototype keys.');
const zendeskId=z.string().regex(/^[1-9][0-9]{0,19}$/,'Use a positive Zendesk ID.');
export const ticketSourceProfileSchema=z.object({
  connectorId:id,toolName:title,organizationId:zendeskId,
  organizationName:z.string().trim().max(200).optional(),
  zendeskUrl:z.url().refine(value=>{
    const url=URL.parse(value);return url!==null&&url.protocol==='https:'&&!url.username&&!url.password&&url.pathname==='/'&&!url.search&&!url.hash;
  },'Use your credential-free HTTPS Zendesk site origin.'),
  lookupParameter:z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,100}$/).refine(value=>!['__proto__','prototype','constructor'].includes(value)),
  lookupMode:z.enum(['number','text','search']),
  extraArguments:z.record(z.string(),z.unknown()),
  mapping:z.object({
    recordsPath:ticketFieldPath,idPath:ticketFieldPath.min(1),organizationIdPath:ticketFieldPath.min(1),
    subjectPath:ticketFieldPath.min(1),statusPath:ticketFieldPath.min(1),
    priorityPath:ticketFieldPath.optional(),assigneePath:ticketFieldPath.optional(),updatedAtPath:ticketFieldPath.optional(),
  }).strict(),
}).strict().superRefine((value,context)=>{
  if(value.lookupMode==='search'&&(!value.organizationName||/["\\\r\n]/.test(value.organizationName)))context.addIssue({code:'custom',path:['organizationName'],message:'Search needs the exact Zendesk organization name, without quotes, backslashes or line breaks.'});
});
export type TicketSourceProfile=z.infer<typeof ticketSourceProfileSchema>;
export const zendeskTicketSchema=z.object({
  id:zendeskId,organizationId:zendeskId,subject:z.string().trim().min(1).max(2000),status:z.string().trim().min(1).max(100),
  priority:z.enum(['low','normal','high','urgent']).nullable(),assignee:z.string().max(500).nullable(),
  updatedAt:z.iso.datetime().nullable(),url:z.url(),
});
export const ticketSnapshotSchema=z.object({
  runId:id,fetchedAt:z.iso.datetime(),tickets:z.array(zendeskTicketSchema).max(500),coverage:z.string().max(1000),
  execution:integrationExecutionSchema.optional(),
});
export const ticketSourceSchema=z.object({
  id,accountId:id,version:z.number().int().positive(),profile:ticketSourceProfileSchema,snapshot:ticketSnapshotSchema.nullable(),
});
export type TicketSource=z.infer<typeof ticketSourceSchema>;
export const ticketWorkspaceSchema=z.object({source:ticketSourceSchema.nullable()});
export const ticketSourceSaveSchema=z.object({
  sourceId:id.optional(),expectedVersion:z.number().int().nonnegative(),profile:ticketSourceProfileSchema,
}).strict().refine(value=>(value.expectedVersion===0)===!value.sourceId,'Provide the current source identity and version when updating an existing mapping.');
export const transcriptInputSchema=z.object({
  content:z.string().min(1).max(250_000),
  sourceType:z.enum(['manual','upload','mcp']),
  sourceRef:z.string().max(1000).optional(),
  expectedCallUpdatedAt:z.iso.datetime().optional(),
}).strict();
export const transcriptSchema=z.object({
  id:z.uuid(),callId:z.uuid(),accountId:z.uuid(),content:z.string(),sourceType:z.string(),sourceRef:z.string().optional(),contentHash:z.string(),createdAt:z.string(),
});
export const documentInputSchema=z.object({
  id:z.uuid().optional(),accountId:z.uuid().optional(),
  title:z.string().trim().min(1).max(200),
  path:z.string().min(1).max(300).refine((value)=>value.endsWith('.md')&&value.split('/').length<=8&&value.split('/').every((part)=>/^[A-Za-z0-9][A-Za-z0-9._ -]*$/.test(part)),'Use a relative Markdown path with no hidden, parent or absolute segments.'),
  content:z.string().max(500_000),
  kind:z.enum(['knowledge','call-notes','call-prep','report']),
  expectedVersion:z.number().int().positive().optional(),
}).strict();
export const documentSchema=z.object({
  id:z.uuid(),accountId:z.uuid().optional(),title:z.string(),path:z.string(),content:z.string(),kind:z.string(),contentHash:z.string(),
  version:z.number().int().positive(),projection:z.enum(['pending','ready','error','conflict']),updatedAt:z.string(),
  archived:z.boolean().default(false),
});
export const followupInputSchema=z.object({
  title,body:z.string().max(40_000),status:z.enum(['pending','sent','replied']),
  channel:z.enum(['email','slack','teams']),dueDate:z.iso.date().optional(),
  tasks:z.array(z.object({id:z.uuid(),title:z.string().min(1).max(500),done:z.boolean()})).max(50),
  expectedVersion:z.number().int().positive(),
}).strict();
export const followupSchema=followupInputSchema.omit({expectedVersion:true}).extend({
  id:z.uuid(),accountId:z.uuid(),callId:z.uuid().optional(),transcriptId:z.uuid().optional(),documentId:z.uuid().optional(),documentEvidence:z.object({version:z.number().int().positive(),contentHash:z.string().regex(/^[a-f0-9]{64}$/)}).strict().optional(),sourceQuote:z.string(),version:z.number().int().positive(),createdAt:z.string(),updatedAt:z.string(),
  sourceRef:z.string().optional(),requester:z.email().optional(),recipient:z.email().optional(),
  mailbox:z.object({connectionId:id,provider:z.enum(['google','outlook']),threadId:z.string().max(500),selfEmail:z.email(),requesters:z.array(z.email()).max(20)}).strict().optional(),
  mailboxDraft:z.object({id,providerId:z.string().max(500),createdAt:z.iso.datetime(),sent:z.literal(false)}).strict().optional(),
  replyEvidence:z.object({connectionId:id,messageId:z.string().max(500),receivedAt:z.iso.datetime(),sender:z.email()}).strict().optional(),
});
export const feedbackSchema=z.object({
  id:z.uuid(),accountId:z.uuid(),callId:z.uuid(),transcriptId:z.uuid().optional(),documentId:z.uuid().optional(),documentEvidence:z.object({version:z.number().int().positive(),contentHash:z.string().regex(/^[a-f0-9]{64}$/)}).strict().optional(),type:z.enum(['feature-request','pain-point','bug']),
  resolutionEvidence:z.object({issueUrl:z.url(),closedAt:z.iso.datetime().optional(),checkedAt:z.iso.datetime(),releases:z.array(z.object({url:z.url(),title:z.string(),prerelease:z.boolean()})).max(20),basis:z.literal('user-reviewed-native-issue-closure')}).strict().optional(),
  title,detail:z.string(),sourceQuote:z.string(),status:z.enum(['draft','reviewed','linked','resolved']),
  issueUrl:z.string().optional(),version:z.number().int().positive(),createdAt:z.string(),
});
export const releaseSourceInputSchema=z.object({
  id:z.uuid().optional(),name:title,url:z.url(),format:z.enum(['json-feed','rss-atom']),enabled:z.boolean(),
  expectedVersion:z.number().int().positive().optional(),
}).strict();
export const releaseSourceSchema=releaseSourceInputSchema.omit({expectedVersion:true}).required({id:true}).extend({version:z.number().int().positive().default(1)});
export const releaseSchema=z.object({
  id:z.uuid(),sourceId:z.uuid(),title:z.string(),url:z.url(),publishedAt:z.string().optional(),summary:z.string(),
  stage:z.enum(['private-preview','public-preview','ga','deprecation','paused']),
  favorite:z.boolean(),owner:z.string(),contactUrl:z.string(),notes:z.string(),firstSeen:z.string(),
  version:z.number().int().positive().default(1),plannedShipDate:z.iso.date().optional(),shipMoves:z.number().int().nonnegative().default(0),
  confidence:z.enum(['unknown','low','medium','high']).default('unknown'),confidenceReason:z.string().default(''),discoverySuppressed:z.boolean().default(false),
  valueSummary:z.object({text:z.string(),createdAt:z.string(),sourceHash:z.string()}).optional(),
  serviceDependencies:z.array(z.string()).default([]),metadataEvidence:z.array(z.object({sourceId:z.string(),url:z.string().optional(),fetchedAt:z.string()})).default([]),
});
export const calendarConnectionSchema=z.object({id:z.uuid(),provider:z.enum(['google','outlook']),label:title,connected:z.boolean(),writeEnabled:z.boolean(),authorizationGeneration:z.number().int().nonnegative().default(0)});
export const calendarEventSchema=z.object({
  id:z.uuid(),connectionId:z.uuid(),sourceId:z.string(),title:z.string(),start:z.iso.datetime({offset:true}),end:z.iso.datetime({offset:true}),
  allDay:z.boolean(),busy:z.boolean(),url:z.string().optional(),status:z.string(),
  participants:z.array(z.email()).max(100).default([]),organizerEmail:z.email().optional(),selfEmail:z.email().optional(),
  meetingUrl:z.url().optional(),meetingIdentity:z.string().max(500).optional(),sourceVersion:z.string().max(500).optional(),
  dayOff:z.boolean().default(false),startDate:z.iso.date().optional(),endDate:z.iso.date().optional(),
  sourceHash:z.string().optional(),correctionVersion:z.number().int().nonnegative().default(0),localDeleted:z.boolean().default(false),
  invitation:z.boolean().default(false),responseStatus:z.string().max(100).optional(),
});
export const calendarWeekSchema=z.object({start:z.iso.date(),timezone:z.string(),revision:z.number().int().nonnegative().default(0),events:z.array(calendarEventSchema),suggestions:z.array(z.object({start:z.string(),end:z.string(),label:z.string()})),days:z.array(z.object({date:z.iso.date(),start:z.string(),end:z.string(),workday:z.boolean()})).default([])});
export const calendarCorrectionSchema=z.object({
  connectionId:z.uuid(),sourceId:z.string().min(1).max(500),expectedVersion:z.number().int().nonnegative(),expectedSourceHash:z.string(),
  changes:z.object({title:z.string().trim().min(1).max(200).optional(),start:z.iso.datetime({offset:true}).optional(),end:z.iso.datetime({offset:true}).optional(),busy:z.boolean().optional(),dayOff:z.boolean().optional(),localDeleted:z.boolean().optional()}).strict(),
  move:z.object({date:z.iso.date(),time:z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),timezone:z.string().max(100)}).strict().optional(),
}).strict().refine(value=>Object.keys(value.changes).length>0||Boolean(value.move),'Provide at least one local correction.');
export const meetingInventorySchema=z.object({
  id:z.uuid(),createdAt:z.iso.datetime(),expiresAt:z.iso.datetime(),start:z.iso.date(),timezone:z.string(),
  rows:z.array(z.object({event:calendarEventSchema,sourceKey:z.string(),selfEmail:z.email(),matches:z.array(z.uuid()),unknownDomains:z.array(z.string()),topics:z.array(z.string()),topicIds:z.array(z.uuid()).default([]),imported:z.boolean(),kind:engagementKindSchema})).max(1000),
});
export const calendarActionInputSchema=z.object({
  connectionId:z.uuid(),title:z.string().trim().min(1).max(200),description:z.string().max(4000),
  start:z.iso.datetime({offset:true}),end:z.iso.datetime({offset:true}),timezone:z.string(),
}).strict();
export const calendarActionSchema=calendarActionInputSchema.extend({
  id:z.uuid(),status:z.enum(['preview','dispatched','completed','unknown','failed','cancelled']),
  expiresAt:z.string(),conflicts:z.array(z.string()),providerEventId:z.string().optional(),
  authorizationGeneration:z.number().int().nonnegative().optional(),
});
export const reminderInputSchema=z.object({
  id:z.uuid().optional(),title,description:z.string().max(4000),priority:z.enum(['urgent','high','medium','low']),
  status:z.enum(['open','completed','dismissed']),dueDate:z.iso.date().optional(),snoozedUntil:z.iso.datetime().optional(),
  snoozeDays:z.number().int().min(1).max(365).optional(),
  sourceRef:z.string().max(1000).optional(),expectedVersion:z.number().int().positive().optional(),
}).strict();
export const reminderSchema=reminderInputSchema.omit({expectedVersion:true,snoozeDays:true}).required({id:true}).extend({position:z.number().int(),version:z.number().int().positive(),updatedAt:z.string()});
export const scheduleSchema=z.object({id:z.uuid(),name:title,intervalMinutes:z.number().int().min(15).max(10080),enabled:z.boolean(),nextRunAt:z.string(),lastJobId:z.string().optional(),error:z.string().optional(),runOnce:z.boolean().default(false),position:z.number().int().nonnegative().default(0)});
export const rfiDocumentInputSchema=z.object({id:id.optional(),title,accountId:id.optional(),description:z.string().max(4000),expectedVersion:z.number().int().positive().optional()}).strict();
export const rfiDocumentSchema=rfiDocumentInputSchema.omit({expectedVersion:true}).required({id:true}).extend({version:z.number().int().positive(),updatedAt:z.string()});
export const rfiQuestionInputSchema=z.object({id:id.optional(),documentId:id,question:z.string().trim().min(1).max(4000),category:z.string().max(200),answer:text,status:z.enum(['unanswered','draft','reviewed']),expectedVersion:z.number().int().positive().optional()}).strict();
export const rfiQuestionSchema=rfiQuestionInputSchema.omit({expectedVersion:true}).required({id:true}).extend({sourceIds:z.array(id),version:z.number().int().positive()});
export const rfiSourceInputSchema=z.object({documentId:id,title,content:z.string().trim().min(1).max(500_000),url:z.union([z.literal(''),z.url()])}).strict();
export const rfiSourceSchema=rfiSourceInputSchema.extend({id,contentHash:z.string(),version:z.number().int().positive()});
export const rfiProposalSchema=z.object({id,documentId:id,questionId:id,answer:text,citations:z.array(z.object({sourceId:id,quote:z.string().min(12).max(4000)})).max(30),status:z.enum(['pending','applied','discarded']),version:z.number().int().positive()});
export const rfiStateSchema=z.object({documents:z.array(rfiDocumentSchema),questions:z.array(rfiQuestionSchema),sources:z.array(rfiSourceSchema),proposals:z.array(rfiProposalSchema)});
export const memoryPurposeSchema=z.enum(['work','career']);
export const manualMemoryInputSchema=z.object({id:z.uuid().optional(),purpose:memoryPurposeSchema,accountId:z.uuid().optional(),kind:z.enum(['fact','preference']),content:z.string().trim().min(1).max(12_000),expectedVersion:z.number().int().positive().optional()}).strict();
export const memorySourceTypes=['account','engagement','opportunity','task','followup','feedback','rfi-answer','event','chat','career-answer','career-brag'] as const;
export const memoryEntrySchema=z.object({
  id,purpose:memoryPurposeSchema,accountId:id.optional(),kind:z.enum(['fact','preference']),content:z.string().max(12_000),sourceType:z.string(),sourceId:id,
  pinned:z.boolean(),expiresAt:z.string().optional(),version:z.number().int().positive(),updatedAt:z.string(),
  excludedForCustomer:z.boolean().default(false),
});
export const writingProposalSchema=z.object({id,kind:z.enum(['followup-refine','style-analyze']),accountId:id.optional(),followupId:id.optional(),content:z.string().max(40_000),status:z.enum(['pending','applied','discarded']),version:z.number().int().positive(),createdAt:z.iso.datetime(),sourceEvidence:generationSummarySchema.optional()});
export const workflowKeySchema=z.enum(['chat','research','cfp-research','career-draft','weekly-impact','call-prep','followup-extract','feedback-extract','followup-refine','style-analyze','rfi-answer']);
export const customizationSchema=z.object({
  modelTiers:z.object({fast:id.optional(),balanced:id.optional(),deep:id.optional()}).default({}),
  prompts:z.partialRecord(workflowKeySchema,z.string().max(6000)).default({}),
  noteTemplate:callNoteTemplateSchema.default(defaultCallNoteTemplate),
  maxToolCalls:z.number().int().min(1).max(48).default(12),
  maxSteps:z.number().int().min(1).max(24).default(8),
  runTimeoutSeconds:z.number().int().min(60).max(1800).default(600),
  requestTimeoutSeconds:z.number().int().min(10).max(300).default(90),
  memory:z.object({
    enabled:z.boolean().default(true),workRetentionDays:z.number().int().min(1).max(730).default(180),careerRetentionDays:z.number().int().min(1).max(1095).default(365),
    typePolicies:z.partialRecord(z.enum(memorySourceTypes),z.object({retentionDays:z.number().int().min(1).max(1095),cap:z.number().int().min(1).max(2000)}).strict()).default({}),
  }).default({enabled:true,workRetentionDays:180,careerRetentionDays:365,typePolicies:{}}),
});
export const customizationStateSchema=z.object({settings:customizationSchema,version:z.number().int().nonnegative()});
const fieldEventFields=z.object({
  id:id.optional(),title,kind:z.enum(['conference','onsite','workshop','executive-briefing','webinar','other']),
  start:z.iso.date(),end:z.iso.date(),location:z.string().max(500),accountIds:z.array(id).max(100),attendees:z.number().int().min(0).max(1_000_000),
  notes:text,outcomes:text,expectedVersion:z.number().int().positive().optional(),
  impact:z.enum(['low','medium','high','unspecified']).optional(),sentiment:z.enum(['positive','neutral','negative','mixed','unrecorded']).optional(),
}).strict();
export const fieldEventInputSchema=fieldEventFields.refine((value)=>value.start<=value.end,'The event end must not precede its start.');
export const fieldEventSchema=fieldEventFields.omit({expectedVersion:true}).required({id:true}).extend({version:z.number().int().positive(),updatedAt:z.string()});
export const analyticsSchema=z.object({
  accounts:z.number().int().nonnegative(),atRisk:z.number().int().nonnegative(),calls:z.number().int().nonnegative(),callMinutes:z.number().nonnegative(),events:z.number().int().nonnegative(),
  pipeline:z.array(z.object({currency:z.string(),open:z.number().nonnegative(),won:z.number().nonnegative(),lost:z.number().nonnegative()})),
  monthlyCalls:z.array(z.object({month:z.string(),count:z.number().int().nonnegative()})),
  followups:z.array(z.object({status:z.string(),count:z.number().int().nonnegative()})),
  feedback:z.array(z.object({type:z.string(),count:z.number().int().nonnegative()})),
  coverage:z.string(),
  charts:z.object({topics:z.array(z.object({key:z.string(),label:z.string(),count:z.number().int().nonnegative()})),territories:z.array(z.object({key:z.string(),label:z.string(),count:z.number().int().nonnegative()})),competitors:z.array(z.object({key:z.string(),label:z.string(),count:z.number().int().nonnegative()})),sources:z.array(z.object({key:z.string(),label:z.string(),count:z.number().int().nonnegative()}))}).optional(),
  deltas:z.object({previousStart:z.string(),previousEnd:z.string(),calls:z.number().int(),callMinutes:z.number(),events:z.number().int()}).optional(),
  rag:z.enum(['unknown','green','amber','red']).optional(),insight:z.string().optional(),
});
