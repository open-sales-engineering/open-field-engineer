import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { connectorDirectory } from '@ofe/contracts';
import { testServer, TestClient } from '../support/server';
import { mcpFixture } from '../support/mcp';

describe('MCP discovery, tool permissions and durable server tasks', () => {
  let server: Awaited<ReturnType<typeof testServer>>;
  let remote: Awaited<ReturnType<typeof mcpFixture>>;
  let client: TestClient;
  const providerId=randomUUID();
  const connectorId=randomUUID();
  const accountId=randomUUID();
  beforeAll(async () => {
    server=await testServer();remote=await mcpFixture();
    client=new TestClient(server.origin);await client.login();
    expect((await client.request('/api/v1/workspace/mutations','POST',{type:'save-account',id:accountId,name:'Synthetic task account',industry:'',website:'',notes:'Synthetic evidence.'})).status).toBe(200);
    expect((await client.request(`/api/v1/providers/${providerId}`,'PUT',{config:{id:providerId,label:'Synthetic local provider',kind:'compatible',baseUrl:`${remote.url}/v1`,model:'fixture-model',keyMode:'none'}})).status).toBe(200);
    expect((await client.request(`/api/v1/connectors/${connectorId}`,'PUT',{config:{id:connectorId,label:'Synthetic MCP',kind:'mcp',authMode:'none',url:`${remote.url}/mcp`,keyMode:'none',enabled:false,allowedTools:[]}})).status).toBe(200);
  },30_000);
  afterAll(async()=>{await remote.close();await server.close();});
  async function job(id:string) { const response=await client.request(`/api/v1/jobs/${id}`);return (await response.json()).value; }
  async function submit(connectors=[connectorId]) {
    const request={runId:randomUUID(),threadId:randomUUID(),accountId,providerId,prompt:'Prepare a synthetic evaluation.',playbookId:'evaluation',connectorIds:connectors};
    const response=await client.request('/api/v1/jobs','POST',request);
    expect(response.status).toBe(202);
    return request;
  }
  it('ships the connector directory without seeded credentials or repository targets',async()=>{
    const response=await client.request('/api/v1/mcp/presets');
    const value=(await response.json()).value as Record<string,unknown>[];
    const byId=new Map(value.map(item=>[item.id,item]));
    expect(value).toHaveLength(connectorDirectory.length);
    expect(byId.get('slack')?.url).toBe('https://mcp.slack.com/mcp');
    expect(byId.get('github')?.url).toBe('https://api.githubcopilot.com/mcp/');
    for(const id of['salesforce','hubspot','atlassian','vanta','expensify','notion','linear','ramp'])expect(byId.has(id),id).toBe(true);
    const allowed=['authentication','category','description','docsUrl','id','issuer','name','oauth','scopes','setup','tier','url','variants'];
    for(const preset of value)for(const key of Object.keys(preset))expect(allowed).toContain(key);
    // Sign-in defaults describe how a vendor's authorization server behaves, never a client, secret or tenant.
    for(const preset of value)for(const key of Object.keys(preset.oauth??{}))expect(['authorizationParameters','clientAuthentication','resourceIndicator']).toContain(key);
  });
  it('requires live discovery before accepting selected tool names',async()=>{
    const forged=await client.request(`/api/v1/connectors/${connectorId}`,'PUT',{
      config:{id:connectorId,label:'Synthetic MCP',kind:'mcp',authMode:'none',url:`${remote.url}/mcp`,keyMode:'none',enabled:true,allowedTools:['fixture_read']},
    });
    expect(forged.status).toBe(409);
    const discovery=await client.request(`/api/v1/connectors/${connectorId}/discoveries`,'POST');
    expect(discovery.status).toBe(200);
    const tools=(await discovery.json()).value;
    expect(tools).toHaveLength(2);expect(tools[1].destructiveHint).toBe(true);
    const selected=await client.request(`/api/v1/connectors/${connectorId}`,'PUT',{
      config:{id:connectorId,label:'Synthetic MCP',kind:'mcp',authMode:'none',url:`${remote.url}/mcp`,keyMode:'none',enabled:true,allowedTools:['fixture_read']},
    });
    expect(selected.status).toBe(200);
    const invented=await client.request(`/api/v1/connectors/${connectorId}`,'PUT',{
      config:{id:connectorId,label:'Synthetic MCP',kind:'mcp',authMode:'none',url:`${remote.url}/mcp`,keyMode:'none',enabled:true,allowedTools:['not_discovered']},
    });
    expect(invented.status).toBe(409);
  });
  it('keeps the task running without a connected client and executes only the exact approved call',async()=>{
    const request=await submit();
    await expect.poll(async()=> (await job(request.runId)).status,{timeout:10_000}).toBe('waiting_approval');
    const pending=await job(request.runId);
    expect(remote.executions).toBe(0);
    expect((await client.request(`/api/v1/jobs/${request.runId}/decisions`,'POST',{callId:randomUUID(),approved:true})).status).toBe(409);
    expect((await client.request(`/api/v1/jobs/${request.runId}/decisions`,'POST',{callId:pending.approval.callId,approved:true})).status).toBe(200);
    expect((await job(request.runId)).approval).toBeUndefined();
    await expect.poll(async()=> (await job(request.runId)).status,{timeout:10_000}).toBe('completed');
    expect(remote.executions).toBe(1);
    const state=(await (await client.request('/api/v1/state')).json()).value;
    expect(state.workspace.artifacts).toHaveLength(1);
    expect(state.workspace.threads[0].messages).toHaveLength(2);
    expect(JSON.stringify(remote.modelRequests)).toContain('Synthetic MCP source evidence');
    expect((await client.request(`/api/v1/jobs/${request.runId}/decisions`,'POST',{callId:pending.approval.callId,approved:true})).status).toBe(409);
  });
  it('denies a tool without execution or a new completed draft',async()=>{
    const request=await submit();
    await expect.poll(async()=> (await job(request.runId)).status,{timeout:10_000}).toBe('waiting_approval');
    const pending=await job(request.runId);
    expect((await client.request(`/api/v1/jobs/${request.runId}/decisions`,'POST',{callId:pending.approval.callId,approved:false})).status).toBe(200);
    await expect.poll(async()=> (await job(request.runId)).status,{timeout:10_000}).toBe('cancelled');
    expect(remote.executions).toBe(1);
    const state=(await (await client.request('/api/v1/state')).json()).value;
    expect(state.workspace.artifacts).toHaveLength(1);
  });
  it('cancels a provider request and does not commit its completion',async()=>{
    remote.setDelay(10_000);
    const request=await submit([]);
    await expect.poll(async()=> (await job(request.runId)).status,{timeout:10_000}).toBe('running');
    expect((await client.request(`/api/v1/jobs/${request.runId}/cancellations`,'POST')).status).toBe(200);
    await expect.poll(async()=> (await job(request.runId)).status,{timeout:10_000}).toBe('cancelled');
    const state=(await (await client.request('/api/v1/state')).json()).value;
    expect(state.workspace.artifacts).toHaveLength(1);
    remote.setDelay(0);
  });
  it('requires fresh review when a permitted remote tool changes its description or schema',async()=>{
    remote.setReadDescription('Changed synthetic evidence lookup semantics.');
    const changed=await submit();
    await expect.poll(async()=>(await job(changed.runId)).status,{timeout:10_000}).toBe('failed');
    expect((await job(changed.runId)).error.code).toBe('OFE_MCP_CHANGED');expect(remote.executions).toBe(1);
    expect((await client.request(`/api/v1/connectors/${connectorId}/discoveries`,'POST')).status).toBe(200);
    const state=(await(await client.request('/api/v1/state')).json()).value;
    expect(state.connectors.find((row:{id:string})=>row.id===connectorId)).toMatchObject({enabled:false,allowedTools:[]});
    expect((await client.request(`/api/v1/connectors/${connectorId}`,'PUT',{config:{id:connectorId,label:'Synthetic MCP',kind:'mcp',authMode:'none',url:`${remote.url}/mcp`,keyMode:'none',enabled:true,allowedTools:['fixture_read']}})).status).toBe(200);
    const accepted=await submit();
    await expect.poll(async()=>(await job(accepted.runId)).status,{timeout:10_000}).toBe('waiting_approval');
    expect((await client.request(`/api/v1/jobs/${accepted.runId}/decisions`,'POST',{callId:(await job(accepted.runId)).approval.callId,approved:false})).status).toBe(200);
    await expect.poll(async()=>(await job(accepted.runId)).status,{timeout:10_000}).toBe('cancelled');
  });
  it('cannot carry an allowed tool list onto a different MCP endpoint',async()=>{
    const response=await client.request(`/api/v1/connectors/${connectorId}`,'PUT',{config:{id:connectorId,label:'Changed endpoint',kind:'mcp',authMode:'none',url:`${remote.url}/different-mcp`,keyMode:'none',enabled:true,allowedTools:['fixture_read']}});
    expect(response.status).toBe(409);expect(remote.executions).toBe(1);
  });
});
