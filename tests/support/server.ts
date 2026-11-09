import { createServer } from 'node:http';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { z } from 'zod';
import { migrate } from '../../apps/server/src/migrate';
import { createApplication } from '../../apps/server/src/app';
import { readConfig } from '../../apps/server/src/config';
import {WorkspaceRepository} from '../../apps/server/src/repository';
import {userSummary} from '../../apps/server/src/auth';
import {dropTestDatabase} from './database';

export async function testServer(overrides: Record<string, string> = {}) {
  const migration = process.env.MIGRATION_DATABASE_URL;
  const runtime = process.env.DATABASE_URL;
  if (!migration || !runtime) throw new Error('Tests require the isolated local PostgreSQL setup. Run npm run dev:config, npm run dev:database and npm run db:migrate.');
  const adminUrl = new URL(migration);
  if (!['localhost', '127.0.0.1'].includes(adminUrl.hostname)) throw new Error('Synthetic tests refuse to create databases on a non-loopback server.');
  const name = `ofe_test_${randomUUID().replaceAll('-', '')}`;
  const admin = new pg.Pool({ connectionString: migration, max: 1 });
  const folder = await mkdtemp(join(tmpdir(), 'ofe-server-fixture-'));
  let application: Awaited<ReturnType<typeof createApplication>> | undefined;
  const server = createServer();
  const cleanup=async()=>{
    const failures:unknown[]=[];
    server.closeAllConnections();
    const actions=[
      async()=>{if(server.listening)await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));},
      async()=>{await application?.close();},
      async()=>{await dropTestDatabase(admin,name);},
      async()=>{await admin.end();},
      async()=>{await rm(folder,{recursive:true,force:true});},
    ];
    for(const action of actions)try{await action();}catch(error){failures.push(error);}
    if(failures.length)throw new AggregateError(failures,'Synthetic server fixture cleanup reported failures after attempting every owned resource.');
  };
  try {
    await admin.query(`CREATE DATABASE "${name}"`);
    const schemaUrl = new URL(migration); schemaUrl.pathname = `/${name}`;
    const runtimeUrl = new URL(runtime); runtimeUrl.pathname = `/${name}`;
    await migrate(schemaUrl.toString(), process.env.OFE_RUNTIME_DB_PASSWORD);
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject); server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Fixture HTTP server did not bind.');
    const origin = `http://127.0.0.1:${address.port}`;
    const config = readConfig({
      NODE_ENV: 'test', DATABASE_URL: runtimeUrl.toString(), OFE_MASTER_KEY: randomBytes(32).toString('base64'),
      OFE_PUBLIC_URL: origin, OFE_DATA_DIR: folder,
      OFE_BOOTSTRAP_EMAIL: 'owner@example.test', OFE_BOOTSTRAP_PASSWORD: 'Synthetic-password-fixture-42!',
      ...overrides,
    });
    application = await createApplication(config);
    server.on('request', application.app);
    return {
      origin, application, databaseName: name,
      ownerPassword: 'Synthetic-password-fixture-42!',
      close: cleanup,
    };
  } catch (error) {
    try{await cleanup();}catch(cleanupError){throw new AggregateError([error,cleanupError],'Synthetic server fixture startup failed and cleanup reported additional failures.',{cause:cleanupError});}
    throw error;
  }
}

export class TestClient {
  private readonly cookies = new Map<string, string>();
  csrf = '';
  workspaceId = '';
  constructor(readonly origin: string) {}
  async request(path: string, method = 'GET', body?: unknown, extra: Record<string,string> = {}) {
    const response = await fetch(new URL(path, this.origin), {
      method, redirect: 'manual',
      headers: {
        Origin: this.origin,
        ...(method === 'GET' ? {} : { 'Content-Type': 'application/json' }),
        ...(this.workspaceId ? { 'X-OFE-Workspace': this.workspaceId } : {}),
        ...(this.csrf ? { 'X-OFE-CSRF': this.csrf } : {}),
        Cookie: [...this.cookies].map(([key,value]) => `${key}=${value}`).join('; '),
        ...extra,
      },
      ...(method === 'GET' ? {} : { body: JSON.stringify(body ?? {}) }),
    });
    for (const cookie of response.headers.getSetCookie()) {
      const pair = cookie.split(';')[0];
      if (!pair) continue;
      const index = pair.indexOf('=');
      this.cookies.set(pair.slice(0,index), pair.slice(index+1));
    }
    return response;
  }
  async login(email = 'owner@example.test', password = 'Synthetic-password-fixture-42!') {
    const response = await this.request('/api/v1/auth/login', 'POST', { email,password });
    const session = z.object({ ok: z.literal(true), value: z.object({ csrfToken: z.string(), workspaces: z.array(z.object({ id: z.uuid() })) }) }).parse(await response.json());
    this.csrf = session.value.csrfToken;
    this.workspaceId = session.value.workspaces[0]?.id ?? '';
    return response;
  }
  async acceptInvitation(token: string, displayName: string) {
    const response = await this.request('/api/v1/auth/invitations/accept', 'POST', {
      token, displayName, password: 'Synthetic-invited-password-42!',
    });
    const session = z.object({ ok: z.literal(true), value: z.object({ csrfToken: z.string(), workspaces: z.array(z.object({ id: z.uuid() })) }) }).parse(await response.json());
    this.csrf = session.value.csrfToken; this.workspaceId = session.value.workspaces[0]?.id ?? '';
    return response;
  }
}

export async function testRepository(server:Awaited<ReturnType<typeof testServer>>,client:TestClient,email='owner@example.test'){
  const rows=await server.application.database.pool.query('SELECT * FROM users WHERE email=$1',[email]);
  const principal=await server.application.auth.principal({hash:'synthetic-fixture',user:userSummary(rows.rows[0])},client.workspaceId);
  return new WorkspaceRepository(server.application.database,principal,server.application.auth.secrets,server.application.config);
}
