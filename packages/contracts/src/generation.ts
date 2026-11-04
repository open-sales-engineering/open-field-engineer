import {z} from 'zod';

export const generationSourcesSchema=z.object({
  profiles:z.array(z.object({id:z.uuid(),incarnation:z.uuid(),version:z.number().int().positive()}).strict()).max(4).default([]),
  recordings:z.array(z.object({sourceId:z.uuid(),sourceGeneration:z.uuid(),expectedVersion:z.number().int().positive()}).strict()).max(1).default([]),
  incidents:z.array(z.object({id:z.uuid(),incarnation:z.uuid(),version:z.number().int().positive()}).strict()).max(3).default([]),
  lookbackDays:z.number().int().min(1).max(31).default(14),allowPartial:z.boolean().default(false),
  sharedContextConfirmed:z.literal(true),
}).strict().superRefine((value,context)=>{
  for(const rows of[value.profiles,value.recordings,value.incidents]){
    const ids=rows.map(row=>'sourceId'in row?row.sourceId:row.id);
    if(new Set(ids).size!==ids.length)context.addIssue({code:'custom',message:'Choose each external evidence source once.'});
  }
});
export const incidentSourceInputSchema=z.object({
  id:z.uuid().optional(),connectorId:z.uuid(),expectedVersion:z.number().int().nonnegative(),
  label:z.string().trim().min(1).max(200),componentIds:z.array(z.string().regex(/^[A-Za-z0-9_-]{1,100}$/)).min(1).max(30),
  terms:z.array(z.string().trim().min(3).max(100)).min(1).max(20),publicReadsConfirmed:z.literal(true),
}).strict();
export const incidentSourceSchema=incidentSourceInputSchema.omit({expectedVersion:true,publicReadsConfirmed:true}).extend({
  id:z.uuid(),incarnation:z.uuid(),version:z.number().int().positive(),
});
export const generationCatalogSchema=z.object({
  profiles:z.array(z.object({id:z.uuid(),incarnation:z.uuid(),version:z.number().int().positive(),name:z.string(),accountId:z.uuid()})),
  recordings:z.array(z.object({id:z.uuid(),incarnation:z.uuid(),version:z.number().int().positive(),label:z.string()})),
  incidents:z.array(incidentSourceSchema),
});
export const generationSummarySchema=z.object({
  window:z.object({start:z.iso.datetime(),end:z.iso.datetime()}),
  sections:z.array(z.object({source:z.string(),label:z.string(),kind:z.enum(['profile','recording','incident']),count:z.number().int().nonnegative(),coverage:z.string()})),
  failures:z.array(z.object({source:z.string(),code:z.string(),message:z.string()})),
  coverage:z.string(),
});
