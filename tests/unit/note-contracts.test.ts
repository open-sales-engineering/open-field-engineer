import {describe,expect,it} from 'vitest';
import {callNoteTemplateSchema,noteScanRequestSchema} from '@ofe/contracts/domain';
import {runRequestSchema} from '@ofe/contracts';
import {randomUUID} from 'node:crypto';

describe('independent source-note contracts',()=>{
  it('bounds scaffolds and rejects unsupported placeholders',()=>{
    expect(callNoteTemplateSchema.safeParse('# {{callTitle}}\n{{customerName}}\n{{callDate}} / {{callType}} / {{topic}}').success).toBe(true);
    expect(callNoteTemplateSchema.safeParse('{{privateEnvironment}}').success).toBe(false);
    expect(callNoteTemplateSchema.safeParse('x'.repeat(20_001)).success).toBe(false);
  });
  it('keeps bounded workflows unique and distinguishes notes from transcripts',()=>{
    expect(noteScanRequestSchema.parse({}).workflows).toEqual(['followup-extract','feedback-extract']);
    expect(noteScanRequestSchema.safeParse({workflows:['followup-extract','followup-extract']}).success).toBe(false);
    expect(noteScanRequestSchema.safeParse({limit:21}).success).toBe(false);
    expect(runRequestSchema.safeParse({runId:randomUUID(),threadId:randomUUID(),prompt:'Synthetic source',connectorIds:[],workflow:'followup-extract',call:{callId:randomUUID(),transcriptId:randomUUID(),documentId:randomUUID()}}).success).toBe(false);
  });
});
