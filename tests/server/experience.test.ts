import {beforeAll,afterAll,describe,expect,it} from 'vitest';
import {testServer,TestClient} from '../support/server';
import {uiPreferencesSchema} from '@ofe/contracts/domain';

describe('private UX preferences and durable notification groups',()=>{
  let server:Awaited<ReturnType<typeof testServer>>,owner:TestClient,peer:TestClient;
  beforeAll(async()=>{
    server=await testServer();owner=new TestClient(server.origin);await owner.login();
    const invitation=(await(await owner.request('/api/v1/invitations','POST',{email:'peer@example.test',role:'admin'})).json()).value;
    peer=new TestClient(server.origin);await peer.acceptInvitation(new URL(invitation.url).searchParams.get('invite')!,'Synthetic peer');
  });
  afterAll(async()=>{await server.close();});
  it('versions personal navigation and rejects inaccessible, conflicting or reserved controls',async()=>{
    const settings=uiPreferencesSchema.parse({navigation:{items:{accounts:{label:'My synthetic accounts',order:2,hidden:false}}},shortcuts:{assistant:'Shift+Alt+C'}});
    expect(settings.shortcuts.assistant).toBe('Alt+Shift+C');
    const saved=await owner.request('/api/v1/experience','PUT',{settings,expectedVersion:0});expect(saved.status).toBe(200);
    expect((await owner.request('/api/v1/experience','PUT',{settings,expectedVersion:0})).status).toBe(409);
    expect((await(await peer.request('/api/v1/experience')).json()).value.version).toBe(0);
    expect((await owner.request('/api/v1/experience','PUT',{settings:{...settings,shortcuts:{accounts:'Ctrl+Q'}},expectedVersion:1})).status).toBe(400);
    expect((await owner.request('/api/v1/experience','PUT',{settings:{...settings,navigation:{items:{settings:{hidden:true}}}},expectedVersion:1})).status).toBe(400);
  });
  it('groups repeated errors, preserves dismissed history and isolates other workspace members',async()=>{
    const body={code:'OFE_SYNTHETIC_ERROR',level:'error',message:'Synthetic source failed without private data.',view:'runs'};
    expect((await owner.request('/api/v1/notifications','POST',body)).status).toBe(201);await owner.request('/api/v1/notifications','POST',body);
    const records=(await(await owner.request('/api/v1/notifications')).json()).value;expect(records).toHaveLength(1);expect(records[0].count).toBe(2);
    expect((await(await peer.request('/api/v1/notifications')).json()).value).toEqual([]);
    expect((await peer.request('/api/v1/notifications','PATCH',{id:records[0].id,action:'dismiss'})).status).toBe(404);
    const updated=(await(await owner.request('/api/v1/notifications','PATCH',{id:records[0].id,action:'dismiss'})).json()).value;
    expect(updated[0].dismissed).toBe(true);
    expect((await(await owner.request('/api/v1/notifications')).json()).value[0].count).toBe(2);
  });
});
