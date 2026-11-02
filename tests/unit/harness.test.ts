import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { WorkspaceStore } from '../../desktop/store';
import { CredentialResolver } from '../../desktop/credentials';
import { FieldHarness } from '../../desktop/harness';
import { accountContext, boundedText } from '../../desktop/context';
import type { requestCompletion } from '../../desktop/providers';
import type { openExternalTools } from '../../desktop/connectors';
import type { RunEvent, RunRequest } from '../../src/shared/contracts';

const accountId = '11111111-1111-4111-8111-111111111111';
const otherId = '22222222-2222-4222-8222-222222222222';
const providerId = '33333333-3333-4333-8333-333333333333';
const connectorId = '44444444-4444-4444-8444-444444444444';
const request: RunRequest = {
  runId: '55555555-5555-4555-8555-555555555555',
  threadId: '66666666-6666-4666-8666-666666666666',
  accountId, providerId, prompt: 'Draft a synthetic evaluation brief.', playbookId: 'evaluation', connectorIds: [],
};

describe('field harness scope and lifetime', () => {
  let directory: string;
  let store: WorkspaceStore;
  let credentials: CredentialResolver;
  let events: RunEvent[];
  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'ofe-harness-test-'));
    store = new WorkspaceStore(join(directory, 'workspace.sqlite'));
    credentials = new CredentialResolver(store, {
      isEncryptionAvailable: () => false,
      encryptString: () => { throw new Error('Unexpected fixture encryption'); },
      decryptString: () => { throw new Error('Unexpected fixture decryption'); },
    }, {});
    events = [];
    store.mutate({ type: 'save-account', id: accountId, name: 'Selected synthetic account', industry: '', website: '', notes: 'Selected fixture evidence.' });
    store.mutate({ type: 'save-account', id: otherId, name: 'Other synthetic account', industry: '', website: '', notes: 'NOT_FOR_SELECTED_CONTEXT' });
    store.saveProvider({ id: providerId, label: 'Fixture local provider', kind: 'compatible', baseUrl: 'http://127.0.0.1:11434/v1', model: 'fixture-model', keyMode: 'none' });
    store.saveConnector({ id: connectorId, label: 'Fixture connector', kind: 'mcp', url: 'https://example.test/mcp', keyMode: 'none', enabled: true, allowedTools: ['fixture_read'] });
  });
  afterEach(() => {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  });

  it('supplies only the selected account and commits the reply and artifact together', async () => {
    const complete = vi.fn<typeof requestCompletion>().mockResolvedValue({ text: 'Synthetic completed brief.', toolCalls: [] });
    const harness = new FieldHarness(store, credentials, (event) => events.push(event), { complete });
    const result = await harness.run(request);
    expect(complete.mock.calls[0]?.[2]).not.toContain('NOT_FOR_SELECTED_CONTEXT');
    expect(result.artifacts[0]?.accountId).toBe(accountId);
    expect(result.threads[0]?.messages).toHaveLength(2);
  });

  it('makes no workspace records available when there is no selected account', () => {
    const context = accountContext(store.snapshot());
    expect(context.tools).toEqual([]);
    expect(context.sourceIds).toEqual([]);
    expect(context.text).not.toContain('fixture evidence');
  });

  it('rejects attempts to query a different account through local tools', async () => {
    const context = accountContext(store.snapshot(), accountId);
    const tool = context.tools.find((item) => item.name === 'read_account');
    expect(tool).toBeDefined();
    expect(() => tool!.execute({ accountId: otherId }, AbortSignal.timeout(1000))).toThrow();
    expect(context.text).not.toContain('NOT_FOR_SELECTED_CONTEXT');
  });

  it('blocks external tool execution until the exact pending call is approved', async () => {
    const execute = vi.fn().mockResolvedValue('Synthetic external evidence.');
    const close = vi.fn().mockResolvedValue(undefined);
    const externalTools = vi.fn<typeof openExternalTools>().mockResolvedValue({
      tools: [{ name: 'fixture_tool', description: '', parameters: {}, requiresApproval: true, connectorId, connectorLabel: 'Fixture connector', execute }],
      close,
    });
    const complete = vi.fn<typeof requestCompletion>()
      .mockResolvedValueOnce({ text: '', toolCalls: [{ id: 'fixture-call', name: 'fixture_tool', arguments: { query: 'fixture' } }] })
      .mockResolvedValueOnce({ text: 'Synthetic completed answer.', toolCalls: [] });
    const harness = new FieldHarness(store, credentials, (event) => events.push(event), { complete, externalTools });
    const pending = harness.run({ ...request, connectorIds: [connectorId] });
    await vi.waitFor(() => expect(events.some((event) => event.type === 'approval')).toBe(true));
    expect(execute).not.toHaveBeenCalled();
    const approval = events.find((event) => event.type === 'approval');
    if (!approval || approval.type !== 'approval') throw new Error('Fixture approval missing');
    expect(() => harness.decide('wrong-run', approval.callId, true)).toThrow(/different run/i);
    harness.decide(request.runId, approval.callId, true);
    await pending;
    expect(execute).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
    expect(() => harness.decide(request.runId, approval.callId, true)).toThrow(/expired/i);
  });

  it('cancels a pending approval without executing its tool or saving a completed artifact', async () => {
    const execute = vi.fn().mockResolvedValue('Unexpected fixture result');
    const close = vi.fn().mockResolvedValue(undefined);
    const externalTools = vi.fn<typeof openExternalTools>().mockResolvedValue({
      tools: [{ name: 'fixture_tool', description: '', parameters: {}, requiresApproval: true, execute }], close,
    });
    const complete = vi.fn<typeof requestCompletion>().mockResolvedValue({ text: '', toolCalls: [{ id: 'fixture-call', name: 'fixture_tool', arguments: {} }] });
    const harness = new FieldHarness(store, credentials, (event) => events.push(event), { complete, externalTools });
    const pending = harness.run({ ...request, connectorIds: [connectorId] });
    const assertion = expect(pending).rejects.toThrow();
    await vi.waitFor(() => expect(events.some((event) => event.type === 'approval')).toBe(true));
    harness.cancel(request.runId);
    await assertion;
    expect(execute).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledTimes(1);
    expect(store.snapshot().artifacts).toEqual([]);
    expect(store.getThread(request.threadId)?.messages).toHaveLength(1);
  });

  it('rejects unknown tools and never treats them as executed', async () => {
    const complete = vi.fn<typeof requestCompletion>().mockResolvedValue({ text: '', toolCalls: [{ id: 'fixture-call', name: 'not_allowed', arguments: {} }] });
    const harness = new FieldHarness(store, credentials, () => {}, { complete });
    await expect(harness.run(request)).rejects.toThrow(/not allowed/i);
    expect(store.snapshot().artifacts).toEqual([]);
  });

  it('does not save a success when connector cleanup fails', async () => {
    const complete = vi.fn<typeof requestCompletion>().mockResolvedValue({ text: 'Synthetic answer.', toolCalls: [] });
    const externalTools = vi.fn<typeof openExternalTools>().mockResolvedValue({
      tools: [], close: async () => { throw new Error('Fixture cleanup failure'); },
    });
    const harness = new FieldHarness(store, credentials, () => {}, { complete, externalTools });
    await expect(harness.run({ ...request, connectorIds: [connectorId] })).rejects.toThrow(/cleanup/i);
    expect(store.snapshot().artifacts).toEqual([]);
    expect(store.getThread(request.threadId)?.messages).toHaveLength(1);
  });

  it('enforces byte budgets for multibyte tool results and marks truncation', () => {
    const result = boundedText('漢'.repeat(10_000), 1000);
    expect(Buffer.byteLength(result)).toBeLessThanOrEqual(1000);
    expect(result).toContain('truncated');
  });
});
