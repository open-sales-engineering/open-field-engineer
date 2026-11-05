import {z} from 'zod';

export const commercialSourceRefSchema=z.object({sourceId:z.uuid(),sourceGeneration:z.uuid(),expectedVersion:z.number().int().positive()}).strict();
export const commercialHistorySourceInputSchema=z.object({
  id:z.uuid().optional(),connectorId:z.uuid(),expectedVersion:z.number().int().nonnegative(),label:z.string().trim().min(1).max(200),
  accountIds:z.array(z.uuid()).min(1).max(5),nativeReadsConfirmed:z.literal(true),
}).strict().refine(value=>new Set(value.accountIds).size===value.accountIds.length,'Select each observed customer once.');
export const commercialHistorySourceSchema=z.object({
  id:z.uuid(),incarnation:z.uuid(),version:z.number().int().positive(),connectorId:z.uuid(),label:z.string(),accountIds:z.array(z.uuid()),
  actor:z.object({id:z.string(),organizationId:z.string(),email:z.email()}),
});
export const commercialObservationSchema=z.object({
  id:z.uuid(),sourceId:z.uuid(),sourceGeneration:z.uuid(),sourceVersion:z.number().int().positive(),sourceLabel:z.string(),observedAt:z.iso.datetime(),
  actor:z.object({id:z.string(),organizationId:z.string(),email:z.email()}),metric:z.literal('observed-linked-opportunity-value'),
  sourceIdentityHash:z.string().regex(/^[a-f0-9]{64}$/),
  accounts:z.array(z.object({accountId:z.uuid(),name:z.string(),crmAccountId:z.string(),totals:z.record(z.string(),z.number().finite().min(0)),observedCurrencies:z.array(z.string()),opportunityCount:z.number().int().nonnegative(),sourceHash:z.string().regex(/^[a-f0-9]{64}$/)})),
  coverage:z.string(),
});
export const commercialHistoryWorkspaceSchema=z.object({sources:z.array(commercialHistorySourceSchema),observations:z.array(commercialObservationSchema)});
