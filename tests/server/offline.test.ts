import {afterEach,beforeEach,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {testServer,TestClient,testRepository} from '../support/server';

describe('pure read-only last-authorized snapshot acquisition',()=>{
  let server:Awaited<ReturnType<typeof testServer>>,client:TestClient;
  beforeEach(async()=>{server=await testServer();client=new TestClient(server.origin);await client.login();});
  afterEach(async()=>{await server.close();});
  it('captures exact committed customer/document scope without source configuration or queued-job admission',async()=>{
    const first=randomUUID(),second=randomUUID();
    for(const[id,name]of[[first,'Synthetic cached account'],[second,'Synthetic outside account']])await client.request('/api/v1/workspace/mutations','POST',{type:'save-account',id,name,industry:'Synthetic',website:'',notes:''});
    const document=(await(await client.request('/api/v1/documents','POST',{accountId:first,title:'Synthetic saved offline note',path:'knowledge/offline.md',kind:'knowledge',content:'Synthetic exact saved offline text.'})).json()).value;
    const outside=(await(await client.request('/api/v1/documents','POST',{accountId:second,title:'Synthetic different scope',path:'knowledge/outside.md',kind:'knowledge',content:'Synthetic outside text.'})).json()).value;
    const response=await client.request(`/api/v1/offline-snapshot?accountId=${first}&documentIds=${document.id}`),snapshot=(await response.json()).value;
    expect(response.status).toBe(200);expect(snapshot.workspace.accounts.map((account:{id:string})=>account.id)).toEqual([first]);expect(snapshot.documents[0]).toMatchObject({id:document.id,content:document.content,contentHash:document.contentHash});expect(snapshot.scope.workspaceId).toBe(client.workspaceId);expect(snapshot).not.toHaveProperty('providers');expect(snapshot).not.toHaveProperty('jobs');expect(snapshot).not.toHaveProperty('csrfToken');
    expect((await client.request(`/api/v1/offline-snapshot?accountId=${first}&documentIds=${outside.id}`)).status).toBe(409);expect((await client.request('/api/v1/offline-snapshot?path=/private/anything')).status).toBe(400);
    const repository=await testRepository(server,client),id=randomUUID();await repository.transaction(db=>db.query("INSERT INTO jobs(workspace_id,user_id,id,kind,status,request) VALUES($1,$2,$3,'chat','queued',$4)",[client.workspaceId,repository.principal.user.id,id,{runId:id,threadId:id,prompt:'Synthetic queued work must not start during offline capture',connectorIds:[],workflow:'chat'}]));
    await client.request('/api/v1/offline-snapshot');expect((await(await client.request(`/api/v1/jobs/${id}`)).json()).value.status).toBe('queued');
  });
  it('does not disclose another owner conversations or accept missing/duplicate selected documents',async()=>{
    const repo=await testRepository(server,client),threadId=randomUUID();await repo.appendMessage(threadId,undefined,'Synthetic owner-only private thread',{role:'user',content:'synthetic-owner-only-conversation-marker',createdAt:new Date().toISOString()},'career');
    const invitation=(await(await client.request('/api/v1/invitations','POST',{email:'synthetic-offline-peer@example.test',role:'member'})).json()).value,peer=new TestClient(server.origin);await peer.acceptInvitation(new URL(invitation.url).searchParams.get('invite')!,'Synthetic offline peer');
    const peerSnapshot=(await(await peer.request('/api/v1/offline-snapshot')).json()).value;expect(JSON.stringify(peerSnapshot)).not.toContain('synthetic-owner-only-conversation-marker');
    const missing=randomUUID();expect((await client.request(`/api/v1/offline-snapshot?documentIds=${missing}`)).status).toBe(409);expect((await client.request(`/api/v1/offline-snapshot?documentIds=${missing},${missing}`)).status).toBe(400);
  });
});
