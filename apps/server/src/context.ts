import { z } from 'zod';
import type { Workspace } from '@ofe/contracts';
import type { ModelTool } from './providers.js';
import { OperationError } from './errors.js';

export interface ExposedTool extends ModelTool {
  displayName?: string;
  connectorId?: string;
  connectorLabel?: string;
  operationName?:string;
  transport?:'api'|'mcp';
  requiresApproval: boolean;
  readOnlyHint?:boolean;
  accepts?(argumentsValue:Record<string,unknown>):boolean;
  resolve?(argumentsValue:Record<string,unknown>,signal:AbortSignal):Promise<ToolInvocation>;
  preview?(argumentsValue:Record<string,unknown>):Record<string,unknown>;
  execute(argumentsValue: Record<string, unknown>, signal: AbortSignal): Promise<string> | string;
}
export interface ToolInvocation {tool:ExposedTool;argumentsValue:Record<string,unknown>}
export async function resolveInvocation(tool:ExposedTool,argumentsValue:Record<string,unknown>,signal:AbortSignal):Promise<ToolInvocation>{
  signal.throwIfAborted();
  return tool.resolve?tool.resolve(argumentsValue,signal):{tool,argumentsValue};
}

export function boundedText(text: string, limit = 16_384): string {
  const bytes = Buffer.from(text);
  if (bytes.length <= limit) return text;
  const marker = '\n[Result truncated. Narrow your query for additional evidence.]';
  return bytes.subarray(0, limit - Buffer.byteLength(marker) - 4).toString('utf8') + marker;
}

export function accountContext(workspace: Workspace, accountId?: string): {
  text: string; sourceIds: string[]; recordIds: string[]; tools: ExposedTool[];
} {
  if (!accountId) return { text: 'No account is selected. No workspace records are available in this conversation.', sourceIds: [], recordIds: [], tools: [] };
  const account = workspace.accounts.find((item) => item.id === accountId);
  if (!account) throw new OperationError('OFE_NOT_FOUND', 'The selected account was not found.');
  const engagements = workspace.engagements.filter((item) => item.accountId === accountId);
  const opportunities = workspace.opportunities.filter((item) => item.accountId === accountId);
  const tasks = workspace.tasks.filter((item) => item.accountId === accountId && item.status === 'open');
  const sourceIds = [
    `account:${account.id}`,
    ...engagements.slice(0, 6).map((item) => `engagement:${item.id}`),
    ...opportunities.slice(0, 5).map((item) => `opportunity:${item.id}`),
    ...tasks.slice(0, 10).map((item) => `task:${item.id}`),
  ];
  const text = JSON.stringify({
    account: { ...account, notes: boundedText(account.notes, 6000) },
    engagements: engagements.slice(0, 6).map((item) => ({ ...item, notes: boundedText(item.notes, 2400) })),
    opportunities: opportunities.slice(0, 5),
    tasks: tasks.slice(0, 10),
    coverage: {
      engagementsIncluded: Math.min(6, engagements.length), engagementsTotal: engagements.length,
      opportunitiesIncluded: Math.min(5, opportunities.length), opportunitiesTotal: opportunities.length,
      tasksIncluded: Math.min(10, tasks.length), tasksTotal: tasks.length,
      noteExcerptsMayBeTruncated: true,
    },
  });
  return {
    text,
    sourceIds,
    recordIds: [accountId, ...engagements.map((item) => item.id), ...opportunities.map((item) => item.id), ...tasks.map((item) => item.id)],
    tools: [
      {
        name: 'read_account', description: 'Read the selected account and its opportunities. No other account is accessible.',
        parameters: { type: 'object', properties: {}, additionalProperties: false },
        requiresApproval: false,
        execute: (args) => {
          z.object({}).strict().parse(args);
          sourceIds.push(...opportunities.slice(0, 10).map((item) => `opportunity:${item.id}`));
          return JSON.stringify({ account, opportunities: opportunities.slice(0, 10), totalOpportunities: opportunities.length });
        },
      },
      {
        name: 'search_notes', description: 'Search recorded engagement notes within the selected account. Returns up to five matches.',
        parameters: {
          type: 'object', properties: { query: { type: 'string', minLength: 1, maxLength: 200 } },
          required: ['query'], additionalProperties: false,
        },
        requiresApproval: false,
        execute: (args) => {
          const { query } = z.object({ query: z.string().trim().min(1).max(200) }).strict().parse(args);
          const matches = engagements.filter((item) => `${item.title}\n${item.notes}`.toLowerCase().includes(query.toLowerCase()));
          sourceIds.push(...matches.slice(0, 5).map((item) => `engagement:${item.id}`));
          return JSON.stringify({
            matches: matches.slice(0, 5).map((item) => ({ ...item, notes: boundedText(item.notes, 2800) })),
            totalMatches: matches.length,
          });
        },
      },
      {
        name: 'list_open_tasks', description: 'Read open next steps for the selected account only.',
        parameters: { type: 'object', properties: {}, additionalProperties: false },
        requiresApproval: false,
        execute: (args) => {
          z.object({}).strict().parse(args);
          sourceIds.push(...tasks.slice(0, 30).map((item) => `task:${item.id}`));
          return JSON.stringify({ tasks: tasks.slice(0, 30), total: tasks.length });
        },
      },
    ],
  };
}
