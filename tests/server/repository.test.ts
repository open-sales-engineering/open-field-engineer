import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { testServer } from '../support/server';
import { WorkspaceRepository } from '../../apps/server/src/repository';
import { CredentialResolver } from '../../apps/server/src/credentials';
import { Database } from '../../apps/server/src/database';

describe('PostgreSQL workspace persistence and encrypted configuration', () => {
  let server: Awaited<ReturnType<typeof testServer>>;
  let repository: WorkspaceRepository;
  const accountId = randomUUID();
  beforeAll(async () => {
    server = await testServer();
    const login = await server.application.auth.login({email:'owner@example.test',password:server.ownerPassword},'fixture');
    const principal = await server.application.auth.principal({hash:'fixture',user:login.session.user},login.session.workspaces[0]!.id);
    repository = new WorkspaceRepository(server.application.database,principal,server.application.auth.secrets,server.application.config);
  },30_000);
  afterAll(async () => { await server.close(); });

  it('stores normalized records with increasing revisions across connection restarts', async () => {
    const saved = await repository.mutate({type:'save-account',id:accountId,name:'Synthetic persistent account',industry:'Fixture',website:'https://example.test',notes:'Synthetic goals.'});
    const database = new Database(server.application.config.DATABASE_URL);
    try {
      await database.assertRuntimeRole();
      const reloaded = new WorkspaceRepository(database,repository.principal,repository.secrets,repository.config);
      expect(await reloaded.snapshot()).toEqual(saved);
      expect(saved.revision).toBe(1);
    } finally { await database.close(); }
  });
  it('rejects unknown account references and rolls back revisions', async () => {
    const before = await repository.snapshot();
    await expect(repository.mutate({type:'save-engagement',accountId:randomUUID(),title:'Synthetic discovery',kind:'discovery',date:'2026-01-05',notes:'Fixture'})).rejects.toThrow(/account/i);
    expect(await repository.snapshot()).toEqual(before);
  });
  it('preserves the original record when validation fails', async () => {
    const before = await repository.snapshot();
    await expect(repository.mutate({type:'save-account',id:accountId,name:'',industry:'',website:'',notes:''})).rejects.toThrow();
    expect(await repository.snapshot()).toEqual(before);
  });
  it('prevents a saved thread from changing account scope', async () => {
    const id = randomUUID();
    const message = {role:'user' as const,content:'Synthetic message',createdAt:'2026-01-05T00:00:00.000Z'};
    await repository.appendMessage(id,accountId,'Synthetic thread',message);
    await expect(repository.appendMessage(id,undefined,'Synthetic thread',message)).rejects.toThrow(/scope/i);
    expect((await repository.getThread(id))?.messages).toHaveLength(1);
  });
  it('commits completed replies and artifacts atomically', async () => {
    const id = randomUUID();
    await repository.appendMessage(id,accountId,'Synthetic completion',{role:'user',content:'Fixture',createdAt:'2026-01-05T00:00:00.000Z'});
    await expect(repository.completeRun(id,'Synthetic response',{
      id:randomUUID(),accountId:undefined,title:'Wrong scope',content:'Fixture',sourceIds:[],provider:'Fixture',model:'fixture',
      createdAt:'2026-01-05T00:00:00.000Z',updatedAt:'2026-01-05T00:00:00.000Z',
    })).rejects.toThrow(/account/i);
    expect((await repository.getThread(id))?.messages).toHaveLength(1);
  });
  it('encrypts credentials with a user/workspace/configuration binding', async () => {
    const resolver = new CredentialResolver(repository);
    const config = {id:randomUUID(),label:'Synthetic key',kind:'openai' as const,baseUrl:'https://api.openai.com/v1',model:'fixture',keyMode:'stored' as const};
    await resolver.saveProvider({config,apiKey:'synthetic-secret-value'});
    expect(await resolver.providerKey(config)).toBe('synthetic-secret-value');
    expect(JSON.stringify(await repository.state())).not.toContain('synthetic-secret-value');
    const rows = await repository.transaction(async (client) => (await client.query('SELECT ciphertext FROM credentials WHERE owner_id=$1',[config.id])).rows);
    expect(rows[0]?.ciphertext).not.toContain('synthetic-secret-value');
    expect(() => repository.secrets.decrypt(rows[0]?.ciphertext,'different-user-or-workspace')).toThrow(/credential/i);
    await resolver.saveProvider({config});
    expect(await resolver.providerKey(config)).toBe('synthetic-secret-value');
    await repository.removeConfig(config.id);
    expect(await repository.hasSecret(config.id,'api-key')).toBe(false);
  });
  it('deletes linked records and rejects repeat deletion', async () => {
    await repository.mutate({type:'save-task',accountId,title:'Synthetic next action',status:'open'});
    const deleted = await repository.mutate({type:'delete',entity:'account',id:accountId});
    expect(deleted.accounts).toEqual([]); expect(deleted.tasks).toEqual([]); expect(deleted.threads).toEqual([]);
    await expect(repository.mutate({type:'delete',entity:'account',id:accountId})).rejects.toThrow(/not found/i);
  });
});
