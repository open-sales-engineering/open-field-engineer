import {beforeEach,afterEach,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {testServer,TestClient,testRepository} from '../support/server';
import {mcpFixture} from '../support/mcp';
import {MemoryService} from '../../apps/server/src/memory';

describe('reviewed follow-up refinement and learned style',()=>{
  let server:Awaited<ReturnType<typeof testServer>>,remote:Awaited<ReturnType<typeof mcpFixture>>,client:TestClient;
  const accountId=randomUUID(),providerId=randomUUID();let ids:string[];
  beforeEach(async()=>{
    server=await testServer();remote=await mcpFixture();client=new TestClient(server.origin);await client.login();
    await client.request('/api/v1/workspace/mutations','POST',{type:'save-account',id:accountId,name:'Synthetic writing customer',industry:'',website:'',notes:''});
    await client.request(`/api/v1/providers/${providerId}`,'PUT',{config:{id:providerId,label:'Synthetic writing provider',kind:'compatible',baseUrl:`${remote.url}/v1`,model:'fixture-model',keyMode:'none'}});
    ids=Array.from({length:3},()=>randomUUID());const repo=await testRepository(server,client);
    await repo.transaction(async connection=>{for(const[index,id]of ids.entries())await connection.query('INSERT INTO customer_followups(workspace_id,id,account_id,body,source_quote,source_fingerprint,created_by,reviewed_by) VALUES($1,$2,$3,$4,$5,$6,$7,$7)',[client.workspaceId,id,accountId,{title:`Synthetic sent example ${index+1}`,body:'Thank you for the discussion. We will share the synthetic checklist.',status:'sent',channel:'email',tasks:[]},'Please share the synthetic evaluation checklist.',randomUUID(),repo.principal.user.id]);});
  });
  afterEach(async()=>{await remote.close();await server.close();});
  async function run(workflow:'followup-refine'|'style-analyze'){
    const runId=randomUUID();
    const writing=workflow==='style-analyze'?{exampleIds:ids}:{followupId:ids[0],expectedVersion:1,currentBody:'Edited synthetic draft before refinement.',exampleIds:[]};
    expect((await client.request('/api/v1/jobs','POST',{runId,threadId:randomUUID(),providerId,prompt:'Use a more concise synthetic writing style.',connectorIds:[],workflow,writing})).status).toBe(202);
    await expect.poll(async()=>(await(await client.request(`/api/v1/jobs/${runId}`)).json()).value.status,{timeout:10_000}).toBe('completed');
    return(await(await client.request('/api/v1/writing/proposals')).json()).value[0];
  }
  it('retains original request/current draft and rejects stale application',async()=>{
    remote.setModelReply('A concise synthetic answer, with no invented commitment.');const proposal=await run('followup-refine');
    expect(JSON.stringify(remote.modelRequests)).toContain('Edited synthetic draft before refinement.');
    expect(JSON.stringify(remote.modelRequests)).toContain('Please share the synthetic evaluation checklist.');
    const followup=(await(await client.request('/api/v1/follow-ups')).json()).value.find((row:{id:string})=>row.id===ids[0]);
    await client.request(`/api/v1/follow-ups/${followup.id}`,'PATCH',{expectedVersion:followup.version,title:followup.title,body:'Newer human answer.',status:followup.status,channel:followup.channel,tasks:[]});
    expect((await client.request(`/api/v1/writing/proposals/${proposal.id}/reviews`,'POST',{expectedVersion:1,action:'apply'})).status).toBe(409);
    expect((await client.request(`/api/v1/writing/proposals/${proposal.id}/reviews`,'POST',{expectedVersion:1,action:'discard'})).status).toBe(200);
  });
  it('applies learned preferences only after review, supports customer exclusion and does not recapture forgetting',async()=>{
    remote.setModelReply(JSON.stringify({preferences:['Use compact paragraphs and a collective voice.'],avoid:['Avoid unsupported commitments.']}));
    const proposal=await run('style-analyze');const repo=await testRepository(server,client);const memory=new MemoryService(repo);
    expect((await memory.list('work','',undefined,true)).some(row=>row.sourceId===proposal.id)).toBe(false);
    expect((await client.request(`/api/v1/writing/proposals/${proposal.id}/reviews`,'POST',{expectedVersion:1,action:'apply'})).status).toBe(200);
    const preference=(await memory.list('work','',undefined,true)).find(row=>row.sourceId===proposal.id)!;expect(preference.kind).toBe('preference');
    await client.request('/api/v1/memory/exclusions','POST',{memoryId:preference.id,accountId,excluded:true});
    expect((await memory.recall('work','synthetic',accountId)).some(row=>row.id===preference.id)).toBe(false);
    expect((await memory.list('work','',accountId,false,true)).find(row=>row.id===preference.id)?.excludedForCustomer).toBe(true);
    await client.request(`/api/v1/memory/${preference.id}`,'DELETE',{expectedVersion:preference.version});
    expect((await client.request(`/api/v1/writing/proposals/${proposal.id}/reviews`,'POST',{expectedVersion:1,action:'apply'})).status).toBe(409);
    expect((await memory.list('work','',undefined,true)).some(row=>row.sourceId===proposal.id)).toBe(false);
  });
});
