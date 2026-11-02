import { DatabaseSync, type SQLOutputValue } from 'node:sqlite';
import { chmodSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  accountSchema, artifactSchema, connectorConfigSchema, engagementSchema,
  mutationSchema, opportunitySchema, providerConfigSchema, taskSchema,
  threadSchema, workspaceSchema, type ConnectorConfig, type Entity,
  type Mutation, type ProviderConfig, type Thread, type Workspace,
} from '../src/shared/contracts';
import { OperationError } from './errors';

function body(row: Record<string, SQLOutputValue>): unknown {
  if (typeof row.body !== 'string') throw new OperationError('OFE_DATABASE', 'A stored record is unreadable. Restore a known-good backup.');
  try {
    return JSON.parse(row.body);
  } catch {
    throw new OperationError('OFE_DATABASE', 'A stored record is unreadable. Restore a known-good backup.');
  }
}

export class WorkspaceStore {
  private readonly database: DatabaseSync;
  private closed = false;

  constructor(filename: string) {
    if (filename !== ':memory:') mkdirSync(dirname(filename), { recursive: true, mode: 0o700 });
    this.database = new DatabaseSync(filename, { enableForeignKeyConstraints: true, timeout: 5000 });
    try {
      if (filename !== ':memory:') chmodSync(filename, 0o600);
      const version = this.database.prepare('PRAGMA user_version').get()?.user_version;
      if (typeof version !== 'number' || version > 1) {
        throw new OperationError('OFE_DATABASE_VERSION', 'This profile was created by a newer app. Update Open Field Engineer before opening it.');
      }
      this.database.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA secure_delete = ON;');
      this.database.exec(`
        BEGIN IMMEDIATE;
        CREATE TABLE IF NOT EXISTS accounts (
          id TEXT PRIMARY KEY, body TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS entries (
          id TEXT PRIMARY KEY,
          kind TEXT NOT NULL CHECK(kind IN ('opportunity', 'engagement', 'task', 'artifact', 'thread')),
          account_id TEXT REFERENCES accounts(id) ON DELETE CASCADE,
          body TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS entries_account ON entries(account_id, kind);
        CREATE TABLE IF NOT EXISTS providers (id TEXT PRIMARY KEY, body TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS connectors (id TEXT PRIMARY KEY, body TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS credentials (owner_id TEXT PRIMARY KEY, encrypted BLOB NOT NULL);
        CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY, value INTEGER NOT NULL);
        INSERT OR IGNORE INTO metadata(key, value) VALUES ('revision', 0);
        PRAGMA user_version = 1;
        COMMIT;
      `);
      this.snapshot();
      this.providers();
      this.connectors();
    } catch (error) {
      this.database.close();
      this.closed = true;
      throw error;
    }
  }

  close(): void {
    if (!this.closed) {
      this.database.close();
      this.closed = true;
    }
  }

  private transaction<T>(action: () => T): T {
    this.database.exec('BEGIN IMMEDIATE');
    try {
      const value = action();
      this.database.prepare("UPDATE metadata SET value = value + 1 WHERE key = 'revision'").run();
      this.database.exec('COMMIT');
      return value;
    } catch (error) {
      this.database.exec('ROLLBACK');
      throw error;
    }
  }

  private records<T>(kind: Exclude<Entity, 'account'>, schema: z.ZodType<T>): T[] {
    return this.database.prepare('SELECT body FROM entries WHERE kind = ? ORDER BY rowid DESC')
      .all(kind).map((row) => schema.parse(body(row)));
  }

  snapshot(): Workspace {
    return workspaceSchema.parse({
      revision: this.database.prepare("SELECT value FROM metadata WHERE key = 'revision'").get()?.value,
      accounts: this.database.prepare('SELECT body FROM accounts ORDER BY rowid DESC').all().map((row) => accountSchema.parse(body(row))),
      opportunities: this.records('opportunity', opportunitySchema),
      engagements: this.records('engagement', engagementSchema),
      tasks: this.records('task', taskSchema),
      artifacts: this.records('artifact', artifactSchema),
      threads: this.records('thread', threadSchema),
    });
  }

  private requireAccount(id: string | undefined): void {
    if (id && !this.database.prepare('SELECT id FROM accounts WHERE id = ?').get(id)) {
      throw new OperationError('OFE_NOT_FOUND', 'The selected account was not found. Refresh the workspace.');
    }
  }

  private upsertEntry(kind: Exclude<Entity, 'account'>, record: { id: string; accountId?: string }): void {
    this.requireAccount(record.accountId);
    const existing = this.database.prepare('SELECT kind FROM entries WHERE id = ?').get(record.id);
    if (existing && existing.kind !== kind) {
      throw new OperationError('OFE_CONFLICT', 'This record identifier belongs to a different record type.');
    }
    this.database.prepare(`
      INSERT INTO entries(id, kind, account_id, body) VALUES (?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET account_id = excluded.account_id, body = excluded.body
    `).run(record.id, kind, record.accountId ?? null, JSON.stringify(record));
  }

  mutate(input: Mutation): Workspace {
    const mutation = mutationSchema.parse(input);
    this.transaction(() => {
      if (mutation.type === 'delete') {
        const deleted = mutation.entity === 'account'
          ? this.database.prepare('DELETE FROM accounts WHERE id = ?').run(mutation.id)
          : this.database.prepare('DELETE FROM entries WHERE id = ? AND kind = ?').run(mutation.id, mutation.entity);
        if (!deleted.changes) throw new OperationError('OFE_NOT_FOUND', 'The record was not found. It may already have been deleted.');
        return;
      }
      const id = mutation.id ?? randomUUID();
      const now = new Date().toISOString();
      const previousRow = mutation.type === 'save-account'
        ? this.database.prepare('SELECT body FROM accounts WHERE id = ?').get(id)
        : this.database.prepare('SELECT body FROM entries WHERE id = ?').get(id);
      const previous = previousRow ? z.object({ createdAt: z.iso.datetime() }).parse(body(previousRow)) : undefined;
      const record = { ...mutation, id, createdAt: previous?.createdAt ?? now, updatedAt: now };
      switch (mutation.type) {
        case 'save-account': {
          const account = accountSchema.parse(record);
          this.database.prepare('INSERT INTO accounts(id, body) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET body = excluded.body')
            .run(id, JSON.stringify(account));
          break;
        }
        case 'save-opportunity': this.upsertEntry('opportunity', opportunitySchema.parse(record)); break;
        case 'save-engagement': this.upsertEntry('engagement', engagementSchema.parse(record)); break;
        case 'save-task': this.upsertEntry('task', taskSchema.parse(record)); break;
        case 'save-artifact': this.upsertEntry('artifact', artifactSchema.parse(record)); break;
      }
    });
    return this.snapshot();
  }

  getThread(id: string): Thread | undefined {
    const row = this.database.prepare("SELECT body FROM entries WHERE id = ? AND kind = 'thread'").get(id);
    return row ? threadSchema.parse(body(row)) : undefined;
  }

  appendMessage(threadId: string, accountId: string | undefined, title: string, message: Thread['messages'][number]): void {
    this.transaction(() => {
      const existing = this.getThread(threadId);
      if (existing && existing.accountId !== accountId) {
        throw new OperationError('OFE_SCOPE', 'A conversation cannot change account scope. Start a new conversation.');
      }
      const now = new Date().toISOString();
      const thread = threadSchema.parse({
        id: threadId, accountId, title: existing?.title ?? title,
        createdAt: existing?.createdAt ?? now, updatedAt: now,
        messages: [...(existing?.messages ?? []), message],
      });
      this.upsertEntry('thread', thread);
    });
  }

  completeRun(threadId: string, content: string, artifact?: z.infer<typeof artifactSchema>): Workspace {
    this.transaction(() => {
      const thread = this.getThread(threadId);
      if (!thread) throw new OperationError('OFE_NOT_FOUND', 'The conversation was deleted. No completed draft was saved.');
      const now = new Date().toISOString();
      this.upsertEntry('thread', threadSchema.parse({
        ...thread, updatedAt: now,
        messages: [...thread.messages, { role: 'assistant', content, createdAt: now }],
      }));
      if (artifact) {
        if (artifact.accountId !== thread.accountId) throw new OperationError('OFE_SCOPE', 'The draft and conversation must have the same account scope.');
        this.upsertEntry('artifact', artifactSchema.parse(artifact));
      }
    });
    return this.snapshot();
  }

  private configs<T>(table: 'providers' | 'connectors', schema: z.ZodType<T>): T[] {
    return this.database.prepare(`SELECT body FROM ${table} ORDER BY rowid`).all().map((row) => schema.parse(body(row)));
  }

  providers(): ProviderConfig[] { return this.configs('providers', providerConfigSchema); }
  connectors(): ConnectorConfig[] { return this.configs('connectors', connectorConfigSchema); }
  getProvider(id: string): ProviderConfig | undefined { return this.providers().find((item) => item.id === id); }
  getConnector(id: string): ConnectorConfig | undefined { return this.connectors().find((item) => item.id === id); }

  credential(ownerId: string): Buffer | undefined {
    const row = this.database.prepare('SELECT encrypted FROM credentials WHERE owner_id = ?').get(ownerId);
    if (!row) return undefined;
    if (!(row.encrypted instanceof Uint8Array)) {
      throw new OperationError('OFE_CREDENTIAL', 'The encrypted credential is unreadable. Replace it in Settings.');
    }
    return Buffer.from(row.encrypted);
  }

  private saveConfig(
    table: 'providers' | 'connectors',
    config: ProviderConfig | ConnectorConfig,
    key: Uint8Array | null | undefined,
  ): void {
    const otherTable = table === 'providers' ? 'connectors' : 'providers';
    if (this.database.prepare(`SELECT id FROM ${otherTable} WHERE id = ?`).get(config.id)) {
      throw new OperationError('OFE_CONFLICT', 'This configuration identifier is already in use.');
    }
    this.transaction(() => {
      this.database.prepare(`INSERT INTO ${table}(id, body) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET body = excluded.body`)
        .run(config.id, JSON.stringify(config));
      if (key === null) this.database.prepare('DELETE FROM credentials WHERE owner_id = ?').run(config.id);
      else if (key !== undefined) {
        this.database.prepare('INSERT INTO credentials(owner_id, encrypted) VALUES (?, ?) ON CONFLICT(owner_id) DO UPDATE SET encrypted = excluded.encrypted')
          .run(config.id, key);
      }
    });
  }

  saveProvider(config: ProviderConfig, key?: Uint8Array | null): void {
    this.saveConfig('providers', providerConfigSchema.parse(config), key);
  }
  saveConnector(config: ConnectorConfig, key?: Uint8Array | null): void {
    this.saveConfig('connectors', connectorConfigSchema.parse(config), key);
  }

  private removeConfig(table: 'providers' | 'connectors', id: string): void {
    this.transaction(() => {
      const deleted = this.database.prepare(`DELETE FROM ${table} WHERE id = ?`).run(id);
      if (!deleted.changes) throw new OperationError('OFE_NOT_FOUND', 'The configuration was not found.');
      this.database.prepare('DELETE FROM credentials WHERE owner_id = ?').run(id);
    });
  }
  removeProvider(id: string): void { this.removeConfig('providers', id); }
  removeConnector(id: string): void { this.removeConfig('connectors', id); }
}
