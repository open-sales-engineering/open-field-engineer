import {afterEach,beforeEach,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {TestClient,testServer} from '../support/server';
import {mcpFixture} from '../support/mcp';
import {apiFixture} from '../support/api';

describe('explicit read-only alternate calendar source',()=>{
  let server:Awaited<ReturnType<typeof testServer>>,client:TestClient,remote:Awaited<ReturnType<typeof mcpFixture>>,api:Awaited<ReturnType<typeof apiFixture>>,connectorId:string,profileId:string;
  beforeEach(async()=>{
    server=await testServer();client=new TestClient(server.origin);await client.login();remote=await mcpFixture();api=await apiFixture();connectorId=randomUUID();profileId=randomUUID();
    const config={id:connectorId,label:'Synthetic alternate calendar',kind:'mcp',authMode:'none',keyMode:'none',url:`${remote.url}/mcp`,enabled:false,allowedTools:[] as string[]};
    await client.request(`/api/v1/connectors/${connectorId}`,'PUT',{config});await client.request(`/api/v1/connectors/${connectorId}/discoveries`,'POST');await client.request(`/api/v1/connectors/${connectorId}`,'PUT',{config:{...config,enabled:true,allowedTools:['fixture_read']}});
  });
  afterEach(async()=>{await server.close();await remote.close();await api.close();});
  async function profile(){
    const saved=await client.request('/api/v1/discovery/profiles','POST',{id:profileId,expectedVersion:0,name:'Synthetic self-participant alternate calendar',purpose:'meeting',connectorId,toolName:'fixture_read',mapping:{records:'records',id:'id',title:'title',occurredAt:'start',end:'end',participants:'participants'},bindings:{query:'start',end:'end'},extraArguments:{}});expect(saved.status).toBe(201);
  }
  const records=(self='owner@example.test')=>({records:[{id:'synthetic-alternate-event',title:'Synthetic read-only alternate meeting',start:'2031-03-24T10:00:00Z',end:'2031-03-24T10:45:00Z',participants:[self,'customer@customer.example.test']}]});
  async function run(approved=true){
    const runId=randomUUID();const created=await client.request('/api/v1/jobs','POST',{runId,threadId:randomUUID(),prompt:'Read one explicitly approved alternate calendar week.',connectorIds:[],workflow:'calendar-alternate',alternateCalendar:{profileId,expectedVersion:1,start:'2031-03-24',timezone:'UTC'}});expect(created.status).toBe(202);
    let lastTool='';
    await expect.poll(async()=>{const job=(await(await client.request(`/api/v1/jobs/${runId}`)).json()).value;if(job.status==='waiting_approval'&&job.approval){lastTool=job.approval.tool;await client.request(`/api/v1/jobs/${runId}/decisions`,'POST',{callId:job.approval.callId,approved});}return job.status;},{timeout:10_000}).toMatch(/completed|failed|cancelled/);
    return{job:(await(await client.request(`/api/v1/jobs/${runId}`)).json()).value,tool:lastTool};
  }
  it('loads a real self-participant source without native calendars and refuses unrelated meetings',async()=>{
    await profile();remote.setToolReply(JSON.stringify(records()));expect((await run()).job.status).toBe('completed');
    let cached=(await(await client.request('/api/v1/calendars/alternates?start=2031-03-24&timezone=UTC')).json()).value;expect(cached[0].events).toMatchObject([{title:'Synthetic read-only alternate meeting'}]);
    expect((await(await client.request('/api/v1/calendars/connections')).json()).value).toEqual([]);
    remote.setToolReply(JSON.stringify(records('someone-else@example.test')));expect((await run()).job.error.code).toBe('OFE_ALTERNATE_CALENDAR_SELF');
    cached=(await(await client.request('/api/v1/calendars/alternates?start=2031-03-31&timezone=UTC')).json()).value;expect(cached).toEqual([]);
  });
  it('resolves an explicitly paired API before approval and never retries its error through MCP',async()=>{
    const apiId=randomUUID(),config={id:apiId,label:'Synthetic alternate API',kind:'api',url:api.url,authMode:'none',keyMode:'none',enabled:false,allowedTools:[] as string[],api:{service:'generic',authentication:'none',operations:[{name:'read_week',description:'Read the exact synthetic alternate week.',method:'GET',path:'/week',readOnly:true,inputSchema:{type:'object',properties:{query:{type:'string'},end:{type:'string'}},required:['query','end'],additionalProperties:false},bindings:[{argument:'query',location:'query',key:'start'},{argument:'end',location:'query',key:'end'}]}]}};
    await client.request(`/api/v1/connectors/${apiId}`,'PUT',{config});await client.request(`/api/v1/connectors/${apiId}/discoveries`,'POST');await client.request(`/api/v1/connectors/${apiId}`,'PUT',{config:{...config,enabled:true,allowedTools:['read_week']}});
    const state=(await(await client.request('/api/v1/state')).json()).value,source=state.connectors.find((connector:{id:string})=>connector.id===connectorId);
    await client.request(`/api/v1/connectors/${connectorId}`,'PUT',{config:{...source,apiAlternatives:{fixture_read:{connectorId:apiId,toolName:'read_week',argumentMap:{}}}}});await profile();
    api.setReply(records());expect((await run()).tool).toBe('API generic: read_week');expect(remote.executions).toBe(0);
    api.setReply({error:'Synthetic rejected alternate read'},403);expect((await run()).job.status).toBe('failed');expect(remote.executions).toBe(0);expect(api.requests).toHaveLength(2);
  });
});
