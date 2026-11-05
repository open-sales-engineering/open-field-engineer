import {afterEach,beforeEach,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {testServer,TestClient,testRepository} from '../support/server';
import {mcpFixture} from '../support/mcp';
import {CustomizationService} from '../../apps/server/src/customization';
import {apiFixture} from '../support/api';

describe('default semantic source planning over reviewed metadata without new authority',()=>{
  let server:Awaited<ReturnType<typeof testServer>>,client:TestClient,model:Awaited<ReturnType<typeof mcpFixture>>,commercial:Awaited<ReturnType<typeof mcpFixture>>,operational:Awaited<ReturnType<typeof mcpFixture>>;
  const providerId=randomUUID();let first:string,second:string;
  beforeEach(async()=>{
    server=await testServer();client=new TestClient(server.origin);await client.login();model=await mcpFixture();commercial=await mcpFixture();operational=await mcpFixture();
    commercial.setReadDescription('Retrieve observed customer contractual renewal dates, signed commercial terms and opportunity commitments.');operational.setReadDescription('Read service deployment latency and operational error metrics.');
    await client.request(`/api/v1/providers/${providerId}`,'PUT',{config:{id:providerId,label:'Synthetic planning model',kind:'compatible',baseUrl:`${model.url}/v1`,model:'fixture-model',keyMode:'none',toolsEnabled:true}});
    first=randomUUID();second=randomUUID();
    for(const[id,label,remote]of[[first,'Synthetic Orion',commercial],[second,'Synthetic Vela',operational]]as const){
      const config={id,label,kind:'mcp',authMode:'none',keyMode:'none',url:`${remote.url}/mcp`,enabled:false,allowedTools:[] as string[]};
      expect((await client.request(`/api/v1/connectors/${id}`,'PUT',{config})).status).toBe(200);await client.request(`/api/v1/connectors/${id}/discoveries`,'POST');await client.request(`/api/v1/connectors/${id}`,'PUT',{config:{...config,enabled:true,allowedTools:['fixture_read']}});
    }
  });
  afterEach(async()=>{await server.close();await Promise.all([model.close(),commercial.close(),operational.close()]);});
  async function submit(extra:Record<string,unknown>={}){
    const id=randomUUID(),created=await client.request('/api/v1/jobs','POST',{runId:id,threadId:id,providerId,prompt:'Which of our pending customer agreements renew next quarter?',connectorIds:[],workflow:'chat',sourceSelection:'semantic',readOnly:true,...extra});expect(created.status,JSON.stringify(await created.clone().json())).toBe(202);return id;
  }
  async function job(id:string){return(await(await client.request(`/api/v1/jobs/${id}`)).json()).value;}
  async function finish(id:string){await expect.poll(async()=>(await job(id)).status,{timeout:12_000}).toMatch(/completed|failed|cancelled/);return job(id);}
  async function approve(id:string){
    await expect.poll(async()=>(await job(id)).status,{timeout:10_000}).toBe('waiting_approval');const current=await job(id);expect(current.approval.tool).toBe('fixture_read');
    expect(commercial.executions+operational.executions).toBe(0);
    expect((await client.request(`/api/v1/jobs/${id}/decisions`,'POST',{callId:current.approval.callId,approved:true})).status).toBe(200);
  }
  it('uses meaning and actual tool capabilities, does not contact candidates while planning, and still waits for exact approval',async()=>{
    model.setSourcePlanReply(JSON.stringify({selected:[{id:first,reason:'Observed agreement/renewal capability answers this request despite an unrelated source label.'}],coverage:'One necessary reviewed commercial source; no external facts acquired yet.'}));model.setDelay(500);
    const beforeA=commercial.transportRequests,beforeB=operational.transportRequests,id=await submit();
    await expect.poll(()=>model.modelRequests.length).toBe(1);expect(commercial.transportRequests).toBe(beforeA);expect(operational.transportRequests).toBe(beforeB);
    await approve(id);model.setDelay(0);
    const finished=await finish(id);expect(finished.status).toBe('completed');expect(finished.result.sourcePlan.status).toBe('planned');expect(commercial.executions).toBe(1);expect(operational.transportRequests).toBe(beforeB);
    const plan=(await(await client.request(`/api/v1/jobs/${id}/source-plan`)).json()).value;
    expect(plan.selected.map((source:{id:string})=>source.id)).toEqual([first]);expect(plan.excluded.map((source:{id:string})=>source.id)).toEqual([second]);expect(plan.modelSteps).toBe(1);
    const request=JSON.stringify(model.modelRequests[0]);expect(request).toContain('contractual renewal dates');expect(request).not.toContain(commercial.url);expect(request).not.toContain('synthetic-secret');
    expect(model.modelRequests).toHaveLength(3);
  },15_000);
  it('keeps explicit selection authoritative and does not run the semantic planner for it',async()=>{
    model.setSourcePlanReply('Must not be used for an explicit source set.');const id=await submit({sourceSelection:'explicit',connectorIds:[second]});
    await approve(id);expect((await finish(id)).status).toBe('completed');expect(operational.executions).toBe(1);expect(commercial.executions).toBe(0);
    const plan=(await(await client.request(`/api/v1/jobs/${id}/source-plan`)).json()).value;expect(plan.mode).toBe('explicit');expect(plan.modelSteps).toBe(0);expect(model.modelRequests).toHaveLength(2);
  });
  it('permits local/app-help plans without connecting integrations and labels metadata as routing, not evidence',async()=>{
    model.setSourcePlanReply(JSON.stringify({selected:[],coverage:'This asks how to use the app; committed local help is available.'}));const before=[commercial.transportRequests,operational.transportRequests],id=await submit({prompt:'How do I configure this app and review original call-note evidence?'});
    expect((await finish(id)).status).toBe('completed');expect([commercial.transportRequests,operational.transportRequests]).toEqual(before);expect(model.modelRequests).toHaveLength(2);expect(JSON.stringify(model.modelRequests[1])).toContain('metadata, not source evidence or a new grant');
  });
  it.each(['invalid-json','unknown-id','duplicate'])('rejects %s without lexical/all-source fallback or external contact',async kind=>{
    model.setSourcePlanReply(kind==='invalid-json'?'Not structured planning JSON.':JSON.stringify({selected:kind==='unknown-id'?[{id:randomUUID(),reason:'Not an owned candidate.'}]:[{id:first,reason:'First.'},{id:first,reason:'Duplicate.'}],coverage:'No broader permission.'}));
    const before=[commercial.transportRequests,operational.transportRequests],id=await submit(),result=await finish(id);expect(result.status).toBe('failed');expect([commercial.transportRequests,operational.transportRequests]).toEqual(before);expect(commercial.executions+operational.executions).toBe(0);
  });
  it('fences endpoint/catalog/credential/lifecycle changes while the semantic model request is pending',async()=>{
    model.setSourcePlanReply(JSON.stringify({selected:[{id:first,reason:'Commercial contract capability.'}],coverage:'No source fetched.'}));model.setDelay(600);
    const before=[commercial.transportRequests,operational.transportRequests],id=await submit();await expect.poll(()=>model.modelRequests.length).toBe(1);
    const repository=await testRepository(server,client);await repository.transaction(db=>db.query("UPDATE configurations SET body=body||'{\"label\":\"Changed candidate policy\"}'::jsonb WHERE workspace_id=$1 AND user_id=$2 AND id=$3",[client.workspaceId,repository.principal.user.id,second]));
    const result=await finish(id);expect(result.status).toBe('failed');expect(result.error.code).toBe('OFE_SOURCE_PLAN_STALE');expect([commercial.transportRequests,operational.transportRequests]).toEqual(before);
  });
  it('never sends private Career content to an external-source planner or opens candidate integrations',async()=>{
    const before=[commercial.transportRequests,operational.transportRequests],id=await submit({prompt:'Help with my private career reflection and promotion goals.'});const result=await finish(id);
    expect(result.status).toBe('completed');expect(result.request.workflow).toBe('career-chat');expect(result.request.sourceSelection).toBe('none');expect(model.modelRequests).toHaveLength(1);expect([commercial.transportRequests,operational.transportRequests]).toEqual(before);
    expect((await(await client.request(`/api/v1/jobs/${id}/source-plan`)).json()).value).toBeNull();
  });
  it('counts source planning inside the same explicit model-step budget and keeps plans owner-private',async()=>{
    const repository=await testRepository(server,client),customization=new CustomizationService(repository),current=await customization.get();
    await customization.save({settings:{...current.settings,maxSteps:2},expectedVersion:current.version});
    model.setSourcePlanReply(JSON.stringify({selected:[{id:first,reason:'Observed commercial source.'}],coverage:'One planned source.'}));const id=await submit();await approve(id);
    const result=await finish(id);expect(result.status).toBe('failed');expect(result.error.code).toBe('OFE_STEP_LIMIT');expect(model.modelRequests).toHaveLength(2);
    const invitation=(await(await client.request('/api/v1/invitations','POST',{email:'synthetic-source-plan-peer@example.test',role:'member'})).json()).value,peer=new TestClient(server.origin);await peer.acceptInvitation(new URL(invitation.url).searchParams.get('invite')!,'Synthetic source-plan peer');
    expect((await peer.request(`/api/v1/jobs/${id}/source-plan`)).status).toBe(404);
  });
  it.each([200,503])('preserves actual API-first routing and never retries HTTP %s through the selected MCP copy',async status=>{
    const api=await apiFixture();
    try{
      const id=randomUUID(),config={id,label:'Synthetic planned native alternative',kind:'api',url:api.url,enabled:false,allowedTools:[] as string[],keyMode:'none',authMode:'none',api:{service:'generic',authentication:'none',operations:[{name:'read_reference',description:'Read the exact synthetic contractual evidence.',method:'GET',path:'/reference',readOnly:true,inputSchema:{type:'object',properties:{query:{type:'string'}},required:['query'],additionalProperties:false},bindings:[{argument:'query',location:'query',key:'q'}]}]}};
      await client.request(`/api/v1/connectors/${id}`,'PUT',{config});await client.request(`/api/v1/connectors/${id}/discoveries`,'POST');await client.request(`/api/v1/connectors/${id}`,'PUT',{config:{...config,enabled:true,allowedTools:['read_reference']}});
      const repository=await testRepository(server,client),parent=await repository.getConnector(first);
      expect((await client.request(`/api/v1/connectors/${first}`,'PUT',{config:{...parent,apiAlternatives:{fixture_read:[{connectorId:id,toolName:'read_reference',argumentMap:{}}]}}})).status).toBe(200);
      api.setReply({evidence:'Observed synthetic native contractual evidence.'},status);model.setSourcePlanReply(JSON.stringify({selected:[{id:first,reason:'Relevant observed contract capability; preserve its explicitly paired native equivalent.'}],coverage:'Only one logical source operation, not duplicate transports.'}));
      const before=commercial.transportRequests,run=await submit();await expect.poll(async()=>(await job(run)).status).toBe('waiting_approval');
      const approval=(await job(run)).approval;expect(approval.tool).toBe('API generic: read_reference');expect(api.requests).toEqual([]);await client.request(`/api/v1/jobs/${run}/decisions`,'POST',{callId:approval.callId,approved:true});
      expect((await finish(run)).status).toBe(status===200?'completed':'failed');expect(api.requests).toHaveLength(1);expect(commercial.transportRequests).toBe(before);
    }finally{await api.close();}
  });
  it('pins the original stored source credential through semantic planning without exposing it to the model',async()=>{
    const repository=await testRepository(server,client),previous=await repository.getConnector(first);
    if(!previous)throw new Error('Synthetic reviewed source was not saved.');
    const config={...previous,enabled:false,allowedTools:[],keyMode:'stored',authMode:'token'};
    expect((await client.request(`/api/v1/connectors/${first}`,'PUT',{config,apiKey:'synthetic-original-planning-key'})).status).toBe(200);await client.request(`/api/v1/connectors/${first}/discoveries`,'POST');await client.request(`/api/v1/connectors/${first}`,'PUT',{config:{...config,enabled:true,allowedTools:['fixture_read']}});
    model.setSourcePlanReply(JSON.stringify({selected:[{id:first,reason:'Observed agreement capability.'}],coverage:'Original reviewed credential target only.'}));model.setDelay(600);
    const before=commercial.transportRequests,id=await submit();await expect.poll(()=>model.modelRequests.length).toBe(1);
    await repository.saveSecret(first,'api-key','synthetic-rotated-planning-key');const result=await finish(id);
    expect(result.status).toBe('failed');expect(result.error.code).toBe('OFE_SOURCE_PLAN_STALE');expect(commercial.transportRequests).toBe(before);expect(JSON.stringify(model.modelRequests)).not.toContain('synthetic-original-planning-key');expect(JSON.stringify(model.modelRequests)).not.toContain('synthetic-rotated-planning-key');
  });
});
