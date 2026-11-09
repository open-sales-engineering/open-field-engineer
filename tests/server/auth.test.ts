import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { testServer, TestClient } from '../support/server';
import { WorkspaceRepository } from '../../apps/server/src/repository';

describe('shared server authentication and tenant boundaries', () => {
  let server: Awaited<ReturnType<typeof testServer>>;
  let owner: TestClient;
  beforeAll(async () => { server = await testServer(); owner = new TestClient(server.origin); await owner.login(); }, 30_000);
  afterAll(async () => { await server.close(); });

  it('uses an HttpOnly session cookie, never a browser access token', async () => {
    const client = new TestClient(server.origin);
    const response = await client.login();
    expect(response.headers.getSetCookie().join(';')).toContain('HttpOnly');
    const sessionResponse = await client.request('/api/v1/auth/session');
    const body = await sessionResponse.json();
    expect(JSON.stringify(body)).not.toContain('password_hash');
    expect(body.value).not.toHaveProperty('token');
    expect(body.value.user.email).toBe('owner@example.test');
  });

  it('returns the same rejection for unknown accounts and incorrect passwords', async () => {
    const client = new TestClient(server.origin);
    const unknown = await client.request('/api/v1/auth/login','POST',{ email:'missing@example.test',password:'Wrong synthetic password' });
    const wrong = await client.request('/api/v1/auth/login','POST',{ email:'owner@example.test',password:'Wrong synthetic password' });
    expect(unknown.status).toBe(401); expect(wrong.status).toBe(401);
    const a = await unknown.json(); const b = await wrong.json();
    expect(a.error.code).toBe(b.error.code); expect(a.error.message).toBe(b.error.message);
  });

  it('rejects unauthenticated, forged-origin and missing-CSRF mutations', async () => {
    const anonymous = new TestClient(server.origin); anonymous.workspaceId = owner.workspaceId;
    expect((await anonymous.request('/api/v1/workspace/mutations','POST',{})).status).toBe(401);
    expect((await owner.request('/api/v1/workspace/mutations','POST',{}, { Origin:'https://untrusted.example.test' })).status).toBe(403);
    expect((await owner.request('/api/v1/workspace/mutations','POST',{}, { 'X-OFE-CSRF':'' })).status).toBe(403);
  });
  it.each([
    ['{"unfinished":',400,'OFE_JSON'],
    [JSON.stringify({input:'x'.repeat(1_100_000)}),413,'OFE_REQUEST_TOO_LARGE'],
  ] as const)('frames invalid/oversized JSON with the correct HTTP status and request ID',async(body,status,code)=>{
    const response=await fetch(`${server.origin}/api/v1/auth/login`,{method:'POST',headers:{Origin:server.origin,'Content-Type':'application/json'},body});
    expect(response.status).toBe(status);
    const result=await response.json();expect(result.error.code).toBe(code);expect(result.error.requestId).toBe(response.headers.get('x-request-id'));
    expect(result.error).not.toHaveProperty('body');expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it('creates email-bound single-use invitations and enforces viewer permissions', async () => {
    const invitationResponse = await owner.request('/api/v1/invitations','POST',{ email:'viewer@example.test',role:'viewer' });
    expect(invitationResponse.status).toBe(201);
    const invitation = z.object({ value: z.object({ url: z.url() }) }).parse(await invitationResponse.json());
    const token = new URL(invitation.value.url).searchParams.get('invite');
    if (!token) throw new Error('Fixture invitation missing');
    const viewer = new TestClient(server.origin);
    await viewer.acceptInvitation(token, 'Synthetic viewer');
    expect((await viewer.request('/api/v1/state')).status).toBe(200);
    const denied = await viewer.request('/api/v1/workspace/mutations','POST', {
      type:'save-account',name:'Must not be inserted',industry:'',website:'',notes:'',
    });
    expect(denied.status).toBe(403);
    expect((await viewer.request('/api/v1/invitations','POST',{email:'other@example.test',role:'admin'})).status).toBe(403);
    const replay = await new TestClient(server.origin).request('/api/v1/auth/invitations/accept','POST',{
      token,displayName:'Replay',password:'Synthetic-invited-password-42!',
    });
    expect(replay.status).toBe(400);
  });

  it('keeps provider credentials and conversations private between workspace members', async () => {
    const invitation = await (await owner.request('/api/v1/invitations','POST',{email:'member@example.test',role:'member'})).json();
    const token = new URL(invitation.value.url).searchParams.get('invite');
    if (!token) throw new Error('Fixture invitation missing');
    const member = new TestClient(server.origin); await member.acceptInvitation(token,'Synthetic member');
    const id = '11111111-1111-4111-8111-111111111111';
    const saved = await owner.request(`/api/v1/providers/${id}`,'PUT',{
      config:{id,label:'Owner provider',kind:'compatible',baseUrl:'https://models.example.test/v1',model:'fixture',keyMode:'stored'},
      apiKey:'synthetic-owner-secret',
    });
    expect(saved.status).toBe(200);
    const ownState = await saved.json();
    expect(JSON.stringify(ownState)).not.toContain('synthetic-owner-secret');
    const memberState = await (await member.request('/api/v1/state')).json();
    expect(memberState.value.providers).toEqual([]);
    expect((await member.request(`/api/v1/providers/${id}/models`)).status).toBe(404);
    const configuration = server.application.config;
    const ciphertext = await server.application.database.pool.query("SELECT ciphertext FROM credentials");
    expect(ciphertext.rows).toEqual([]);
    const ownerSession = await server.application.auth.login({email:'owner@example.test',password:server.ownerPassword},'fixture');
    const principal = await server.application.auth.principal({hash:'fixture',user:ownerSession.session.user}, owner.workspaceId);
    const repository = new WorkspaceRepository(server.application.database, principal, server.application.auth.secrets, configuration);
    expect(await repository.secret(id,'api-key')).toBe('synthetic-owner-secret');
    await repository.appendMessage('22222222-2222-4222-8222-222222222222',undefined,'Private conversation',{
      role:'user',content:'Synthetic owner-only conversation',createdAt:'2026-01-05T00:00:00.000Z',
    });
    const hidden = await (await member.request('/api/v1/state')).json();
    expect(hidden.value.workspace.threads).toEqual([]);
    const blockedEnvironment = await member.request('/api/v1/providers/33333333-3333-4333-8333-333333333333','PUT',{
      config:{id:'33333333-3333-4333-8333-333333333333',label:'Forbidden environment',kind:'openai',baseUrl:'https://models.example.test/v1',model:'fixture',keyMode:'environment',keyEnv:'OFE_MASTER_KEY'},
    });
    expect(blockedEnvironment.status).toBe(403);
  });

  it('revokes the server session on logout', async () => {
    const client = new TestClient(server.origin); await client.login();
    expect((await client.request('/api/v1/auth/logout','POST')).status).toBe(200);
    expect((await client.request('/api/v1/auth/session')).status).toBe(401);
  });
  it('identifies an accepted existing membership without changing its role',async()=>{
    const invitation=(await(await owner.request('/api/v1/invitations','POST',{email:'owner@example.test',role:'viewer'})).json()).value;
    const token=new URL(invitation.url).searchParams.get('invite');
    const joined=await owner.request('/api/v1/auth/invitations/join','POST',{token});
    expect(joined.status).toBe(200);
    const result=(await joined.json()).value;
    expect(result.joinedWorkspaceId).toBe(owner.workspaceId);
    expect(result.workspaces.find((workspace:{id:string})=>workspace.id===owner.workspaceId).role).toBe('owner');
    expect((await owner.request('/api/v1/auth/invitations/join','POST',{token})).status).toBe(400);
  });
});
