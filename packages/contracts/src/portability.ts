import {z} from 'zod';

export const portableWorkflowFileSchema=z.object({
  format:z.literal('ofe-portable-workflows'),schemaVersion:z.literal(1),
  skills:z.array(z.object({name:z.string().regex(/^[a-z][a-z0-9-]{2,79}$/),description:z.string().trim().min(1).max(1000),instructions:z.string().trim().min(1).max(6000),userInstructions:z.string().max(6000).optional()}).strict()).min(1).max(20),
}).strict();
export const legacyMemoryFileSchema=z.object({
  format:z.literal('ofe-legacy-memory'),schemaVersion:z.literal(1),
  entries:z.array(z.object({content:z.string().trim().min(1).max(12_000),kind:z.enum(['fact','preference']),purposeHint:z.enum(['work','career','unknown']).default('unknown'),label:z.string().max(200).optional(),accountHint:z.string().max(200).optional()}).strict()).min(1).max(200),
}).strict();
export const portableImportFileSchema=z.discriminatedUnion('format',[portableWorkflowFileSchema,legacyMemoryFileSchema]);
export const privateImportSchema=z.object({
  id:z.uuid(),version:z.number().int().positive(),createdAt:z.iso.datetime(),expiresAt:z.iso.datetime(),
  file:portableImportFileSchema,reviewed:z.array(z.number().int().nonnegative()),receipts:z.array(z.object({index:z.number().int().nonnegative(),targetId:z.uuid().optional(),action:z.string()})),
});
export const portableExportSchema=z.object({filename:z.string(),base64:z.string(),mediaType:z.literal('application/zip')});
