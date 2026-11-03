import {beforeAll,afterAll,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {testServer,TestClient} from '../support/server';
import {mcpFixture} from '../support/mcp';

describe('MCP-backed CRM enrichment review and identity binding',()=>{
  let server:Awaited<ReturnType<typeof testServer>>;let remote:Awaited<ReturnType<typeof mcpFixture>>;let client:TestClient;
  const accountId=randomUUID();const connectorId=randomUUID();
  beforeAll(async()=>{
    server=await testServer();remote=await mcpFixture({includeCrm:true});client=new TestClient(server.origin);await client.login();
    await client.request('/api/v1/workspace/mutations','POST',{type:'save-account',id:accountId,name:'Synthetic bound customer',industry:'',website:'',notes:'NOT_A_CONNECTOR_QUERY'});
    const config={id:connectorId,label:'Synthetic CRM MCP',kind:'mcp',authMode:'none',url:`${remote.url}/mcp`,keyMode:'none',enabled:false,allowedTools:[]};
    await client.request(`/api/v1/connectors/${connectorId}`,'PUT',{config});
    expect((await client.request(`/api/v1/connectors/${connectorId}/discoveries`,'POST')).status).toBe(200);
    expect((await client.request(`/api/v1/connectors/${connectorId}`,'PUT',{config:{...config,enabled:true,allowedTools:['fixture_crm']}})).status).toBe(200);
  },30_000);
  afterAll(async()=>{await remote.close();await server.close();});
  async function enrich(){
    const runId=randomUUID();
    const response=await client.request('/api/v1/jobs','POST',{
      runId,threadId:randomUUID(),accountId,prompt:'Enrich the saved account.',connectorIds:[connectorId],workflow:'crm-enrich',
      integration:{connectorId,toolName:'fixture_crm',lookupParameter:'accountName',mapping:{recordsPath:'records',idPath:'id',namePath:'name',revenuePath:'annualRevenue',currencyPath:'currency',websitePath:'website',accountUrlPath:'url'}},
    });
    expect(response.status).toBe(202);
    await expect.poll(async()=>(await(await client.request(`/api/v1/jobs/${runId}`)).json()).value.status,{timeout:10_000}).toBe('waiting_approval');
    const pending=(await(await client.request(`/api/v1/jobs/${runId}`)).json()).value;
    expect(JSON.parse(pending.approval.arguments)).toEqual({accountName:'Synthetic bound customer'});
    expect(pending.approval.arguments).not.toContain('NOT_A_CONNECTOR_QUERY');
    await client.request(`/api/v1/jobs/${runId}/decisions`,'POST',{callId:pending.approval.callId,approved:true});
    await expect.poll(async()=>(await(await client.request(`/api/v1/jobs/${runId}`)).json()).value.status,{timeout:10_000}).toBe('completed');
    return(await(await client.request(`/api/v1/crm/proposals?accountId=${accountId}`)).json()).value.find((row:{status:string})=>row.status==='pending');
  }
  it('uses observed structured MCP values and rejects stale account updates',async()=>{
    const proposal=await enrich();
    expect(proposal.candidates[0].annualRevenue).toBe(4242);
    const original=(await(await client.request('/api/v1/state')).json()).value.workspace.accounts[0];
    expect(original.annualRevenue).toBeUndefined();
    await client.request('/api/v1/workspace/mutations','POST',{type:'save-account',id:accountId,name:'Synthetic bound customer',industry:'Changed during enrichment',website:'',notes:'NOT_A_CONNECTOR_QUERY'});
    expect((await client.request(`/api/v1/crm/proposals/${proposal.id}/reviews`,'POST',{action:'apply',candidateId:'crm-fixture-1'})).status).toBe(409);
    expect((await client.request(`/api/v1/crm/proposals/${proposal.id}/reviews`,'POST',{action:'discard'})).status).toBe(200);
  });
  it('applies only the explicitly selected observed CRM account and invalidates edited amounts',async()=>{
    const proposal=await enrich();
    const applied=await client.request(`/api/v1/crm/proposals/${proposal.id}/reviews`,'POST',{action:'apply',candidateId:'crm-fixture-1'});
    expect(applied.status).toBe(200);
    const account=(await applied.json()).value.workspace.accounts[0];
    expect(account.annualRevenue).toBe(4242);expect(account.currency).toBe('EUR');expect(account.crm.accountId).toBe('crm-fixture-1');expect(account.crm.verifiedAt).toBeTruthy();
    const changed=await client.request('/api/v1/workspace/mutations','POST',{type:'save-account',id:accountId,name:'Synthetic bound customer',industry:'',website:'https://example.test',notes:'',annualRevenue:999});
    const updated=(await changed.json()).value.workspace.accounts[0];
    expect(updated.crm.verifiedAt).toBeUndefined();
  });
});
