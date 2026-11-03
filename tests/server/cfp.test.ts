import {afterEach,beforeEach,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {testServer,TestClient} from '../support/server';
import {mcpFixture} from '../support/mcp';

describe('private CFP research jobs and source approval',()=>{
  let server:Awaited<ReturnType<typeof testServer>>;let remote:Awaited<ReturnType<typeof mcpFixture>>;let client:TestClient;
  const providerId=randomUUID();const connectorId=randomUUID();const accountId=randomUUID();
  const quote='Synthetic Cloud Forum welcomes platform talks. Applications close 2027-01-31.';
  const config=()=>({id:connectorId,label:'Synthetic CFP sources',kind:'mcp',authMode:'none',url:`${remote.url}/mcp`,keyMode:'none',enabled:true,allowedTools:['fixture_read','fixture_write']});
  beforeEach(async()=>{
    server=await testServer();remote=await mcpFixture();client=new TestClient(server.origin);await client.login();
    await client.request('/api/v1/workspace/mutations','POST',{type:'save-account',id:accountId,name:'PRIVATE-CUSTOMER-MARKER',industry:'',website:'',notes:'Never include this customer in event research.'});
    await client.request('/api/v1/memory','POST',{purpose:'work',kind:'preference',content:'PRIVATE-MEMORY-MARKER'});
    await client.request('/api/v1/career/records','POST',{kind:'source',data:{title:'Private Career source',content:'PRIVATE-CAREER-MARKER',sourceType:'manual',url:''}});
    await client.request(`/api/v1/providers/${providerId}`,'PUT',{config:{id:providerId,label:'Synthetic CFP model',kind:'compatible',baseUrl:`${remote.url}/v1`,model:'fixture-model',keyMode:'none'}});
    expect((await client.request(`/api/v1/connectors/${connectorId}`,'PUT',{config:{...config(),enabled:false,allowedTools:[]}})).status).toBe(200);
    expect((await client.request(`/api/v1/connectors/${connectorId}/discoveries`,'POST')).status).toBe(200);
    expect((await client.request(`/api/v1/connectors/${connectorId}`,'PUT',{config:config()})).status).toBe(200);
    remote.setToolReply(`${quote} Apply at https://events.example.test/cloud/cfp`);
    remote.setModelReply(JSON.stringify({findings:[{eventName:'Synthetic Cloud Forum',cfpUrl:'https://events.example.test/cloud/cfp',deadlineText:'2027-01-31',relevance:'Matches the explicit criteria.',pitchIdea:'A synthetic platform talk.',sourceQuote:quote}],coverage:'One synthetic source was checked.'}));
  });
  afterEach(async()=>{await server.close();await remote.close();});
  const request=()=>({runId:randomUUID(),threadId:randomUUID(),providerId,workflow:'cfp-research',prompt:'Find relevant synthetic CFPs.',connectorIds:[connectorId],cfp:{topics:'Synthetic platform engineering',background:'Explicit synthetic speaking background.',region:'Remote',formats:'Talks'}});
  async function job(id:string){return(await(await client.request(`/api/v1/jobs/${id}`)).json()).value;}
  async function approve(id:string,approved=true){
    await expect.poll(async()=>(await job(id)).status,{timeout:10_000}).toBe('waiting_approval');
    const pending=await job(id);
    expect(pending.approval.tool).toBe('fixture_read');expect(remote.executions).toBe(0);
    expect((await client.request(`/api/v1/jobs/${id}/decisions`,'POST',{callId:pending.approval.callId,approved})).status).toBe(200);
  }
  it('researches only approved source evidence, excludes local contexts and persists a private report',async()=>{
    const input=request();expect((await client.request('/api/v1/jobs','POST',input)).status).toBe(202);
    await approve(input.runId);
    await expect.poll(async()=>(await job(input.runId)).status,{timeout:10_000}).toBe('completed');
    const state=(await(await client.request('/api/v1/state')).json()).value;
    expect(state.workspace.artifacts).toHaveLength(1);expect(state.workspace.artifacts[0].playbookId).toBe('cfp-suggestions');
    expect(state.workspace.artifacts[0].content).toContain(quote);
    const sent=JSON.stringify(remote.modelRequests);
    for(const marker of['PRIVATE-CUSTOMER-MARKER','PRIVATE-MEMORY-MARKER','PRIVATE-CAREER-MARKER','fixture_write','read_customer_context'])expect(sent).not.toContain(marker);
    expect(sent).toContain('Explicit synthetic speaking background.');
    const invite=await client.request('/api/v1/invitations','POST',{email:'cfp-reader@example.test',role:'admin'});
    const other=new TestClient(server.origin);await other.acceptInvitation(new URL((await invite.json()).value.url).searchParams.get('invite')!,'Synthetic CFP reader');
    const hidden=(await(await other.request('/api/v1/state')).json()).value;
    expect(hidden.workspace.artifacts).toEqual([]);expect(hidden.workspace.threads).toEqual([]);
  },10_000);
  it('denies a source call without executing it or saving a report',async()=>{
    const input=request();await client.request('/api/v1/jobs','POST',input);await approve(input.runId,false);
    await expect.poll(async()=>(await job(input.runId)).status,{timeout:10_000}).toBe('cancelled');
    expect(remote.executions).toBe(0);expect((await(await client.request('/api/v1/state')).json()).value.workspace.artifacts).toEqual([]);
  });
  it('rejects wrong context and write-only integrations',async()=>{
    expect((await client.request('/api/v1/jobs','POST',{...request(),accountId})).status).toBe(403);
    expect((await client.request(`/api/v1/connectors/${connectorId}`,'PUT',{config:{...config(),allowedTools:['fixture_write']}})).status).toBe(200);
    const input=request();await client.request('/api/v1/jobs','POST',input);
    await expect.poll(async()=>(await job(input.runId)).status,{timeout:10_000}).toBe('failed');
    expect((await job(input.runId)).error.code).toBe('OFE_CFP_READ_TOOLS');expect(remote.executions).toBe(0);
  });
});
