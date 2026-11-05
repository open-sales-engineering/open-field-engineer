import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {testServer,TestClient} from '../support/server';
import {apiFixture} from '../support/api';

describe('durable source discovery and reviewed domain imports',()=>{
  let server:Awaited<ReturnType<typeof testServer>>,remote:Awaited<ReturnType<typeof apiFixture>>,client:TestClient;
  const accountId=randomUUID(),connectorId=randomUUID(),profileId=randomUUID();
  beforeAll(async()=>{
    server=await testServer();remote=await apiFixture();client=new TestClient(server.origin);await client.login();
    await client.request('/api/v1/workspace/mutations','POST',{type:'save-account',id:accountId,name:'Synthetic source customer',industry:'',website:'',notes:'',emailDomains:['source.example.test']});
    const config={id:connectorId,label:'Synthetic source API',kind:'api',url:remote.url,authMode:'none',keyMode:'none',enabled:false,allowedTools:[],api:{service:'generic',authentication:'none',operations:[{name:'messages',description:'Synthetic bounded mailbox evidence',method:'GET',path:'/messages',readOnly:true,inputSchema:{type:'object',properties:{},additionalProperties:false},bindings:[]}]}};
    expect((await client.request(`/api/v1/connectors/${connectorId}`,'PUT',{config})).status).toBe(200);
    expect((await client.request(`/api/v1/connectors/${connectorId}/discoveries`,'POST')).status).toBe(200);
    expect((await client.request(`/api/v1/connectors/${connectorId}`,'PUT',{config:{...config,enabled:true,allowedTools:['messages']}})).status).toBe(200);
  },30_000);
  afterAll(async()=>{await remote.close();await server.close();});
  it('persists owner-private suggestions, approves exact reads and imports a source-backed follow-up once',async()=>{
    const saved=await client.request('/api/v1/discovery/profiles','POST',{
      id:profileId,expectedVersion:0,name:'Synthetic inbox',purpose:'inbox',connectorId,toolName:'messages',extraArguments:{},bindings:{},
      mapping:{records:'records',id:'id',title:'title',content:'content',occurredAt:'date',requester:'from',recipients:'to',actionable:'actionable'},
    });
    expect(saved.status).toBe(201);
    remote.setReply({records:[{id:'mail-1',title:'Synthetic request',content:'Please send the synthetic evaluation checklist.',date:'2026-11-03T10:00:00Z',from:'contact@source.example.test',to:['owner@example.test'],actionable:true}]});
    const runId=randomUUID();
    expect((await client.request('/api/v1/jobs','POST',{runId,threadId:randomUUID(),connectorIds:[connectorId],prompt:'Discover original evidence.',workflow:'source-discover',discovery:{profileId,expectedVersion:1,start:'2026-11-02T00:00:00Z',end:'2026-11-09T00:00:00Z'}})).status).toBe(202);
    await expect.poll(async()=>(await(await client.request(`/api/v1/jobs/${runId}`)).json()).value.status,{timeout:10_000}).toBe('waiting_approval');
    const pending=(await(await client.request(`/api/v1/jobs/${runId}`)).json()).value;
    expect(remote.requests).toHaveLength(0);
    await client.request(`/api/v1/jobs/${runId}/decisions`,'POST',{callId:pending.approval.callId,approved:true});
    await expect.poll(async()=>(await(await client.request(`/api/v1/jobs/${runId}`)).json()).value.status,{timeout:10_000}).toBe('completed');
    const candidate=(await(await client.request('/api/v1/discovery')).json()).value.candidates[0];
    expect(candidate.record.accountIds).toEqual([accountId]);
    expect((await client.request(`/api/v1/discovery/candidates/${candidate.id}/reviews`,'POST',{expectedVersion:1,action:'apply'})).status).toBe(200);
    expect((await client.request(`/api/v1/discovery/candidates/${candidate.id}/reviews`,'POST',{expectedVersion:1,action:'apply'})).status).toBe(409);
    const followups=(await(await client.request('/api/v1/follow-ups')).json()).value;
    expect(followups).toHaveLength(1);expect(followups[0].requester).toBe('contact@source.example.test');expect(followups[0].callId).toBeUndefined();
    const invitation=(await(await client.request('/api/v1/invitations','POST',{email:'peer@example.test',role:'member'})).json()).value;
    const peer=new TestClient(server.origin);await peer.acceptInvitation(new URL(invitation.url).searchParams.get('invite')!,'Synthetic peer');
    expect((await(await peer.request('/api/v1/discovery')).json()).value).toEqual({profiles:[],candidates:[]});
    expect((await peer.request(`/api/v1/discovery/candidates/${candidate.id}/reviews`,'POST',{expectedVersion:1,action:'apply'})).status).toBe(409);
  });
});
