import {z} from 'zod';

export const demoDatasetVersion=2;
export const demoWorkspaceInfoSchema=z.object({
  datasetVersion:z.number().int().positive(),
  generation:z.number().int().positive(),
  seededAt:z.iso.datetime(),
}).strict();
export type DemoWorkspaceInfo=z.infer<typeof demoWorkspaceInfoSchema>;
export const demoWorkspaceCreateSchema=z.object({}).strict();
export const demoWorkspaceResetSchema=z.object({
  expectedGeneration:z.number().int().positive(),
  confirm:z.literal(true),
}).strict();
