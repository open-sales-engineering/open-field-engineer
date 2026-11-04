import {z} from 'zod';

export const nativeSourceRequestSchema=z.object({
  purpose:z.enum(['crm-lookup','crm-commercial','crm-team','plan-verify','plan-note','feedback-search','feedback-issue']),
  connectorId:z.uuid(),teamAction:z.enum(['inspect','assign','unassign']).default('inspect'),
  role:z.string().trim().min(1).max(200).optional(),issueUrl:z.url().optional(),
  expectedPlanVersion:z.number().int().nonnegative().optional(),callId:z.uuid().optional(),
  feedbackId:z.uuid().optional(),expectedFeedbackVersion:z.number().int().positive().optional(),
  issueType:z.string().trim().min(1).max(100).optional(),body:z.string().trim().min(1).max(12_000).optional(),
}).strict().superRefine((value,context)=>{
  if(value.purpose==='plan-verify'&&!value.issueUrl)context.addIssue({code:'custom',path:['issueUrl'],message:'Choose the exact customer account-plan issue URL.'});
  if(value.purpose==='plan-note'&&!value.callId)context.addIssue({code:'custom',path:['callId'],message:'Choose the saved call note to publish.'});
  if(value.purpose.startsWith('feedback-')&&(!value.feedbackId||!value.expectedFeedbackVersion))context.addIssue({code:'custom',path:['feedbackId'],message:'Choose current source-backed feedback before native issue lookup.'});
});
export const nativeActionRequestSchema=z.object({id:z.uuid(),expectedVersion:z.number().int().positive(),confirmed:z.literal(true),reconcile:z.boolean().default(false)}).strict();
export const nativeActionSchema=z.object({
  id:z.uuid(),accountId:z.uuid(),connectorId:z.uuid(),
  kind:z.enum(['crm-team-assign','crm-team-unassign','account-plan-note','feedback-issue']),
  status:z.enum(['ready','dispatched','completed','unknown','failed']),
  version:z.number().int().positive(),title:z.string(),preview:z.record(z.string(),z.unknown()),
  expiresAt:z.iso.datetime(),createdAt:z.iso.datetime(),error:z.string().optional(),result:z.record(z.string(),z.unknown()).optional(),
});
export const accountPlanSchema=z.object({
  accountId:z.uuid(),connectorId:z.uuid(),ownerId:z.uuid(),url:z.url(),number:z.number().int().positive(),
  title:z.string().min(1).max(500),version:z.number().int().positive(),verifiedAt:z.iso.datetime(),
});
export const nativeSourceResultSchema=z.object({
  purpose:nativeSourceRequestSchema.shape.purpose,actionId:z.uuid().optional(),proposalId:z.uuid().optional(),
  self:z.object({id:z.string(),email:z.email()}).optional(),roles:z.array(z.string()).optional(),
  members:z.array(z.object({id:z.string(),role:z.string()})).optional(),
  issues:z.array(z.object({number:z.number().int().positive(),title:z.string(),url:z.url(),type:z.string().optional()})).optional(),
  issueTypes:z.array(z.string()).optional(),coverage:z.string(),
});
