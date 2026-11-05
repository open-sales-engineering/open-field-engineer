import {z} from 'zod';

export const defaultCallNoteTemplate='# {{callTitle}}\n\nCustomer: {{customerName}}\nDate: {{callDate}}\n\n## Objectives\n\n## Discussion and source evidence\n\n## Decisions and open questions\n\n## Follow-ups\n\n';
export const callNoteTemplateSchema=z.string().min(1).max(20_000).refine(value=>[...value.matchAll(/\{\{([^{}]+)\}\}/g)].every(match=>['callTitle','customerName','callDate','callType','topic'].includes(match[1]!)),'Use only callTitle, customerName, callDate, callType and topic placeholders.');
export const noteScanRequestSchema=z.object({
  documentIds:z.array(z.uuid()).max(20).default([]),workflows:z.array(z.enum(['followup-extract','feedback-extract'])).min(1).max(2).default(['followup-extract','feedback-extract']),
  sync:z.boolean().default(true),limit:z.number().int().min(1).max(20).default(10),continueOnSourceError:z.boolean().default(true),
}).strict().refine(value=>new Set(value.documentIds).size===value.documentIds.length&&new Set(value.workflows).size===value.workflows.length,'Select each note/workflow once.');
