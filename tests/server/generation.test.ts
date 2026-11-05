import {afterEach,beforeEach,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {testServer,TestClient,testRepository} from '../support/server';
import {mcpFixture} from '../support/mcp';
import {apiFixture} from '../support/api';
import {gongFixture,seedGong} from '../support/gong';
import {incidentFixture,seedIncident} from '../support/incidents';

describe('source-separated native and exactly approved generation context',()=>{
  let server:Awaited<ReturnType<typeof testServer>>,client:TestClient,model:Awaited<ReturnType<typeof mcpFixture>>,gong:Awaited<ReturnType<typeof gongFixture>>,status:Awaited<ReturnType<typeof incidentFixture>>,api:Awaited<ReturnType<typeof apiFixture>>;
  const providerId=randomUUID();let seed:Awaited<ReturnType<typeof seedGong>>,followupId:string;
  beforeEach(async()=>{
    server=await testServer();client=new TestClient(server.origin);await client.login();model=await mcpFixture();gong=await gongFixture();status=await incidentFixture();api=await apiFixture();seed=await seedGong(server,client,gong);
    await client.request(`/api/v1/providers/${providerId}`,'PUT',{config:{id:providerId,label:'Synthetic preparation model',kind:'compatible',baseUrl:`${model.url}/v1`,model:'fixture-model',keyMode:'none'}});
    const repository=await testRepository(server,client);followupId=randomUUID();
    await repository.transaction(async db=>{
      await db.query("UPDATE accounts SET body=body||'{\"notes\":\"Evaluate Synthetic Service with the customer.\"}'::jsonb WHERE workspace_id=$1 AND id=$2",[client.workspaceId,seed.accountId]);
      await db.query('INSERT INTO customer_followups(workspace_id,id,account_id,call_id,body,source_quote,source_fingerprint,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[client.workspaceId,followupId,seed.accountId,seed.callId,{title:'Synthetic source-separated follow-up',body:'A saved draft without unsupported commitments.',status:'pending',channel:'email',tasks:[]},'Please review Synthetic Service and the evaluation plan.',randomUUID(),repository.principal.user.id]);
    });model.setModelReply('Synthetic draft: verify current facts and possible service context; no customer impact or commitment is asserted.');
  });
  afterEach(async()=>{await server.close();await Promise.all([model.close(),gong.close(),status.close(),api.close()]);});
  async function profile(){
    const connectorId=randomUUID(),id=randomUUID(),now=new Date().toISOString(),config={id:connectorId,label:'Synthetic approved prep API',kind:'api',url:api.url,enabled:false,allowedTools:[] as string[],keyMode:'none',authMode:'none',api:{service:'generic',authentication:'none',operations:[{name:'read_prep',description:'Read bounded synthetic shareable preparation context.',method:'GET',path:'/context',readOnly:true,inputSchema:{type:'object',properties:{start:{type:'string'},end:{type:'string'}},required:['start','end'],additionalProperties:false},bindings:[{argument:'start',location:'query',key:'start'},{argument:'end',location:'query',key:'end'}]}]}};
    await client.request(`/api/v1/connectors/${connectorId}`,'PUT',{config});await client.request(`/api/v1/connectors/${connectorId}/discoveries`,'POST');await client.request(`/api/v1/connectors/${connectorId}`,'PUT',{config:{...config,enabled:true,allowedTools:['read_prep']}});
    const body={id,expectedVersion:0,name:'Synthetic preparation source',connectorId,toolName:'read_prep',purpose:'prep-context',accountId:seed.accountId,extraArguments:{},bindings:{start:'start',end:'end'},mapping:{records:'records',id:'id',title:'title',content:'content',occurredAt:'occurredAt',participants:'participants',public:'public'}};
    expect((await client.request('/api/v1/discovery/profiles','POST',body)).status).toBe(201);
    api.setReply({records:[{id:'synthetic-preparation-context',title:'Synthetic observed preparation',content:'Observed synthetic technical requirements from the explicit source.',occurredAt:now,participants:['requester@customer.example.test'],public:true}]});
    const catalog=(await(await client.request('/api/v1/generation-sources')).json()).value,source=catalog.profiles.find((row:{id:string})=>row.id===id);
    return{ref:{id,incarnation:source.incarnation,version:source.version},body};
  }
  async function run(workflow:'call-prep'|'followup-refine',sources:Record<string,unknown>,approve=true,prompt='Prepare a source-separated draft about Synthetic Service.'){
    const id=randomUUID(),created=await client.request('/api/v1/jobs','POST',{runId:id,threadId:id,providerId,accountId:seed.accountId,prompt,connectorIds:[],workflow,...workflow==='call-prep'?{call:{callId:seed.callId}}:{writing:{followupId,expectedVersion:1,exampleIds:[]}},generationSources:{profiles:[],recordings:[],incidents:[],lookbackDays:14,allowPartial:false,sharedContextConfirmed:true,...sources}});
    expect(created.status,JSON.stringify(await created.clone().json())).toBe(202);
    const decided=new Set<string>();
    await expect.poll(async()=>{
      const job=(await(await client.request(`/api/v1/jobs/${id}`)).json()).value;
      if(job.status==='waiting_approval'&&job.approval&&!decided.has(job.approval.callId)){decided.add(job.approval.callId);expect((await client.request(`/api/v1/jobs/${id}/decisions`,'POST',{callId:job.approval.callId,approved:approve})).status).toBe(200);}
      return job.status;
    },{timeout:25_000}).toMatch(/completed|failed|cancelled/);
    return(await(await client.request(`/api/v1/jobs/${id}`)).json()).value;
  }
  it('gathers real native recordings, public incident candidates and exactly approved mapped sources into both dedicated generators',async()=>{
    const mapped=await profile(),incidents=await seedIncident(client,status),sources={profiles:[mapped.ref],recordings:[{sourceId:seed.source.id,sourceGeneration:seed.source.incarnation,expectedVersion:seed.source.version}],incidents:[incidents.ref]};
    const prep=await run('call-prep',sources);expect(prep.status,JSON.stringify(prep.error)).toBe('completed');expect(prep.result.sourceEvidence.sections.map((source:{kind:string})=>source.kind)).toEqual(['profile','recording','incident']);
    const context=JSON.stringify(model.modelRequests);expect(context).toContain('Observed synthetic technical requirements');expect(context).toContain('Please send the technical evaluation plan');expect(context).toContain('Synthetic Service degradation');expect(context).toContain('Historical account recording, not the selected meeting');expect(context).toContain('never proof of customer impact');
    expect(api.requests).toHaveLength(1);expect(status.api.requests).toHaveLength(3);expect(status.api.requests.every(request=>!request.authorization&&!request.apiKey)).toBe(true);
    const docs=(await(await client.request('/api/v1/documents')).json()).value;expect(docs.find((doc:{id:string})=>doc.id===prep.result.documentId).content).toContain('Acquired source coverage');
    const writing=await run('followup-refine',sources);expect(writing.status,JSON.stringify(writing.error)).toBe('completed');
    const proposal=(await(await client.request('/api/v1/writing/proposals')).json()).value.find((proposal:{id:string})=>proposal.id===writing.result.proposalId);expect(proposal.sourceEvidence.sections).toHaveLength(3);
    expect((await(await client.request(`/api/v1/calls/${seed.callId}/transcripts`)).json()).value).toEqual([]);
  },30_000);
  it('never sends a denied read and rejects private mapped evidence before model generation',async()=>{
    const mapped=await profile();expect((await run('call-prep',{profiles:[mapped.ref]},false)).status).toBe('cancelled');expect(api.requests).toEqual([]);expect(model.modelRequests).toEqual([]);
    api.setReply({records:[{id:'synthetic-private',title:'Not shareable',content:'Private source text must never reach customer drafting.',occurredAt:new Date().toISOString(),participants:['requester@customer.example.test'],public:false}]});
    expect((await run('followup-refine',{profiles:[mapped.ref]})).status).toBe('failed');expect(model.modelRequests).toEqual([]);expect((await(await client.request('/api/v1/writing/proposals')).json()).value).toEqual([]);
  });
  it.each([false,true])('retains explicit per-source diagnostics under allowPartial=%s without source fallback',async allowPartial=>{
    const mapped=await profile(),incidents=await seedIncident(client,status);status.setUnavailable(true);
    const job=await run('followup-refine',{profiles:[mapped.ref],incidents:[incidents.ref],allowPartial});expect(job.status).toBe(allowPartial?'completed':'failed');
    expect(model.modelRequests).toHaveLength(allowPartial?1:0);if(allowPartial){expect(job.result.sourceEvidence.failures).toHaveLength(1);expect(job.result.sourceEvidence.sections).toHaveLength(1);}
  });
  it('does not interpret a different component or absent service term as a customer outage',async()=>{
    const incidents=await seedIncident(client,status);status.setComponent('another-component');
    const job=await run('call-prep',{incidents:[incidents.ref]});expect(job.status).toBe('completed');expect(job.result.sourceEvidence.sections[0].count).toBe(0);
    expect(JSON.stringify(model.modelRequests)).not.toContain('Synthetic Service degradation');
    const repository=await testRepository(server,client);await repository.transaction(db=>db.query("UPDATE accounts SET body=body||'{\"notes\":\"No named service is involved.\"}'::jsonb WHERE workspace_id=$1 AND id=$2",[client.workspaceId,seed.accountId]));
    const before=status.api.requests.length;expect((await run('call-prep',{incidents:[incidents.ref]},true,'Prepare the saved customer call.')).status).toBe('completed');
    expect(status.api.requests).toHaveLength(before);
  });
  it('rejects source-plan reuse in Chat/extraction and a recreated source incarnation',async()=>{
    const mapped=await profile(),repository=await testRepository(server,client);await repository.transaction(db=>db.query('DELETE FROM discovery_profiles WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[client.workspaceId,repository.principal.user.id,mapped.ref.id]));
    expect((await client.request('/api/v1/discovery/profiles','POST',mapped.body)).status).toBe(201);
    const id=randomUUID(),body={runId:id,threadId:id,providerId,accountId:seed.accountId,prompt:'Do not reuse old source authority.',connectorIds:[],call:{callId:seed.callId},generationSources:{profiles:[mapped.ref],sharedContextConfirmed:true}};
    const stale=await client.request('/api/v1/jobs','POST',{...body,workflow:'call-prep'});expect(stale.status).toBe(409);expect(api.requests).toEqual([]);
    expect((await client.request('/api/v1/jobs','POST',{...body,workflow:'chat'})).status).toBe(403);
    expect((await client.request('/api/v1/jobs','POST',{...body,workflow:'followup-extract'})).status).toBe(403);
  });
  it('rechecks native privacy before publishing preparation and again before applying a private writing proposal',async()=>{
    const sources={recordings:[{sourceId:seed.source.id,sourceGeneration:seed.source.incarnation,expectedVersion:seed.source.version}]};
    const writing=await run('followup-refine',sources);expect(writing.status).toBe('completed');gong.setPrivate(true);
    const blocked=await client.request(`/api/v1/writing/proposals/${writing.result.proposalId}/reviews`,'POST',{expectedVersion:1,action:'apply'});expect(blocked.status).toBe(409);
    gong.setPrivate(false);model.setDelay(600);const before=model.modelRequests.length,id=randomUUID();
    expect((await client.request('/api/v1/jobs','POST',{runId:id,threadId:id,providerId,accountId:seed.accountId,prompt:'Prepare only from still-authorized native evidence.',connectorIds:[],workflow:'call-prep',call:{callId:seed.callId},generationSources:{...sources,sharedContextConfirmed:true}})).status).toBe(202);
    await expect.poll(()=>model.modelRequests.length,{timeout:10_000}).toBeGreaterThan(before);gong.setPrivate(true);
    await expect.poll(async()=>(await(await client.request(`/api/v1/jobs/${id}`)).json()).value.status,{timeout:10_000}).toBe('failed');
    expect((await(await client.request('/api/v1/documents')).json()).value).toEqual([]);
    expect((await(await client.request('/api/v1/follow-ups')).json()).value[0].body).toBe('A saved draft without unsupported commitments.');
  },25_000);
  it('rejects a recreated profile while exact approval is pending, without executing the substitute',async()=>{
    const mapped=await profile(),id=randomUUID(),repository=await testRepository(server,client);
    expect((await client.request('/api/v1/jobs','POST',{runId:id,threadId:id,providerId,accountId:seed.accountId,prompt:'Do not execute a recreated profile.',connectorIds:[],workflow:'call-prep',call:{callId:seed.callId},generationSources:{profiles:[mapped.ref],sharedContextConfirmed:true}})).status).toBe(202);
    await expect.poll(async()=>(await(await client.request(`/api/v1/jobs/${id}`)).json()).value.status).toBe('waiting_approval');
    const pending=(await(await client.request(`/api/v1/jobs/${id}`)).json()).value;
    await repository.transaction(db=>db.query('DELETE FROM discovery_profiles WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[client.workspaceId,repository.principal.user.id,mapped.ref.id]));
    expect((await client.request('/api/v1/discovery/profiles','POST',mapped.body)).status).toBe(201);
    await client.request(`/api/v1/jobs/${id}/decisions`,'POST',{callId:pending.approval.callId,approved:true});
    await expect.poll(async()=>(await(await client.request(`/api/v1/jobs/${id}`)).json()).value.status).toBe('failed');
    expect(api.requests).toEqual([]);expect(model.modelRequests).toEqual([]);
  });
  it('keeps preparation profile previews out of transcript/call imports',async()=>{
    const mapped=await profile(),id=randomUUID(),end=new Date().toISOString(),start=new Date(Date.now()-86400_000).toISOString();
    expect((await client.request('/api/v1/jobs','POST',{runId:id,threadId:id,prompt:'Preview an explicitly approved preparation source.',connectorIds:[],workflow:'source-discover',discovery:{profileId:mapped.ref.id,expectedVersion:1,start,end}})).status).toBe(202);
    await expect.poll(async()=>(await(await client.request(`/api/v1/jobs/${id}`)).json()).value.status).toBe('waiting_approval');
    const pending=(await(await client.request(`/api/v1/jobs/${id}`)).json()).value;await client.request(`/api/v1/jobs/${id}/decisions`,'POST',{callId:pending.approval.callId,approved:true});
    await expect.poll(async()=>(await(await client.request(`/api/v1/jobs/${id}`)).json()).value.status).toBe('completed');
    const candidate=(await(await client.request('/api/v1/discovery')).json()).value.candidates[0];expect(candidate.purpose).toBe('prep-context');
    expect((await client.request(`/api/v1/discovery/candidates/${candidate.id}/reviews`,'POST',{expectedVersion:candidate.version,action:'apply'})).status).toBe(403);
    expect((await(await client.request(`/api/v1/calls/${seed.callId}/transcripts`)).json()).value).toEqual([]);
    expect((await(await client.request('/api/v1/documents')).json()).value).toEqual([]);
  });
});
