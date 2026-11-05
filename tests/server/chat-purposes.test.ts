import {beforeAll,afterAll,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {testServer,TestClient,testRepository} from '../support/server';
import {mcpFixture} from '../support/mcp';
import {MemoryService} from '../../apps/server/src/memory';

describe('private Career intent and per-turn research controls',()=>{
  let server:Awaited<ReturnType<typeof testServer>>,remote:Awaited<ReturnType<typeof mcpFixture>>,client:TestClient;
  const providerId=randomUUID();
  beforeAll(async()=>{
    server=await testServer();remote=await mcpFixture();client=new TestClient(server.origin);await client.login();
    await client.request(`/api/v1/providers/${providerId}`,'PUT',{config:{id:providerId,label:'Synthetic composer provider',kind:'compatible',baseUrl:`${remote.url}/v1`,model:'fixture-model',keyMode:'none',maxOutputTokens:4096}});
    await client.request('/api/v1/career/records','POST',{kind:'goal',data:{title:'Synthetic private goal',description:'PRIVATE_CAREER_SOURCE_MARKER',status:'active'}});
  });
  afterAll(async()=>{await remote.close();await server.close();});
  it('automatically isolates clear Career intent and never recaptures it into work memory',async()=>{
    const runId=randomUUID();
    expect((await client.request('/api/v1/jobs','POST',{runId,threadId:randomUUID(),providerId,workflow:'research',prompt:'Help with my career reflection.',connectorIds:[randomUUID()],readOnly:true,modelOptions:{maxOutputTokens:1024}})).status).toBe(202);
    await expect.poll(async()=>(await(await client.request(`/api/v1/jobs/${runId}`)).json()).value.status,{timeout:10_000}).toBe('completed');
    const job=(await(await client.request(`/api/v1/jobs/${runId}`)).json()).value;expect(job.request.workflow).toBe('career-chat');expect(job.request.connectorIds).toEqual([]);
    expect(JSON.stringify(remote.modelRequests)).toContain('PRIVATE_CAREER_SOURCE_MARKER');expect(remote.executions).toBe(0);
    const state=(await(await client.request('/api/v1/state')).json()).value;expect(state.workspace.threads[0].purpose).toBe('career');expect(state.providers[0].maxOutputTokens).toBe(4096);
    const memory=new MemoryService(await testRepository(server,client));expect(JSON.stringify(await memory.list('work','',undefined,true))).not.toContain('career reflection');
    expect((await client.request('/api/v1/jobs','POST',{runId:randomUUID(),threadId:randomUUID(),providerId,workflow:'career-chat',prompt:'Private scope.',accountId:randomUUID(),connectorIds:[]})).status).toBe(403);
  });
  it('retrieves actual committed app-help docs and bounded schema metadata without source data',async()=>{
    const help=await client.request('/api/v1/app-help?q=model');expect(help.status).toBe(200);const value=(await help.json()).value;
    expect(value.documents.length).toBeGreaterThan(0);expect(JSON.stringify(value)).not.toContain('PRIVATE_CAREER_SOURCE_MARKER');expect(value.bugReport.body).toContain('Server Node:');
    const schema=(await(await client.request('/api/v1/business-schema?table=accounts&limit=2')).json()).value;
    expect(schema.columns).toHaveLength(2);expect(schema.columns.every((column:{table_name:string})=>column.table_name==='accounts')).toBe(true);
    expect((await client.request('/api/v1/business-schema?table=credentials')).status).toBe(400);
  });
});
