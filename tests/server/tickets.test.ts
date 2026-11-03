import {afterEach,beforeEach,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {ticketWorkspaceSchema,type TicketSourceProfile} from '@ofe/contracts/domain';
import {jobSummarySchema} from '@ofe/contracts/runtime';
import {testServer,TestClient,testRepository} from '../support/server';
import {mcpFixture} from '../support/mcp';

describe('approved, private customer Zendesk ticket snapshots',()=>{
  let server:Awaited<ReturnType<typeof testServer>>;let remote:Awaited<ReturnType<typeof mcpFixture>>;let client:TestClient;
  const accountId=randomUUID();const otherAccountId=randomUUID();const connectorId=randomUUID();
  const account={type:'save-account',id:accountId,name:'Synthetic support customer',industry:'',website:'',notes:''};
  const ticket={id:71,organization_id:4242,subject:'Synthetic deployment ticket',status:'open',priority:'high',assignee_id:9,updated_at:'2026-11-01T10:00:00Z'};
  const config=()=>({id:connectorId,label:'Synthetic Zendesk',kind:'mcp',authMode:'none',url:`${remote.url}/mcp`,keyMode:'none',enabled:true,allowedTools:['fixture_read','fixture_write']});
  const profile=():TicketSourceProfile=>({
    connectorId,toolName:'fixture_read',organizationId:'4242',organizationName:'Synthetic Support',zendeskUrl:'https://support.example.test',
    lookupParameter:'query',lookupMode:'search',extraArguments:{page:1,query:'organization:*'},
    mapping:{recordsPath:'tickets',idPath:'id',organizationIdPath:'organization_id',subjectPath:'subject',statusPath:'status',priorityPath:'priority',assigneePath:'assignee_id',updatedAtPath:'updated_at'},
  });
  const path=()=>`/api/v1/accounts/${accountId}`;
  beforeEach(async()=>{
    server=await testServer();remote=await mcpFixture();client=new TestClient(server.origin);await client.login();
    expect((await client.request('/api/v1/workspace/mutations','POST',account)).status).toBe(200);
    await client.request('/api/v1/workspace/mutations','POST',{...account,id:otherAccountId,name:'Other synthetic customer'});
    await client.request(`/api/v1/connectors/${connectorId}`,'PUT',{config:{...config(),enabled:false,allowedTools:[]}});
    await client.request(`/api/v1/connectors/${connectorId}/discoveries`,'POST');
    await client.request(`/api/v1/connectors/${connectorId}`,'PUT',{config:config()});
    expect((await client.request(`${path()}/ticket-source`,'PUT',{expectedVersion:0,profile:profile()})).status).toBe(200);
    remote.setToolReply(JSON.stringify({tickets:[ticket]}));
  });
  afterEach(async()=>{await server.close();await remote.close();});
  async function current(actor=client){
    const response=await actor.request(`${path()}/tickets`);expect(response.status).toBe(200);
    return ticketWorkspaceSchema.parse((await response.json()).value);
  }
  async function request(){
    const {source}=await current();if(!source)throw new Error('Synthetic ticket source missing.');
    return{runId:randomUUID(),threadId:randomUUID(),accountId,connectorIds:[],workflow:'zendesk-tickets',prompt:'Read synthetic customer tickets.',ticketSource:{sourceId:source.id,expectedVersion:source.version}};
  }
  async function job(id:string){return jobSummarySchema.parse((await(await client.request(`/api/v1/jobs/${id}`)).json()).value);}
  async function pending(id:string){
    await expect.poll(async()=>(await job(id)).status,{timeout:10_000}).toBe('waiting_approval');
    const value=await job(id);if(!value.approval)throw new Error('Synthetic approval missing.');
    return value.approval;
  }
  async function approve(id:string,approved=true){
    const approval=await pending(id);
    expect(JSON.parse(approval.arguments)).toEqual({page:1,query:'type:ticket organization:"Synthetic Support"'});
    expect((await client.request(`/api/v1/jobs/${id}/decisions`,'POST',{callId:approval.callId,approved})).status).toBe(200);
  }
  async function fetchTickets(){
    const input=await request();expect((await client.request('/api/v1/jobs','POST',input)).status).toBe(202);
    await approve(input.runId);
    await expect.poll(async()=>(await job(input.runId)).status,{timeout:10_000}).toBe('completed');
    return input;
  }
  it('uses the saved customer scope, exact approval and no model, then persists an owner-private snapshot',async()=>{
    const input=await request();expect((await client.request('/api/v1/jobs','POST',input)).status).toBe(202);
    await pending(input.runId);expect(remote.executions).toBe(0);
    await approve(input.runId);
    await expect.poll(async()=>(await job(input.runId)).status,{timeout:10_000}).toBe('completed');
    expect(remote.modelRequests).toEqual([]);expect(remote.toolRequests).toEqual([{name:'fixture_read',arguments:{page:1,query:'type:ticket organization:"Synthetic Support"'}}]);
    const {source}=await current();expect(source?.version).toBe(2);expect(source?.snapshot?.tickets[0]).toMatchObject({id:'71',organizationId:'4242',subject:ticket.subject});
    expect((await job(input.runId)).result).toMatchObject({accountId,ticketCount:1});
    expect((await client.request('/api/v1/jobs','POST',input)).status).toBe(202);
    expect((await client.request('/api/v1/jobs','POST',{...input,prompt:'A conflicting retry.'})).status).toBe(409);
    expect(remote.executions).toBe(1);
    const state=(await(await client.request('/api/v1/state')).json()).value;
    expect(JSON.stringify(state.workspace)).not.toContain(ticket.subject);
    const invitation=await client.request('/api/v1/invitations','POST',{email:'ticket-reader@example.test',role:'admin'});
    const other=new TestClient(server.origin);await other.acceptInvitation(new URL((await invitation.json()).value.url).searchParams.get('invite')!,'Synthetic ticket reader');
    expect((await current(other)).source).toBeNull();
    const otherRepository=await testRepository(server,other,'ticket-reader@example.test');
    expect(await otherRepository.transaction(async db=>(await db.query('SELECT id FROM ticket_sources')).rowCount)).toBe(0);
    expect((await other.request(`/api/v1/connectors/${connectorId}/ticket-tools`)).status).toBe(404);
    expect((await client.request(`/api/v1/accounts/${otherAccountId}/tickets`)).status).toBe(200);
    expect((await(await client.request(`/api/v1/accounts/${otherAccountId}/tickets`)).json()).value.source).toBeNull();
  },15_000);
  it('keeps the previous snapshot when the user denies another source call',async()=>{
    const saved=await fetchTickets();const input=await request();
    await client.request('/api/v1/jobs','POST',input);await approve(input.runId,false);
    await expect.poll(async()=>(await job(input.runId)).status).toBe('cancelled');
    expect(remote.executions).toBe(1);expect((await current()).source?.snapshot?.runId).toBe(saved.runId);
  });
  it.each([
    JSON.stringify({tickets:[{...ticket,organization_id:9999}]}),
    JSON.stringify({tickets:[{...ticket,organization_id:null}]}),
    'A model-written ticket summary without source records.',
  ])('does not replace a good snapshot with unrelated or unstructured source evidence',async output=>{
    const saved=await fetchTickets();remote.setToolReply(output);
    const input=await request();await client.request('/api/v1/jobs','POST',input);await approve(input.runId);
    await expect.poll(async()=>(await job(input.runId)).status).toBe('failed');
    expect((await current()).source?.snapshot?.runId).toBe(saved.runId);
  });
  it('rejects duplicate active fetches and revalidates mapping changes before executing an approved call',async()=>{
    const input=await request();await client.request('/api/v1/jobs','POST',input);await pending(input.runId);
    expect((await client.request('/api/v1/jobs','POST',{...input,runId:randomUUID(),threadId:randomUUID()})).status).toBe(409);
    const {source}=await current();
    expect((await client.request(`${path()}/ticket-source`,'PUT',{sourceId:source!.id,expectedVersion:source!.version,profile:{...profile(),organizationId:'9999'}})).status).toBe(200);
    await approve(input.runId);
    await expect.poll(async()=>(await job(input.runId)).status).toBe('failed');
    expect((await job(input.runId)).error?.code).toBe('OFE_TICKET_STALE');expect(remote.executions).toBe(0);
  });
  it('blocks customer edits made while an exact source approval is pending',async()=>{
    const input=await request();await client.request('/api/v1/jobs','POST',input);await pending(input.runId);
    expect((await client.request('/api/v1/workspace/mutations','POST',{...account,notes:'New synthetic customer context.'})).status).toBe(200);
    await approve(input.runId);
    await expect.poll(async()=>(await job(input.runId)).status).toBe('failed');
    expect((await job(input.runId)).error?.code).toBe('OFE_TICKET_STALE');
    expect((await current()).source?.snapshot).toBeNull();expect(remote.executions).toBe(0);
  });
  it('persists a truly empty source page without treating malformed data as zero tickets',async()=>{
    await fetchTickets();remote.setToolReply('{"tickets":[]}');await fetchTickets();
    expect((await current()).source?.snapshot?.tickets).toEqual([]);
  });
  it('does not let a deleted and recreated mapping revive an old approval or stale update',async()=>{
    const input=await request();await client.request('/api/v1/jobs','POST',input);await pending(input.runId);
    const {source}=await current();const identity={sourceId:source!.id,expectedVersion:source!.version};
    expect((await client.request(`${path()}/ticket-source`,'DELETE',identity)).status).toBe(200);
    expect((await client.request(`${path()}/ticket-source`,'PUT',{expectedVersion:0,profile:profile()})).status).toBe(200);
    expect((await current()).source?.id).not.toBe(source!.id);
    expect((await client.request(`${path()}/ticket-source`,'PUT',{...identity,profile:profile()})).status).toBe(409);
    await approve(input.runId);
    await expect.poll(async()=>(await job(input.runId)).status).toBe('failed');expect(remote.executions).toBe(0);
  });
  it('rejects write tools, missing customers, mismatched source identities and unreviewed live tool changes',async()=>{
    const {source}=await current();
    expect((await client.request(`${path()}/ticket-source`,'PUT',{sourceId:source!.id,expectedVersion:source!.version,profile:{...profile(),zendeskUrl:'not-a-url'}})).status).toBe(400);
    expect((await client.request(`${path()}/ticket-source`,'PUT',{sourceId:source!.id,expectedVersion:source!.version,profile:{...profile(),toolName:'fixture_write'}})).status).toBe(403);
    expect((await client.request(`/api/v1/accounts/${randomUUID()}/tickets`)).status).toBe(404);
    const input=await request();
    expect((await client.request('/api/v1/jobs','POST',{...input,ticketSource:{...input.ticketSource,sourceId:randomUUID()}})).status).toBe(409);
    const scheduled=await client.request('/api/v1/schedules','POST',{name:'Disallowed unattended ticket fetch',intervalMinutes:60,enabled:true,request:input});
    expect(scheduled.status).toBe(400);expect((await scheduled.json()).error.code).toBe('OFE_SCHEDULE_INTERACTIVE');
    remote.setReadDescription('Changed, unreviewed synthetic read tool.');
    await client.request('/api/v1/jobs','POST',input);
    await expect.poll(async()=>(await job(input.runId)).status).toBe('failed');
    expect((await job(input.runId)).error?.code).toBe('OFE_MCP_CHANGED');expect(remote.executions).toBe(0);
  });
  it('cancels the source job and cascades cached mappings when its MCP connection is deleted',async()=>{
    const input=await request();await client.request('/api/v1/jobs','POST',input);await pending(input.runId);
    expect((await client.request(`/api/v1/connectors/${connectorId}`,'DELETE')).status).toBe(200);
    await expect.poll(async()=>(await job(input.runId)).status).toBe('cancelled');
    expect((await current()).source).toBeNull();expect(remote.executions).toBe(0);
  });
  it('rechecks a downgraded role before fetching or editing while allowing its own cached read',async()=>{
    const input=await request();const {source}=await current();
    await server.application.database.pool.query("UPDATE memberships SET role='viewer' WHERE workspace_id=$1",[client.workspaceId]);
    expect((await current()).source?.id).toBe(source?.id);
    expect((await client.request('/api/v1/jobs','POST',input)).status).toBe(403);
    expect((await client.request(`${path()}/ticket-source`,'PUT',{sourceId:source!.id,expectedVersion:source!.version,profile:profile()})).status).toBe(403);
    expect((await client.request(`${path()}/ticket-source`,'DELETE',{sourceId:source!.id,expectedVersion:source!.version})).status).toBe(403);
  });
  it('removes private cached ticket data when the shared customer is deleted',async()=>{
    await fetchTickets();
    expect((await client.request('/api/v1/workspace/mutations','POST',{type:'delete',entity:'account',id:accountId})).status).toBe(200);
    const repository=await testRepository(server,client);
    expect(await repository.transaction(async db=>(await db.query('SELECT id FROM ticket_sources')).rowCount)).toBe(0);
    expect((await client.request(`${path()}/tickets`)).status).toBe(404);
  });
});
