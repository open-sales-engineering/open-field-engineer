import {afterEach,beforeEach,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {jobSummarySchema} from '@ofe/contracts/runtime';
import {ticketWorkspaceSchema} from '@ofe/contracts/domain';
import {testServer,TestClient,testRepository} from '../support/server';
import {mcpFixture} from '../support/mcp';
import {apiFixture} from '../support/api';

describe('API-first operations with separately configured MCP alternatives',()=>{
  let server:Awaited<ReturnType<typeof testServer>>;let remote:Awaited<ReturnType<typeof mcpFixture>>;let api:Awaited<ReturnType<typeof apiFixture>>;let client:TestClient;
  const apiId=randomUUID();const mcpId=randomUUID();const accountId=randomUUID();
  const operations=[
    {name:'lookup',description:'Read synthetic records.',method:'GET',path:'/lookup',readOnly:true,inputSchema:{type:'object',properties:{query:{type:'string'}},required:['query'],additionalProperties:false},bindings:[{argument:'query',location:'query',key:'q'}]},
    {name:'write_record',description:'Write one explicitly approved synthetic record.',method:'POST',path:'/records',readOnly:false,inputSchema:{type:'object',properties:{value:{type:'string'}},required:['value'],additionalProperties:false},bindings:[{argument:'value',location:'body',key:'record.value'}],body:{record:{}}},
  ];
  const apiConfig=()=>({id:apiId,label:'Synthetic JSON API',kind:'api',url:api.url,authMode:'token',keyMode:'stored',enabled:true,allowedTools:['lookup','write_record'],api:{service:'generic',authentication:'header',headerName:'X-API-Key',operations}});
  const mcpConfig=()=>({id:mcpId,label:'Synthetic MCP alternative',kind:'mcp',url:`${remote.url}/mcp`,authMode:'none',keyMode:'none',enabled:true,allowedTools:['fixture_read','fixture_write']});
  beforeEach(async()=>{
    server=await testServer();remote=await mcpFixture();api=await apiFixture();client=new TestClient(server.origin);await client.login();
    await client.request('/api/v1/workspace/mutations','POST',{type:'save-account',id:accountId,name:'Synthetic API customer',industry:'',website:'',notes:''});
    expect((await client.request(`/api/v1/connectors/${apiId}`,'PUT',{config:{...apiConfig(),enabled:false,allowedTools:[]},apiKey:'synthetic-api-token'})).status).toBe(200);
    expect((await client.request(`/api/v1/connectors/${apiId}/discoveries`,'POST')).status).toBe(200);
    expect((await client.request(`/api/v1/connectors/${apiId}`,'PUT',{config:apiConfig()})).status).toBe(200);
    await client.request(`/api/v1/connectors/${mcpId}`,'PUT',{config:{...mcpConfig(),enabled:false,allowedTools:[]}});
    await client.request(`/api/v1/connectors/${mcpId}/discoveries`,'POST');
    await client.request(`/api/v1/connectors/${mcpId}`,'PUT',{config:mcpConfig()});
  });
  afterEach(async()=>{await server.close();await remote.close();await api.close();});
  const request=(connectorId=mcpId,toolName='fixture_read',args:Record<string,unknown>={query:'synthetic'})=>({runId:randomUUID(),threadId:randomUUID(),workflow:'mcp-tool',prompt:'Read an explicitly approved synthetic integration.',connectorIds:[connectorId],integration:{connectorId,toolName,arguments:args}});
  async function job(id:string){return jobSummarySchema.parse((await(await client.request(`/api/v1/jobs/${id}`)).json()).value);}
  async function pending(id:string){
    await expect.poll(async()=>(await job(id)).status,{timeout:10_000}).toBe('waiting_approval');
    const approval=(await job(id)).approval;if(!approval)throw new Error('Synthetic approval missing.');return approval;
  }
  async function decide(id:string,approved=true){
    const approval=await pending(id);
    expect((await client.request(`/api/v1/jobs/${id}/decisions`,'POST',{callId:approval.callId,approved})).status).toBe(200);
    return approval;
  }
  async function pair(argumentMap={},responseMap?:Record<string,string>){
    const config={...mcpConfig(),apiAlternatives:{fixture_read:{connectorId:apiId,toolName:'lookup',argumentMap,responseMap}}};
    expect((await client.request(`/api/v1/connectors/${mcpId}`,'PUT',{config})).status).toBe(200);
  }
  it('chooses API when both configured transports support the paired operation, before exact approval',async()=>{
    await pair();const input=request();await client.request('/api/v1/jobs','POST',input);
    const approval=await pending(input.runId);
    expect(approval.tool).toBe('API generic: lookup');
    expect(JSON.parse(approval.arguments)).toEqual({method:'GET',url:`${api.url}/lookup?q=synthetic`});
    expect(approval.arguments).not.toContain('synthetic-api-token');
    expect(api.requests).toHaveLength(0);expect(remote.executions).toBe(0);
    await decide(input.runId);
    await expect.poll(async()=>(await job(input.runId)).status).toBe('completed');
    expect(api.requests).toMatchObject([{method:'GET',path:'/lookup?q=synthetic',apiKey:'synthetic-api-token'}]);expect(remote.executions).toBe(0);
    expect((await job(input.runId)).result?.execution).toMatchObject({transport:'api',connectorId:apiId,operationName:'lookup'});
    const state=JSON.stringify((await(await client.request('/api/v1/state')).json()).value);
    expect(state).not.toContain('synthetic-api-token');
  });
  it('uses API-only operations without requiring an MCP connection or model',async()=>{
    const input=request(apiId,'lookup');await client.request('/api/v1/jobs','POST',input);await decide(input.runId);
    await expect.poll(async()=>(await job(input.runId)).status).toBe('completed');
    expect(api.requests).toHaveLength(1);expect(remote.executions).toBe(0);expect(remote.modelRequests).toEqual([]);
  });
  it('does not contact MCP when its paired API can execute, even when MCP is unavailable',async()=>{
    await pair();const before=remote.transportRequests;remote.setUnavailable(true);
    const input=request();await client.request('/api/v1/jobs','POST',input);await decide(input.runId);
    await expect.poll(async()=>(await job(input.runId)).status).toBe('completed');
    expect(api.requests).toHaveLength(1);expect(remote.transportRequests).toBe(before);expect(remote.executions).toBe(0);
  });
  it('requires explicit re-pairing when an enabled API catalog changes',async()=>{
    await pair();
    const changed={...apiConfig(),api:{...apiConfig().api,operations:operations.map(operation=>operation.name==='lookup'?{...operation,path:'/changed-lookup'}:operation)}};
    expect((await client.request(`/api/v1/connectors/${apiId}`,'PUT',{config:{...changed,enabled:false,allowedTools:[]}})).status).toBe(200);
    await client.request(`/api/v1/connectors/${apiId}/discoveries`,'POST');
    await client.request(`/api/v1/connectors/${apiId}`,'PUT',{config:changed});
    const input=request();await client.request('/api/v1/jobs','POST',input);
    await expect.poll(async()=>(await job(input.runId)).status).toBe('failed');
    expect((await job(input.runId)).error?.code).toBe('OFE_API_ROUTE_CHANGED');
    expect(api.requests).toHaveLength(0);expect(remote.executions).toBe(0);
  });
  it('keeps MCP-only operations and unsupported API argument variants available without an API attempt',async()=>{
    await pair();const input=request(mcpId,'fixture_read',{query:'synthetic',unsupportedVariant:true});
    await client.request('/api/v1/jobs','POST',input);const approval=await decide(input.runId);
    expect(approval.tool).toBe('fixture_read');await expect.poll(async()=>(await job(input.runId)).status).toBe('completed');
    expect(api.requests).toHaveLength(0);expect(remote.executions).toBe(1);
    const other=request(mcpId,'fixture_write',{});await client.request('/api/v1/jobs','POST',other);await decide(other.runId);
    await expect.poll(async()=>(await job(other.runId)).status).toBe('completed');expect(api.requests).toHaveLength(0);
  });
  it('can disable an API counterpart without losing independently permitted MCP operations',async()=>{
    await pair();await client.request(`/api/v1/connectors/${apiId}`,'PUT',{config:{...apiConfig(),enabled:false}});
    const state=(await(await client.request('/api/v1/state')).json()).value;
    const source=state.connectors.find((row:{id:string})=>row.id===mcpId);
    expect((await client.request(`/api/v1/connectors/${mcpId}`,'PUT',{config:{...source,enabled:false}})).status).toBe(200);
    expect((await client.request(`/api/v1/connectors/${mcpId}`,'PUT',{config:{...source,enabled:true}})).status).toBe(200);
    const input=request();await client.request('/api/v1/jobs','POST',input);const approval=await decide(input.runId);
    expect(approval.tool).toBe('fixture_read');await expect.poll(async()=>(await job(input.runId)).status).toBe('completed');
    expect(api.requests).toHaveLength(0);expect(remote.executions).toBe(1);
  });
  it('routes different operations inside one MCP tool through checked selector variants',async()=>{
    const extra={...operations[0]!,name:'lookup_comments',path:'/comments'};
    const config={...apiConfig(),allowedTools:['lookup','lookup_comments'],api:{...apiConfig().api,operations:[...operations,extra]}};
    await client.request(`/api/v1/connectors/${apiId}`,'PUT',{config:{...config,enabled:false,allowedTools:[]}});
    await client.request(`/api/v1/connectors/${apiId}/discoveries`,'POST');
    await client.request(`/api/v1/connectors/${apiId}`,'PUT',{config});
    const routes=[
      {connectorId:apiId,toolName:'lookup',conditions:{method:'get',owner:'example-owner'},argumentMap:{}},
      {connectorId:apiId,toolName:'lookup_comments',conditions:{method:'comments',owner:'example-owner'},argumentMap:{}},
    ];
    expect((await client.request(`/api/v1/connectors/${mcpId}`,'PUT',{config:{...mcpConfig(),apiAlternatives:{fixture_read:routes}}})).status).toBe(200);
    const before=remote.transportRequests;
    const input=request(mcpId,'fixture_read',{method:'comments',owner:'example-owner',query:'synthetic'});
    await client.request('/api/v1/jobs','POST',input);const approval=await decide(input.runId);
    expect(approval.tool).toBe('API generic: lookup_comments');
    await expect.poll(async()=>(await job(input.runId)).status).toBe('completed');
    expect(api.requests[0]?.path).toBe('/comments?q=synthetic');expect(remote.transportRequests).toBe(before);
    const unmatched=request(mcpId,'fixture_read',{method:'get',owner:'different-owner',query:'synthetic'});
    await client.request('/api/v1/jobs','POST',unmatched);expect((await decide(unmatched.runId)).tool).toBe('fixture_read');
    await expect.poll(async()=>(await job(unmatched.runId)).status).toBe('completed');
    expect(api.requests).toHaveLength(1);expect(remote.executions).toBe(1);
  });
  it.each([401,403,429,500])('surfaces API HTTP %i without reading MCP or exposing the vendor body',async status=>{
    await pair();api.setReply({error:'SYNTHETIC-PRIVATE-ERROR-MARKER'},status);
    const input=request();await client.request('/api/v1/jobs','POST',input);await decide(input.runId);
    await expect.poll(async()=>(await job(input.runId)).status).toBe('failed');
    expect(api.requests).toHaveLength(1);expect(remote.executions).toBe(0);
    expect((await job(input.runId)).error?.message).not.toContain('SYNTHETIC-PRIVATE-ERROR-MARKER');
  });
  it('does not execute either transport on denial and does not fall back for a configured API with a missing credential',async()=>{
    await pair();const input=request();await client.request('/api/v1/jobs','POST',input);await decide(input.runId,false);
    await expect.poll(async()=>(await job(input.runId)).status).toBe('cancelled');expect(api.requests).toHaveLength(0);expect(remote.executions).toBe(0);
    const repository=await testRepository(server,client);await repository.saveSecret(apiId,'api-key',null);
    const missing=request();await client.request('/api/v1/jobs','POST',missing);await decide(missing.runId);
    await expect.poll(async()=>(await job(missing.runId)).status).toBe('failed');
    expect((await job(missing.runId)).error?.code).toBe('OFE_KEY_MISSING');expect(api.requests).toHaveLength(0);expect(remote.executions).toBe(0);
  });
  it('maps all arguments and observed response fields without guessing source data',async()=>{
    await pair({search:'query'},{tickets:'records'});
    const input=request(mcpId,'fixture_read',{search:'literal & safe'});
    await client.request('/api/v1/jobs','POST',input);await decide(input.runId);
    await expect.poll(async()=>(await job(input.runId)).status,{timeout:10_000}).toBe('completed');
    expect(api.requests[0]?.path).toBe('/lookup?q=literal+%26+safe');
    expect(JSON.parse(String((await job(input.runId)).result?.toolOutput))).toEqual({tickets:[{id:'synthetic-1',name:'Synthetic API record'}]});
    expect(remote.executions).toBe(0);
  },10_000);
  it('requires exact approval for writes, reports uncertain failures and never retries a write',async()=>{
    api.setReply({error:'Synthetic failed dispatch'},500);
    const input=request(apiId,'write_record',{value:'Synthetic approved value'});
    await client.request('/api/v1/jobs','POST',input);
    const approval=await pending(input.runId);
    expect(JSON.parse(approval.arguments)).toEqual({method:'POST',url:`${api.url}/records`,body:{record:{value:'Synthetic approved value'}}});
    expect(api.requests).toHaveLength(0);await decide(input.runId);
    await expect.poll(async()=>(await job(input.runId)).status).toBe('failed');
    expect((await job(input.runId)).error?.code).toBe('OFE_API_UNCERTAIN');expect(api.requests).toHaveLength(1);expect(remote.executions).toBe(0);
  });
  it('rejects pairing a declared-read-only MCP operation with a writing API and hides other users credentials',async()=>{
    const paired=await client.request(`/api/v1/connectors/${mcpId}`,'PUT',{config:{...mcpConfig(),apiAlternatives:{fixture_read:{connectorId:apiId,toolName:'write_record',argumentMap:{}}}}});
    expect(paired.status).toBe(403);
    const invite=await client.request('/api/v1/invitations','POST',{email:'api-reader@example.test',role:'admin'});
    const other=new TestClient(server.origin);await other.acceptInvitation(new URL((await invite.json()).value.url).searchParams.get('invite')!,'Synthetic API reader');
    expect((await other.request(`/api/v1/connectors/${apiId}/tools`)).status).toBe(404);
    expect((await other.request('/api/v1/jobs','POST',request(apiId,'lookup'))).status).toBe(409);
  });
  it('fetches customer Zendesk tickets directly through its native API with encrypted Basic credentials',async()=>{
    const config={...apiConfig(),api:{service:'zendesk',authentication:'basic',username:'agent@example.test/token'},enabled:false,allowedTools:[]};
    expect((await client.request(`/api/v1/connectors/${apiId}`,'PUT',{config,apiKey:'synthetic-api-token'})).status).toBe(200);
    await client.request(`/api/v1/connectors/${apiId}/discoveries`,'POST');
    await client.request(`/api/v1/connectors/${apiId}`,'PUT',{config:{...config,enabled:true,allowedTools:['list_organization_tickets']}});
    api.setReply({tickets:[{id:71,organization_id:4242,subject:'Synthetic API support ticket',status:'open',priority:'high',assignee_id:null,updated_at:'2026-11-03T08:00:00Z'}]});
    const saved=await client.request(`/api/v1/accounts/${accountId}/ticket-source`,'PUT',{expectedVersion:0,profile:{
      connectorId:apiId,toolName:'list_organization_tickets',organizationId:'4242',zendeskUrl:'https://support.example.test',lookupParameter:'organization_id',lookupMode:'number',extraArguments:{per_page:100},
      mapping:{recordsPath:'tickets',idPath:'id',organizationIdPath:'organization_id',subjectPath:'subject',statusPath:'status',priorityPath:'priority',updatedAtPath:'updated_at'},
    }});
    expect(saved.status).toBe(200);const source=ticketWorkspaceSchema.parse((await saved.json()).value).source!;
    const input={runId:randomUUID(),threadId:randomUUID(),workflow:'zendesk-tickets',accountId,prompt:'Fetch synthetic API tickets.',connectorIds:[],ticketSource:{sourceId:source.id,expectedVersion:source.version}};
    await client.request('/api/v1/jobs','POST',input);await decide(input.runId);
    await expect.poll(async()=>(await job(input.runId)).status).toBe('completed');
    expect(api.requests[0]).toMatchObject({path:'/api/v2/organizations/4242/tickets.json?per_page=100',authorization:`Basic ${Buffer.from('agent@example.test/token:synthetic-api-token').toString('base64')}`});
    const current=ticketWorkspaceSchema.parse((await(await client.request(`/api/v1/accounts/${accountId}/tickets`)).json()).value).source;
    expect(current?.snapshot?.execution?.transport).toBe('api');expect(current?.snapshot?.tickets[0]?.subject).toBe('Synthetic API support ticket');expect(remote.executions).toBe(0);
  });
  it('keeps CFP evidence observation when a read resolves from MCP to API',async()=>{
    await pair();const providerId=randomUUID();
    await client.request(`/api/v1/providers/${providerId}`,'PUT',{config:{id:providerId,label:'Synthetic routing model',kind:'compatible',baseUrl:`${remote.url}/v1`,model:'fixture-model',keyMode:'none'}});
    const quote='Synthetic API Conference accepts platform talks through 2027-01-31.';
    api.setReply({text:`${quote} https://events.example.test/api/cfp`});
    remote.setModelReply(JSON.stringify({findings:[{eventName:'Synthetic API Conference',cfpUrl:'https://events.example.test/api/cfp',deadlineText:'2027-01-31',relevance:'Matches explicit synthetic criteria.',pitchIdea:'A proposed synthetic talk.',sourceQuote:quote}],coverage:'One synthetic API source.'}));
    const input={runId:randomUUID(),threadId:randomUUID(),workflow:'cfp-research',providerId,connectorIds:[mcpId],prompt:'Find synthetic CFPs.',cfp:{topics:'Synthetic platform topics',background:'',region:'',formats:'Talks'}};
    await client.request('/api/v1/jobs','POST',input);await decide(input.runId);
    await expect.poll(async()=>(await job(input.runId)).status,{timeout:10_000}).toBe('completed');
    const state=(await(await client.request('/api/v1/state')).json()).value;
    expect(state.workspace.artifacts[0].content).toContain(quote);expect(api.requests).toHaveLength(1);expect(remote.executions).toBe(0);
  });
  it('can research from API with an unrelated enabled MCP offline, without opening MCP',async()=>{
    const providerId=randomUUID();
    await client.request(`/api/v1/providers/${providerId}`,'PUT',{config:{id:providerId,label:'Synthetic API-only model',kind:'compatible',baseUrl:`${remote.url}/v1`,model:'fixture-model',keyMode:'none'}});
    const quote='Synthetic API Forum welcomes platform talks through 2027-01-31.';
    api.setReply({text:`${quote} https://events.example.test/api-only/cfp`});
    remote.setModelReply(JSON.stringify({findings:[{eventName:'Synthetic API Forum',cfpUrl:'https://events.example.test/api-only/cfp',relevance:'Matches explicit criteria.',pitchIdea:'A proposed synthetic talk.',sourceQuote:quote}],coverage:'One synthetic API source.'}));
    const before=remote.transportRequests;remote.setUnavailable(true);
    const input={runId:randomUUID(),threadId:randomUUID(),workflow:'cfp-research',providerId,connectorIds:[apiId,mcpId],prompt:'Find synthetic CFPs.',cfp:{topics:'Synthetic platform topics',background:'',region:'',formats:'Talks'}};
    await client.request('/api/v1/jobs','POST',input);
    const approval=await decide(input.runId);expect(approval.tool).toBe('API generic: lookup');
    await expect.poll(async()=>(await job(input.runId)).status,{timeout:10_000}).toBe('completed');
    expect(api.requests).toHaveLength(1);expect(remote.transportRequests).toBe(before);
  });
  it('does not silently reuse stored credentials at a changed API destination',async()=>{
    const changed={...apiConfig(),url:`${api.url}/another-tenant`,enabled:false,allowedTools:[]};
    expect((await client.request(`/api/v1/connectors/${apiId}`,'PUT',{config:changed})).status).toBe(409);
    expect(api.requests).toHaveLength(0);
    expect((await client.request(`/api/v1/connectors/${apiId}`,'PUT',{config:changed,apiKey:'explicitly-reentered-synthetic-token'})).status).toBe(200);
  });
  it('handles Slack API application failures without a misleading HTTP-200 success',async()=>{
    const config={...apiConfig(),api:{service:'slack',authentication:'bearer'},enabled:false,allowedTools:[]};
    await client.request(`/api/v1/connectors/${apiId}`,'PUT',{config,apiKey:'synthetic-slack-token'});
    await client.request(`/api/v1/connectors/${apiId}/discoveries`,'POST');
    await client.request(`/api/v1/connectors/${apiId}`,'PUT',{config:{...config,enabled:true,allowedTools:['search_messages']}});
    api.setReply({ok:false,error:'invalid_auth',privateMarker:'SYNTHETIC-SLACK-BODY'});
    const input=request(apiId,'search_messages');await client.request('/api/v1/jobs','POST',input);await decide(input.runId);
    await expect.poll(async()=>(await job(input.runId)).status).toBe('failed');
    expect((await job(input.runId)).error?.code).toBe('OFE_API_SLACK');expect((await job(input.runId)).error?.message).not.toContain('SYNTHETIC-SLACK-BODY');
    expect(remote.executions).toBe(0);
  });
});
