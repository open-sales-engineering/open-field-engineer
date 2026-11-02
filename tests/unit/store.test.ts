import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WorkspaceStore } from '../../desktop/store';

const accountId = '11111111-1111-4111-8111-111111111111';
const secondAccountId = '22222222-2222-4222-8222-222222222222';
const threadId = '33333333-3333-4333-8333-333333333333';
const accountDraft = {
  type: 'save-account' as const,
  id: accountId,
  name: 'Synthetic test account',
  industry: 'Fixture industry',
  website: 'https://example.test',
  notes: 'Synthetic evaluation goals.',
};

describe('workspace persistence', () => {
  let directory: string;
  let store: WorkspaceStore;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'ofe-store-test-'));
    store = new WorkspaceStore(join(directory, 'workspace.sqlite'));
  });
  afterEach(() => {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  });

  it('persists records across restarts and increments the revision', () => {
    const saved = store.mutate(accountDraft);
    expect(saved.revision).toBe(1);
    expect(saved.accounts[0]?.name).toBe(accountDraft.name);
    store.close();
    store = new WorkspaceStore(join(directory, 'workspace.sqlite'));
    expect(store.snapshot()).toEqual(saved);
  });

  it('rejects missing account references without committing a partial mutation', () => {
    expect(() => store.mutate({
      type: 'save-engagement',
      accountId,
      title: 'Synthetic discovery',
      kind: 'discovery',
      date: '2026-01-05',
      notes: 'Fixture notes.',
    })).toThrow(/account/i);
    expect(store.snapshot().revision).toBe(0);
    expect(store.snapshot().engagements).toEqual([]);
  });

  it('deletes account-linked records in the same transaction', () => {
    store.mutate(accountDraft);
    store.mutate({
      type: 'save-task',
      accountId,
      title: 'Synthetic next step',
      status: 'open',
    });
    store.appendMessage(threadId, accountId, 'Fixture thread', {
      role: 'user', content: 'Fixture request', createdAt: '2026-01-05T00:00:00.000Z',
    });
    const deleted = store.mutate({ type: 'delete', entity: 'account', id: accountId });
    expect(deleted.accounts).toEqual([]);
    expect(deleted.tasks).toEqual([]);
    expect(deleted.threads).toEqual([]);
  });

  it('does not allow an existing conversation to change account scope', () => {
    store.mutate(accountDraft);
    store.mutate({ ...accountDraft, id: secondAccountId, name: 'Second synthetic account' });
    const message = { role: 'user' as const, content: 'Fixture message', createdAt: '2026-01-05T00:00:00.000Z' };
    store.appendMessage(threadId, accountId, 'Fixture thread', message);
    const revision = store.snapshot().revision;
    expect(() => store.appendMessage(threadId, secondAccountId, 'Fixture thread', message)).toThrow(/scope/i);
    expect(store.snapshot().revision).toBe(revision);
    expect(store.getThread(threadId)?.messages).toHaveLength(1);
  });

  it('rejects invalid updates without changing stored data', () => {
    store.mutate(accountDraft);
    expect(() => store.mutate({ ...accountDraft, name: '' })).toThrow();
    expect(store.snapshot().accounts[0]?.name).toBe(accountDraft.name);
    expect(store.snapshot().revision).toBe(1);
  });

  it('reports an already-deleted record instead of claiming success', () => {
    expect(() => store.mutate({ type: 'delete', entity: 'account', id: accountId })).toThrow(/not found/i);
    expect(store.snapshot().revision).toBe(0);
  });
});
