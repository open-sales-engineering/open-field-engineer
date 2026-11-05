import {afterEach,beforeEach,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {testServer,TestClient,testRepository} from '../support/server';
import {mcpFixture} from '../support/mcp';

describe('purpose-separated committed memory and AI customization',()=>{
  let server:Awaited<ReturnType<typeof testServer>>;let remote:Awaited<ReturnType<typeof mcpFixture>>;let client:TestClient;
  const accountId=randomUUID();const otherId=randomUUID();const providerId=randomUUID();
  beforeEach(async()=>{
    server=await testServer();remote=await mcpFixture();client=new TestClient(server.origin);await client.login();
    for(const [id,name]of[[accountId,'Synthetic memory customer'],[otherId,'Different synthetic customer']])await client.request('/api/v1/workspace/mutations','POST',{type:'save-account',id,name,industry:'',website:'',notes:`Committed source for ${name}.`});
    await client.request(`/api/v1/providers/${providerId}`,'PUT',{config:{id:providerId,label:'Synthetic memory model',kind:'compatible',baseUrl:`${remote.url}/v1`,model:'fixture-model',keyMode:'none'}});
  });
  afterEach(async()=>{await remote.close();await server.close();});
  async function memories(purpose='work',account=accountId){return(await(await client.request(`/api/v1/memory?purpose=${purpose}&accountId=${account}`)).json()).value;}
  it('does not mix customers or private career preferences into work research',async()=>{
    expect((await memories()).map((row:{accountId:string})=>row.accountId)).toEqual([accountId]);
    await client.request('/api/v1/memory','POST',{purpose:'career',kind:'preference',content:'Private synthetic career marker. Never use in customer work.'});
    const runId=randomUUID();const request={runId,threadId:randomUUID(),providerId,accountId,prompt:'Summarize committed memory evidence.',connectorIds:[],workflow:'research'};
    expect((await client.request('/api/v1/jobs','POST',request)).status).toBe(202);
    await expect.poll(async()=>(await(await client.request(`/api/v1/jobs/${runId}`)).json()).value.status,{timeout:10_000}).toBe('completed');
    expect(JSON.stringify(remote.modelRequests)).not.toContain('Private synthetic career marker');
    expect(JSON.stringify(remote.modelRequests)).not.toContain('Different synthetic customer');
    const invited=await client.request('/api/v1/invitations','POST',{email:'memory-reader@example.test',role:'admin'});
    const other=new TestClient(server.origin);await other.acceptInvitation(new URL((await invited.json()).value.url).searchParams.get('invite')!,'Synthetic memory reader');
    expect((await(await other.request('/api/v1/memory?purpose=career&all=true')).json()).value).toEqual([]);
  });
  it('forgets a source permanently and does not resurrect unchanged expired facts',async()=>{
    const fact=(await memories())[0];
    expect((await client.request(`/api/v1/memory/${fact.id}`,'DELETE',{expectedVersion:fact.version})).status).toBe(200);
    expect(await memories()).toEqual([]);
    await client.request('/api/v1/workspace/mutations','POST',{type:'save-account',id:accountId,name:'Synthetic memory customer',industry:'',website:'',notes:'Changed after deliberate forgetting.'});
    expect(await memories()).toEqual([]);
    const otherFact=(await memories('work',otherId))[0];const repo=await testRepository(server,client);
    await repo.transaction((connection)=>connection.query("UPDATE memory_entries SET expires_at=now()-interval '1 second' WHERE id=$1",[otherFact.id]));
    await server.application.scheduler.tick();
    expect(await memories('work',otherId)).toEqual([]);expect(await memories('work',otherId)).toEqual([]);
    const content=await repo.transaction((connection)=>connection.query('SELECT content FROM memory_entries WHERE id=$1',[otherFact.id]));expect(content.rowCount).toBe(0);
    await client.request('/api/v1/workspace/mutations','POST',{type:'save-account',id:otherId,name:'Different synthetic customer',industry:'',website:'',notes:'A newly committed fact after retention expiry.'});
    expect((await memories('work',otherId))[0].content).toContain('newly committed');
  });
  it('cascades source deletion even for pinned private source facts',async()=>{
    const taskId=randomUUID();
    await client.request('/api/v1/workspace/mutations','POST',{type:'save-task',id:taskId,accountId,title:'Synthetic completed source task',status:'done'});
    const fact=(await memories()).find((row:{sourceId:string})=>row.sourceId===taskId);
    expect((await client.request(`/api/v1/memory/${fact.id}`,'PATCH',{expectedVersion:fact.version,pinned:true})).status).toBe(200);
    expect((await client.request('/api/v1/workspace/mutations','POST',{type:'delete',entity:'task',id:taskId})).status).toBe(200);
    const repo=await testRepository(server,client);const rows=await repo.transaction((connection)=>connection.query('SELECT id FROM memory_entries WHERE id=$1',[fact.id]));
    expect(rows.rowCount).toBe(0);
  });
  it('applies model tiers and custom prompts without changing server-owned permissions',async()=>{
    const current=(await(await client.request('/api/v1/customization')).json()).value;
    const settings={...current.settings,modelTiers:{balanced:providerId},prompts:{research:'Use a compact synthetic summary.'},maxSteps:3,maxToolCalls:4};
    expect((await client.request('/api/v1/customization','PUT',{settings,expectedVersion:current.version})).status).toBe(200);
    expect((await client.request('/api/v1/customization','PUT',{settings,expectedVersion:current.version})).status).toBe(409);
    const runId=randomUUID();expect((await client.request('/api/v1/jobs','POST',{runId,threadId:randomUUID(),accountId,prompt:'Synthetic tier selection.',workflow:'research',connectorIds:[]})).status).toBe(202);
    await expect.poll(async()=>(await(await client.request(`/api/v1/jobs/${runId}`)).json()).value.status,{timeout:10_000}).toBe('completed');
    const text=JSON.stringify(remote.modelRequests);expect(text).toContain('compact synthetic summary');expect(text).toContain('External tools need explicit approval');
    expect((await client.request('/api/v1/customization','PUT',{settings:{...settings,maxToolCalls:500},expectedVersion:1})).status).toBe(400);
  });
  it('injects only work/customer memory into dedicated call preparation',async()=>{
    await client.request('/api/v1/memory','POST',{purpose:'work',accountId,kind:'preference',content:'SYNTHETIC_WORK_STYLE: Use compact technical questions.'});
    await client.request('/api/v1/memory','POST',{purpose:'career',kind:'preference',content:'SYNTHETIC_PRIVATE_CAREER_STYLE: Keep private.'});
    const callId=randomUUID();
    await client.request('/api/v1/workspace/mutations','POST',{type:'save-engagement',id:callId,accountId,title:'Synthetic memory preparation',kind:'discovery',date:'2026-03-16',notes:'Synthetic saved context.'});
    const runId=randomUUID();
    expect((await client.request('/api/v1/jobs','POST',{runId,threadId:randomUUID(),providerId,accountId,prompt:'Prepare the synthetic call.',connectorIds:[],workflow:'call-prep',call:{callId}})).status).toBe(202);
    await expect.poll(async()=>(await(await client.request(`/api/v1/jobs/${runId}`)).json()).value.status,{timeout:10_000}).toBe('completed');
    const requests=JSON.stringify(remote.modelRequests);
    expect(requests).toContain('SYNTHETIC_WORK_STYLE');expect(requests).not.toContain('SYNTHETIC_PRIVATE_CAREER_STYLE');expect(requests).not.toContain('Different synthetic customer');
  });
  it('enforces the exact per-type cap without resurrecting unchanged evicted sources',async()=>{
    const current=(await(await client.request('/api/v1/customization')).json()).value;
    await client.request('/api/v1/customization','PUT',{expectedVersion:current.version,settings:{...current.settings,memory:{...current.settings.memory,typePolicies:{account:{retentionDays:90,cap:1}}}}});
    const all=async()=>(await(await client.request('/api/v1/memory?purpose=work&all=true')).json()).value;
    expect((await all()).filter((row:{sourceType:string})=>row.sourceType==='account')).toHaveLength(1);
    expect((await all()).filter((row:{sourceType:string})=>row.sourceType==='account')).toHaveLength(1);
  });
});
