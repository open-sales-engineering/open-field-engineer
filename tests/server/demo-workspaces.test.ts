import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {appStateSchema} from '@ofe/contracts/runtime';
import {testServer,TestClient,testRepository} from '../support/server';

describe('isolated synthetic demo workspaces',()=>{
  let server:Awaited<ReturnType<typeof testServer>>,active=false;
  beforeEach(async()=>{
    active=false;
    server=await testServer({OFE_OIDC_ISSUER:'http://127.0.0.1:1',OFE_OIDC_CLIENT_ID:'synthetic-demo-client'});
    active=true;
  },30_000);
  afterEach(async()=>{vi.restoreAllMocks();if(active){active=false;await server.close();}});

  it('creates a populated personal demo without changing the real workspace',async()=>{
    const client=new TestClient(server.origin);await client.login();
    const realWorkspace=client.workspaceId;
    const response=await client.request('/api/v1/demo-workspaces','POST');
    expect(response.status).toBe(201);
    const created=(await response.json()).value;
    expect(created.session.workspaces.find((workspace:{id:string})=>workspace.id===created.workspaceId).demo).toMatchObject({generation:1,datasetVersion:3});
    client.workspaceId=created.workspaceId;
    const state=(await(await client.request('/api/v1/state')).json()).value;
    expect(state.demo).toMatchObject({generation:1,datasetVersion:3});
    expect(state.experience.settings.enableAllFeatures).toBe(true);
    expect(state.experience.settings.experimentalFeatures).toEqual([]);
    expect(state.workspace.accounts.map((account:{name:string})=>account.name)).toEqual(expect.arrayContaining(['ACME Inc','German Sandals GmbH','Fantastic Cola Inc']));
    expect(state.workspace.engagements.length).toBeGreaterThanOrEqual(6);
    expect(state.workspace.opportunities.length).toBeGreaterThanOrEqual(6);
    expect(state.workspace.tasks.length).toBeGreaterThanOrEqual(6);
    client.workspaceId=realWorkspace;
    const real=(await(await client.request('/api/v1/state')).json()).value;
    expect(real.demo).toBeUndefined();
    expect(real.workspace.accounts).toEqual([]);
  });

  it('resets only the demo, preserves its identity and rejects stale reset confirmations',async()=>{
    const client=new TestClient(server.origin);await client.login();
    const realWorkspace=client.workspaceId;
    await client.request('/api/v1/workspace/mutations','POST',{type:'save-account',name:'Synthetic real-workspace fixture',industry:'Testing',website:'',notes:'Must survive a demo reset.'});
    const created=(await(await client.request('/api/v1/demo-workspaces','POST')).json()).value;
    client.workspaceId=created.workspaceId;
    await client.request('/api/v1/workspace/mutations','POST',{type:'save-account',name:'Fictional extra demo company',industry:'Testing',website:'',notes:'Must be removed on reset.'});
    const before=(await(await client.request('/api/v1/state')).json()).value;
    const response=await client.request(`/api/v1/demo-workspaces/${created.workspaceId}/resets`,'POST',{expectedGeneration:1,confirm:true});
    expect(response.status).toBe(200);
    expect((await response.json()).value).toMatchObject({workspaceId:created.workspaceId,demo:{generation:2,datasetVersion:3}});
    const after=(await(await client.request('/api/v1/state')).json()).value;
    expect(after.workspace.revision).toBeGreaterThan(before.workspace.revision);
    expect(after.workspace.accounts).toHaveLength(7);
    expect(after.workspace.accounts.some((account:{name:string})=>account.name==='Fictional extra demo company')).toBe(false);
    expect((await client.request(`/api/v1/demo-workspaces/${created.workspaceId}/resets`,'POST',{expectedGeneration:1,confirm:true})).status).toBe(409);
    expect((await client.request(`/api/v1/demo-workspaces/${realWorkspace}/resets`,'POST',{expectedGeneration:1,confirm:true})).status).toBe(404);
    client.workspaceId=realWorkspace;
    const real=(await(await client.request('/api/v1/state')).json()).value;
    expect(real.workspace.accounts.map((account:{name:string})=>account.name)).toEqual(['Synthetic real-workspace fixture']);
  });

  it('preserves membership through reset and fences old-generation clients without expiring their session',async()=>{
    const client=new TestClient(server.origin);await client.login();
    const created=(await(await client.request('/api/v1/demo-workspaces','POST')).json()).value;
    client.workspaceId=created.workspaceId;
    const repository=await testRepository(server,client);
    const membership=async()=>repository.database.pool.query('SELECT created_at FROM memberships WHERE workspace_id=$1 AND user_id=$2',[client.workspaceId,repository.principal.user.id]);
    const before=(await membership()).rows[0].created_at.toISOString();
    expect((await client.request(`/api/v1/demo-workspaces/${client.workspaceId}/resets`,'POST',{expectedGeneration:1,confirm:true})).status).toBe(200);
    expect((await membership()).rows[0].created_at.toISOString()).toBe(before);
    await expect(repository.snapshot()).rejects.toMatchObject({code:'OFE_DEMO_CHANGED'});
    expect((await client.request('/api/v1/state','GET',undefined,{'X-OFE-Demo-Generation':'1'})).status).toBe(409);
    expect((await client.request('/api/v1/auth/session')).status).toBe(200);
  });

  it('rejects incomplete demo metadata and runnable jobs or schedules at the database boundary',async()=>{
    const client=new TestClient(server.origin);await client.login();
    const created=(await(await client.request('/api/v1/demo-workspaces','POST')).json()).value;
    client.workspaceId=created.workspaceId;
    const repository=await testRepository(server,client);
    await expect(repository.transaction(db=>db.query('UPDATE workspaces SET demo_generation=NULL WHERE id=$1',[client.workspaceId]))).rejects.toMatchObject({code:'23514'});
    await expect(repository.transaction(db=>db.query("UPDATE jobs SET status='running' WHERE workspace_id=$1",[client.workspaceId]))).rejects.toMatchObject({code:'42501'});
    await expect(repository.transaction(db=>db.query('UPDATE task_schedules SET is_enabled=true WHERE workspace_id=$1',[client.workspaceId]))).rejects.toMatchObject({code:'42501'});
  });

  it('blocks live boundaries, stores no demo credentials and preserves the original private provider',async()=>{
    const client=new TestClient(server.origin);await client.login();
    const realWorkspace=client.workspaceId,realProvider=randomUUID();
    expect((await client.request(`/api/v1/providers/${realProvider}`,'PUT',{config:{id:realProvider,label:'Synthetic real-workspace provider',kind:'compatible',baseUrl:'https://model.example.test/v1',model:'fixture-model',keyMode:'stored'},apiKey:'synthetic-fixture-key-never-real'})).status).toBe(200);
    const original=await testRepository(server,client);
    const created=(await(await client.request('/api/v1/demo-workspaces','POST')).json()).value;
    client.workspaceId=created.workspaceId;
    const state=appStateSchema.parse((await(await client.request('/api/v1/state')).json()).value);
    expect(state.providers.some(provider=>provider.id===realProvider)).toBe(false);
    const repository=await testRepository(server,client);
    const fetch=globalThis.fetch,external:string[]=[];
    vi.spyOn(globalThis,'fetch').mockImplementation((input,init)=>{
      const url=input instanceof Request?input.url:String(input);
      if(new URL(url).origin!==server!.origin){external.push(url);throw new Error('Demo attempted a live request.');}
      return fetch(input,init);
    });
    const provider=state.providers[0]!,connector=state.connectors.find(connector=>connector.kind==='mcp')!;
    const keyed=state.connectors.find(connector=>connector.auth?.tokenHeader)!;
    expect(keyed).toMatchObject({authMode:'token',hasKey:false,enabled:false,auth:{tokenHeader:'X-Api-Key',tokenScheme:'',headers:{'X-Workspace-Id':'fictional-workspace'},secretHeaders:['X-Application-Key']}});
    expect(keyed.storedSecretHeaders).toBeUndefined();
    const request={runId:randomUUID(),threadId:randomUUID(),providerId:provider.id,workflow:'chat',connectorIds:[],prompt:'Fictional demo request.'};
    for(const [path,method,body]of[
      [`/providers/${provider.id}/models`,'GET',undefined],
      [`/providers/${provider.id}`,'PUT',{config:{...provider,keyMode:'stored'},apiKey:'synthetic-forbidden-demo-key'}],
      [`/connectors/${connector.id}/discoveries`,'POST',{}],
      [`/connectors/${connector.id}/authorizations`,'POST',{}],
      [`/connectors/${keyed.id}`,'PUT',{config:keyed,apiKey:'synthetic-forbidden-demo-key',secretHeaders:{'X-Application-Key':'synthetic-forbidden-demo-key'}}],
      [`/connectors/${keyed.id}/discoveries`,'POST',{}],
      ['/jobs','POST',request],
      ['/schedules','POST',{name:'Fictional forbidden schedule',intervalMinutes:15,enabled:true,request}],
      ['/calendars/syncs','POST',{start:'2026-11-02',timezone:'UTC'}],
      ['/vault/syncs','POST',{}],
      ['/invitations','POST',{email:'fictional-demo-guest@example.test',role:'member'}],
      ['/auth/oidc/authorizations','POST',{link:true}],
    ]as const){
      const response=await client.request(`/api/v1${path}`,method,body);
      expect(response.status,path).toBe(403);
    }
    await expect(repository.secret(provider.id,'api-key')).rejects.toMatchObject({code:'OFE_DEMO_LIVE_DISABLED'});
    await expect(repository.saveSecret(provider.id,'api-key','synthetic-forbidden-demo-key')).rejects.toMatchObject({code:'OFE_DEMO_LIVE_DISABLED'});
    expect(await repository.transaction(async db=>(await db.query('SELECT count(*)::integer AS count FROM credentials WHERE workspace_id=$1',[client.workspaceId])).rows[0].count)).toBe(0);
    expect(external).toEqual([]);
    expect((await client.request(`/api/v1/demo-workspaces/${client.workspaceId}/resets`,'POST',{expectedGeneration:1,confirm:true})).status).toBe(200);
    client.workspaceId=realWorkspace;
    expect(await original.hasSecret(realProvider,'api-key')).toBe(true);
  });

  it('reuses concurrent creation and gives each member an isolated demo without elevating regular permissions',async()=>{
    const owner=new TestClient(server.origin);await owner.login();
    const regular=owner.workspaceId;
    const responses=await Promise.all([owner.request('/api/v1/demo-workspaces','POST'),owner.request('/api/v1/demo-workspaces','POST')]);
    expect(responses.map(response=>response.status).sort()).toEqual([200,201]);
    const first=(await responses[0]!.json()).value,second=(await responses[1]!.json()).value;
    expect(first.workspaceId).toBe(second.workspaceId);
    const invitation=(await(await owner.request('/api/v1/invitations','POST',{email:'fictional-demo-viewer@example.test',role:'viewer'})).json()).value;
    const viewer=new TestClient(server.origin);
    await viewer.acceptInvitation(new URL(invitation.url).searchParams.get('invite')!,'Fictional demo viewer');
    const ownDemo=(await(await viewer.request('/api/v1/demo-workspaces','POST')).json()).value;
    expect(ownDemo.workspaceId).not.toBe(first.workspaceId);
    viewer.workspaceId=first.workspaceId;
    expect((await viewer.request('/api/v1/state')).status).toBe(404);
    expect((await viewer.request(`/api/v1/demo-workspaces/${first.workspaceId}/resets`,'POST',{expectedGeneration:1,confirm:true})).status).toBe(404);
    viewer.workspaceId=regular;
    expect((await viewer.request('/api/v1/workspace/mutations','POST',{type:'save-account',name:'Fictional forbidden account',industry:'Testing',website:'',notes:''})).status).toBe(403);
    viewer.workspaceId=ownDemo.workspaceId;
    expect((await viewer.request('/api/v1/workspace/mutations','POST',{type:'save-account',name:'Fictional private demo edit',industry:'Testing',website:'',notes:''})).status).toBe(200);
    owner.workspaceId=first.workspaceId;
    expect((await(await owner.request('/api/v1/state')).json()).value.workspace.accounts).toHaveLength(7);
    const reopened=(await(await viewer.request('/api/v1/demo-workspaces','POST')).json()).value;
    expect(reopened.workspaceId).toBe(ownDemo.workspaceId);
    expect((await(await viewer.request('/api/v1/state')).json()).value.workspace.accounts).toHaveLength(8);
  });
});
