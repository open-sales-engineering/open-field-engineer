import {z} from 'zod';
import {nativeWorkSourceSchema,sourceAdmissionChoiceSchema} from './source-admission.js';

export const returnSourcesSchema=z.object({
  workSources:z.array(nativeWorkSourceSchema).max(4).default([]),
  releases:z.array(z.object({id:z.uuid(),version:z.number().int().positive()}).strict()).max(3).default([]),
  continueOnError:z.boolean().default(false),confirmed:z.literal(true),
}).strict().superRefine((value,context)=>{
  if(!value.workSources.length&&!value.releases.length)context.addIssue({code:'custom',message:'Select at least one explicitly authorized native work or public release source.'});
  if(new Set(value.workSources.map(source=>`${source.kind}:${source.id}`)).size!==value.workSources.length||new Set(value.releases.map(source=>source.id)).size!==value.releases.length)context.addIssue({code:'custom',message:'Select each live return source once.'});
  if(value.workSources.some(source=>source.kind!=='github'&&source.authorizationGeneration===undefined))context.addIssue({code:'custom',message:'Live return messages require the exact current native authorization generation.'});
});
export const returnSourceOptionsSchema=z.object({
  workSources:z.array(sourceAdmissionChoiceSchema),
  releases:z.array(z.object({id:z.uuid(),name:z.string(),version:z.number().int().positive(),enabled:z.boolean()})),
});
