import { beforeAll,afterAll,describe,expect,it } from 'vitest';
import { identityFixture } from '../support/oidc';
import { testServer,TestClient } from '../support/server';

describe('OpenID Connect sign-in and explicit identity linking',()=>{
  let identity:Awaited<ReturnType<typeof identityFixture>>;
  let server:Awaited<ReturnType<typeof testServer>>;
  beforeAll(async()=>{
    identity=await identityFixture();
    server=await testServer({OFE_OIDC_ISSUER:identity.origin,OFE_OIDC_CLIENT_ID:'synthetic-client',OFE_OIDC_CLIENT_SECRET:'synthetic-client-secret'});
  },30_000);
  afterAll(async()=>{await server.close();await identity.close();});
  it('links only an explicitly signed-in account using verified claims, state and PKCE',async()=>{
    const client=new TestClient(server.origin);await client.login();
    const start=await client.request('/api/v1/auth/oidc/authorizations','POST',{link:true});
    expect(start.status).toBe(200);
    const url=(await start.json()).value.url;
    const callback=identity.callback(url);
    const result=await client.request(callback);
    expect(result.status).toBe(303);
    expect(result.headers.getSetCookie().join(';')).toContain('HttpOnly');
    const current=await(await client.request('/api/v1/auth/session')).json();
    expect(current.value.user.email).toBe('owner@example.test');
    expect(JSON.stringify(current)).not.toContain('synthetic-identity-access');
    expect((await client.request(callback)).status).toBe(400);
    const newBrowser=new TestClient(server.origin);
    const signIn=await newBrowser.request('/api/v1/auth/oidc/authorizations','POST',{});
    expect((await newBrowser.request(identity.callback((await signIn.json()).value.url))).status).toBe(303);
  });
  it('rejects callbacks with a missing browser binding and invalid token nonce',async()=>{
    const client=new TestClient(server.origin);await client.login();
    const start=await client.request('/api/v1/auth/oidc/authorizations','POST',{link:true});
    const url=(await start.json()).value.url;
    expect((await new TestClient(server.origin).request(identity.callback(url))).status).toBe(400);
    identity.setInvalidNonce(true);
    const second=await client.request('/api/v1/auth/oidc/authorizations','POST',{link:true});
    expect((await client.request(identity.callback((await second.json()).value.url))).status).toBe(401);
    identity.setInvalidNonce(false);
  });
  it('requires an email-bound invitation for a new SSO identity',async()=>{
    const owner=new TestClient(server.origin);await owner.login();
    const invitation=await(await owner.request('/api/v1/invitations','POST',{email:'sso-member@example.test',role:'member'})).json();
    const token=new URL(invitation.value.url).searchParams.get('invite');
    const newClient=new TestClient(server.origin);
    const start=await newClient.request('/api/v1/auth/oidc/authorizations','POST',{invitation:token});
    const callback=identity.callback((await start.json()).value.url,'sso-member@example.test');
    const result=await newClient.request(callback);
    expect(result.status).toBe(303);
    const state=await(await newClient.request('/api/v1/auth/session')).json();
    expect(state.value.user.email).toBe('sso-member@example.test');
    expect(state.value.workspaces[0].role).toBe('member');
    const unwanted=new TestClient(server.origin);
    const blocked=await unwanted.request('/api/v1/auth/oidc/authorizations','POST',{});
    expect((await unwanted.request(identity.callback((await blocked.json()).value.url,'not-invited@example.test'))).status).toBe(403);
  });
  it('joins a registered existing SSO account to its invitation without changing an existing role',async()=>{
    const owner=new TestClient(server.origin);await owner.login();
    const invitation=(await(await owner.request('/api/v1/invitations','POST',{email:'owner@example.test',role:'viewer'})).json()).value;
    const browser=new TestClient(server.origin);
    const start=await browser.request('/api/v1/auth/oidc/authorizations','POST',{invitation:new URL(invitation.url).searchParams.get('invite')});
    const result=await browser.request(identity.callback((await start.json()).value.url));
    expect(result.status).toBe(303);
    expect(new URL(result.headers.get('location')!).searchParams.get('workspace')).toBe(owner.workspaceId);
    const session=(await(await browser.request('/api/v1/auth/session')).json()).value;
    expect(session.workspaces.find((row:{id:string})=>row.id===owner.workspaceId).role).toBe('owner');
    expect((await browser.request('/api/v1/auth/invitations/join','POST',{token:new URL(invitation.url).searchParams.get('invite')},{'X-OFE-CSRF':session.csrfToken})).status).toBe(400);
  });
  it('does not consume an existing-account invitation when the registered SSO subject has a different verified email',async()=>{
    const owner=new TestClient(server.origin);await owner.login();
    const invitation=(await(await owner.request('/api/v1/invitations','POST',{email:'owner@example.test',role:'member'})).json()).value;
    const token=new URL(invitation.url).searchParams.get('invite'),browser=new TestClient(server.origin);
    const start=await browser.request('/api/v1/auth/oidc/authorizations','POST',{invitation:token});
    expect((await browser.request(identity.callback((await start.json()).value.url,'different-verified@example.test','synthetic-subject:owner@example.test'))).status).toBe(403);
    expect((await owner.request('/api/v1/auth/invitations/join','POST',{token})).status).toBe(200);
  });
});
