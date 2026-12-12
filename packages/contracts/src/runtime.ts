import { z } from 'zod';
import {
  workspaceSchema, providerConfigSchema, connectorConfigSchema, roleSchema, runRequestSchema, jobStatusSchema,
} from './index.js';
import {catalogRecordSchema} from './domain.js';
import {uiExperienceSchema} from './ui.js';
import {companyConfigurationStateSchema,emptyCompanyConfiguration} from './company.js';
import {demoWorkspaceInfoSchema} from './demo.js';

export const appErrorSchema = z.object({ code: z.string(), message: z.string(), requestId: z.string().optional() });
export const userSummarySchema = z.object({ id: z.uuid(), email: z.email(), displayName: z.string(), isPlatformAdmin: z.boolean(),passwordChangeRequired:z.boolean().default(false) });
export const authSessionSchema = z.object({
  user: userSummarySchema,
  workspaces: z.array(z.object({ id: z.uuid(), name: z.string(), role: roleSchema, demo:demoWorkspaceInfoSchema.optional() })),
  csrfToken: z.string(),
});
export const invitationJoinResultSchema=authSessionSchema.extend({joinedWorkspaceId:z.uuid()}).refine(value=>value.workspaces.some(workspace=>workspace.id===value.joinedWorkspaceId),'The joined workspace must belong to this session.');
export const demoWorkspaceResultSchema=z.object({
  workspaceId:z.uuid(),demo:demoWorkspaceInfoSchema,session:authSessionSchema,
  warning:z.string().optional(),
});
export const approvalEventSchema = z.object({ runId: z.uuid(), type: z.literal('approval'), callId: z.uuid(), tool: z.string(), connector: z.string(), arguments: z.string() });
export const runEventSchema = z.discriminatedUnion('type', [
  z.object({ runId: z.uuid(), type: z.literal('progress'), message: z.string() }), approvalEventSchema,
]);
export const jobSummarySchema = z.object({
  id: z.uuid(), kind: z.string(), status: jobStatusSchema, request: runRequestSchema,
  createdAt: z.iso.datetime(), updatedAt: z.iso.datetime(), progress: z.string(),
  error: appErrorSchema.optional(),
  approval: approvalEventSchema.optional(),
  result:z.record(z.string(),z.unknown()).optional(),
});
export const discoveredToolSchema = z.object({
  name: z.string(), description: z.string(), readOnlyHint: z.boolean(),
  unsupportedReason: z.string().optional(), inputSchema: z.record(z.string(), z.unknown()).optional(),
  destructiveHint: z.boolean().optional(), openWorldHint: z.boolean().optional(),
});
export const appStateSchema = z.object({
  workspace: workspaceSchema,
  providers: z.array(providerConfigSchema.safeExtend({ hasKey: z.boolean() })),
  connectors: z.array(connectorConfigSchema.safeExtend({ hasKey: z.boolean(), signIn: z.enum(['renewing','expiring']).optional(), storedSecretHeaders: z.array(z.string()).optional() })),
  secureStorage: z.boolean(), version: z.string(),
  jobs: z.array(jobSummarySchema),
  workspaceId: z.uuid(), workspaceName: z.string(), role: roleSchema,
  demo:demoWorkspaceInfoSchema.optional(),
  user: userSummarySchema, allowedEnvironmentKeys: z.array(z.string()),
  catalog:z.array(catalogRecordSchema),
  company:companyConfigurationStateSchema.default(emptyCompanyConfiguration),
  experience:uiExperienceSchema.optional(),
});
