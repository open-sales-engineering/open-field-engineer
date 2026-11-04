import {beforeAll,afterAll,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {testServer,TestClient} from '../support/server';
import {apiFixture} from '../support/api';

describe('public release contact discovery and queue suppression',()=>{
  let server:Awaited<ReturnType<typeof testServer>>,api:Awaited<ReturnType<typeof apiFixture>>,client:TestClient,releaseId:string;
  const connectorId=randomUUID(),profileId=randomUUID();
  beforeAll(async()=>{
    server=await testServer();api=await apiFixture();client=new TestClient(server.origin);await client.login();
    api.setReply({items:[{id:'release-1',title:'Synthetic evaluation release',summary:'A synthetic evaluation capability.',url:'https://example.test/release'}]});
    const source=(await(await client.request('/api/v1/releases/sources','POST',{name:'Synthetic release feed',url:`${api.url}/feed`,format:'json-feed',enabled:true})).json()).value.sources[0];
    releaseId=(await(await client.request(`/api/v1/releases/sources/${source.id}/refreshes`,'POST')).json()).value.releases[0].id;
    const config={id:connectorId,label:'Synthetic public catalog API',kind:'api',url:api.url,authMode:'none',keyMode:'none',enabled:false,allowedTools:[],api:{service:'generic',authentication:'none',operations:[{name:'contacts',description:'Read synthetic public contact records',method:'GET',path:'/contacts',readOnly:true,inputSchema:{type:'object',properties:{query:{type:'string'}},required:['query'],additionalProperties:false},bindings:[{argument:'query',location:'query',key:'q'}]}]}};
    await client.request(`/api/v1/connectors/${connectorId}`,'PUT',{config});await client.request(`/api/v1/connectors/${connectorId}/discoveries`,'POST');await client.request(`/api/v1/connectors/${connectorId}`,'PUT',{config:{...config,enabled:true,allowedTools:['contacts']}});
    expect((await client.request('/api/v1/discovery/profiles','POST',{id:profileId,expectedVersion:0,name:'Synthetic public contacts',purpose:'release-contact',connectorId,toolName:'contacts',releaseId,bindings:{query:'releaseTitle'},extraArguments:{},mapping:{records:'records',id:'id',title:'title',content:'content',url:'url',public:'public',owner:'owner'}})).status).toBe(201);
  });
  afterAll(async()=>{await api.close();await server.close();});
  it('approves derived release arguments, applies only public evidence and coalesces one-shot queues',async()=>{
    api.setReply({records:[{id:'contact-1',title:'Synthetic evaluation owners',content:'Public evaluation ownership evidence.',url:'https://example.test/public-channel',public:true,owner:'Synthetic observed owner'}]});
    const runId=randomUUID();
    await client.request('/api/v1/jobs','POST',{runId,threadId:randomUUID(),connectorIds:[connectorId],prompt:'Discover public release contacts.',workflow:'source-discover',discovery:{profileId,expectedVersion:1,start:'2026-11-01T00:00:00Z',end:'2026-11-05T00:00:00Z'}});
    await expect.poll(async()=>(await(await client.request(`/api/v1/jobs/${runId}`)).json()).value.status,{timeout:10_000}).toBe('waiting_approval');
    const approval=(await(await client.request(`/api/v1/jobs/${runId}`)).json()).value.approval;
    expect(approval.arguments).toContain('Synthetic+evaluation+release');expect(api.requests.filter(request=>request.path.startsWith('/contacts'))).toEqual([]);
    await client.request(`/api/v1/jobs/${runId}/decisions`,'POST',{callId:approval.callId,approved:true});
    await expect.poll(async()=>(await(await client.request(`/api/v1/jobs/${runId}`)).json()).value.status,{timeout:10_000}).toBe('completed');
    const candidate=(await(await client.request('/api/v1/discovery')).json()).value.candidates[0];
    expect((await client.request(`/api/v1/discovery/candidates/${candidate.id}/reviews`,'POST',{expectedVersion:candidate.version,action:'apply'})).status).toBe(200);
    const release=(await(await client.request('/api/v1/releases')).json()).value.releases[0];expect(release.contactUrl).toBe('https://example.test/public-channel');expect(release.owner).toBe('Synthetic observed owner');expect(release.metadataEvidence).toHaveLength(1);
    for(let index=0;index<2;index++)expect((await client.request('/api/v1/releases/discovery-queue','POST',{releaseIds:[releaseId]})).status).toBe(202);
    const schedules=(await(await client.request('/api/v1/schedules')).json()).value;expect(schedules).toHaveLength(1);expect(schedules[0].runOnce).toBe(true);
    await client.request(`/api/v1/releases/${releaseId}/discovery-clear`,'POST',{expectedVersion:release.version,confirm:true});
    expect((await client.request('/api/v1/releases/discovery-queue','POST',{releaseIds:[releaseId]})).status).toBe(409);
  });
});
