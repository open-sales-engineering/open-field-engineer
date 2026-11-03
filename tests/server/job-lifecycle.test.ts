import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {testServer,TestClient,testRepository} from '../support/server';
import {mcpFixture} from '../support/mcp';

describe('durable task lifecycle boundaries',()=>{
  let server:Awaited<ReturnType<typeof testServer>>;let remote:Awaited<ReturnType<typeof mcpFixture>>;let client:TestClient;
  const providerId=randomUUID();const accountId=randomUUID();
  beforeAll(async()=>{
    server=await testServer();remote=await mcpFixture();client=new TestClient(server.origin);await client.login();
    await client.request('/api/v1/workspace/mutations','POST',{type:'save-account',id:accountId,name:'Synthetic lifecycle account',industry:'',website:'',notes:''});
    await client.request(`/api/v1/providers/${providerId}`,'PUT',{config:{id:providerId,label:'Synthetic lifecycle model',kind:'compatible',baseUrl:`${remote.url}/v1`,model:'fixture-model',keyMode:'none'}});
  });
  afterAll(async()=>{await server.close();await remote.close();});
  const request=()=>({runId:randomUUID(),threadId:randomUUID(),providerId,accountId,prompt:'Synthetic lifecycle request.',connectorIds:[]});
  async function job(id:string){return(await(await client.request(`/api/v1/jobs/${id}`)).json()).value;}
  it('does not interleave active model runs into the same saved conversation',async()=>{
    remote.setDelay(800);const first=request();
    expect((await client.request('/api/v1/jobs','POST',first)).status).toBe(202);
    const second=await client.request('/api/v1/jobs','POST',{...first,runId:randomUUID()});
    expect(second.status).toBe(409);expect((await second.json()).error.code).toBe('OFE_THREAD_BUSY');
    await expect.poll(async()=>(await job(first.runId)).status,{timeout:10_000}).toBe('completed');
    remote.setDelay(0);
    expect((await(await client.request('/api/v1/state')).json()).value.workspace.threads.find((row:{id:string})=>row.id===first.threadId).messages).toHaveLength(2);
  });
  it('preserves an atomically completed outcome when a subsequent response read fails',async()=>{
    const repository=await testRepository(server,client);const complete=repository.completeRun.bind(repository);
    vi.spyOn(repository,'completeRun').mockImplementation(async(...args)=>{
      await complete(...args);
      throw new Error('Synthetic read failure after committed completion.');
    });
    const submitted=request();await server.application.jobs.submit(repository,submitted);
    await expect.poll(async()=>(await job(submitted.runId)).status,{timeout:10_000}).toBe('completed');
    await server.application.jobs.shutdown();
    const saved=await job(submitted.runId);
    expect(saved).toMatchObject({status:'completed',result:{threadId:submitted.threadId}});
    expect(saved.error).toBeUndefined();
  });
});
