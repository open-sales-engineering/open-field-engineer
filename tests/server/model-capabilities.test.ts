import {afterEach,beforeEach,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {testServer,TestClient,testRepository} from '../support/server';
import {mcpFixture} from '../support/mcp';

describe('owner-private live model capability observations and explicit synthetic probes',()=>{
  let server:Awaited<ReturnType<typeof testServer>>,client:TestClient,remote:Awaited<ReturnType<typeof mcpFixture>>;
  const providerId=randomUUID();
  const configuration=(url:string)=>({id:providerId,label:'Synthetic live reasoning model',kind:'compatible',baseUrl:`${url}/v1`,model:'fixture-model',keyMode:'none',maxOutputTokens:4096,reasoningEffort:'medium'});
  beforeEach(async()=>{server=await testServer();client=new TestClient(server.origin);await client.login();remote=await mcpFixture();await client.request(`/api/v1/providers/${providerId}`,'PUT',{config:configuration(remote.url)});});
  afterEach(async()=>{await server.close();await remote.close();});
  async function capabilities(){return(await(await client.request(`/api/v1/providers/${providerId}/model-capabilities`)).json()).value;}
  async function task(id:string){return(await(await client.request(`/api/v1/jobs/${id}`)).json()).value;}
  async function finished(id:string){await expect.poll(async()=>(await task(id)).status,{timeout:10_000}).toMatch(/completed|failed|cancelled/);return task(id);}
  async function submit(action:'metadata'|'probe'='probe',extra:Record<string,unknown>={}){
    const current=await capabilities(),id=randomUUID(),request={runId:id,threadId:id,providerId,workflow:'model-capabilities',connectorIds:[],prompt:'This user-entered task label must not become model context: synthetic-private-context-marker.',capabilityRequest:action==='metadata'?{action,bindingId:current.bindingId}:{action,bindingId:current.bindingId,effort:'low',mode:'native',confirmedInference:true,...extra}};
    const response=await client.request('/api/v1/jobs','POST',request);expect(response.status,JSON.stringify(await response.clone().json())).toBe(202);return id;
  }
  it('does not infer or probe on loading controls, and records missing metadata as unknown without guessing model names',async()=>{
    expect((await capabilities()).snapshot).toBeNull();expect(remote.modelRequests).toEqual([]);
    const id=await submit('metadata'),result=await finished(id);expect(result.status).toBe('completed');expect(remote.modelRequests).toEqual([]);
    const current=await capabilities();expect(current.snapshot.id).toBe(id);expect(current.snapshot.choices).toEqual([]);expect(current.snapshot.coverage).toContain('Unknown is not supported or unsupported');
  });
  it('requires explicit inference consent and forbids customer/tool/source authority before any request',async()=>{
    const bindingId=(await capabilities()).bindingId;
    for(const extra of[{capabilityRequest:{action:'probe',bindingId,effort:'low',mode:'native'}},{accountId:randomUUID()},{connectorIds:[randomUUID()]}]){
      const id=randomUUID(),response=await client.request('/api/v1/jobs','POST',{runId:id,threadId:id,providerId,workflow:'model-capabilities',connectorIds:[],prompt:'Synthetic probe',capabilityRequest:{action:'probe',bindingId,effort:'low',mode:'native',confirmedInference:true},...extra});expect(response.status).toBeGreaterThanOrEqual(400);
    }expect(remote.modelRequests).toEqual([]);
  });
  it('requires both parameter-specific rejection and real reasoning telemetry, keeps probes content-free and preserves saved defaults',async()=>{
    remote.setReasoningBehavior('supported');const id=await submit(),result=await finished(id);expect(result.status).toBe('completed');
    const current=await capabilities();expect(current.snapshot.choices).toMatchObject([{effort:'low',mode:'native',evidence:'probe',reasoningTokens:12}]);expect(remote.modelRequests).toHaveLength(2);
    const payload=JSON.stringify(remote.modelRequests);expect(payload).not.toContain('synthetic-private-context-marker');expect(payload).not.toContain('Recorded evidence');expect(payload).not.toContain('"tools"');expect(payload).toContain('ofe_invalid_reasoning_probe_value');
    expect((await(await client.request('/api/v1/state')).json()).value.providers[0]).toMatchObject({reasoningEffort:'medium',maxOutputTokens:4096});expect(result.result.modelCapabilities.id).toBe(id);
    expect(JSON.stringify(current)).not.toContain('Synthetic completed evaluation');
  });
  it.each(['ignored','no-telemetry','unrelated-rejection']as const)('does not advertise %s replies as supported reasoning',async behavior=>{
    remote.setReasoningBehavior(behavior);const id=await submit();expect((await finished(id)).status).toBe('completed');
    const current=await capabilities();expect(current.snapshot.choices).toEqual([]);expect(current.snapshot.coverage).toContain('Unknown:');expect(remote.modelRequests).toHaveLength(2);
  });
  it('observes none only from explicit zero telemetry, not missing telemetry or still-active reasoning',async()=>{
    remote.setReasoningBehavior('supported');expect((await finished(await submit('probe',{effort:'none'}))).status).toBe('completed');expect((await capabilities()).snapshot.choices).toMatchObject([{effort:'none',reasoningTokens:0}]);
    remote.setReasoningBehavior('wrong-telemetry');expect((await finished(await submit('probe',{effort:'none'}))).status).toBe('completed');expect((await capabilities()).snapshot.choices).toEqual([]);
    remote.setReasoningBehavior('contradictory-zero');expect((await finished(await submit('probe',{effort:'none'}))).status).toBe('completed');expect((await capabilities()).snapshot.choices).toEqual([]);
  });
  it('checks the exact model/source credential incarnation during acquisition and never sends the validation probe after a stale read',async()=>{
    remote.setReasoningBehavior('supported');remote.setDelay(600);const id=await submit();await expect.poll(()=>remote.modelRequests.length).toBe(1);
    const repository=await testRepository(server,client);await repository.transaction(db=>db.query("UPDATE configurations SET body=body||'{\"model\":\"different-synthetic-model\"}'::jsonb WHERE workspace_id=$1 AND user_id=$2 AND id=$3",[client.workspaceId,repository.principal.user.id,providerId]));
    const result=await finished(id);expect(result.status).toBe('failed');expect(result.error.code).toBe('OFE_MODEL_CAPABILITY_STALE');expect(remote.modelRequests).toHaveLength(1);expect((await capabilities()).snapshot).toBeNull();
  });
  it('cancels without saving support or sending a second request, and serializes probes for one provider',async()=>{
    remote.setReasoningBehavior('supported');remote.setDelay(600);const id=await submit();await expect.poll(()=>remote.modelRequests.length).toBe(1);
    const current=await capabilities(),other=randomUUID(),busy=await client.request('/api/v1/jobs','POST',{runId:other,threadId:other,providerId,connectorIds:[],workflow:'model-capabilities',prompt:'Synthetic duplicate probe',capabilityRequest:{action:'metadata',bindingId:current.bindingId}});expect(busy.status).toBe(409);
    expect((await client.request(`/api/v1/jobs/${id}/cancellations`,'POST')).status).toBe(200);expect((await finished(id)).status).toBe('cancelled');expect(remote.modelRequests).toHaveLength(1);expect((await capabilities()).snapshot).toBeNull();
  });
  it('uses current declared/observed composer controls, rejects unknown choices, and retains explicit legacy/unverified overrides',async()=>{
    remote.setReasoningBehavior('supported');await finished(await submit());const current=await capabilities(),base={providerId,workflow:'chat',connectorIds:[],prompt:'Use synthetic recorded context only.',sourceSelection:'none',modelCapability:{bindingId:current.bindingId,snapshotId:current.snapshot.id}};
    const rejected=randomUUID();expect((await client.request('/api/v1/jobs','POST',{...base,runId:rejected,threadId:rejected,modelOptions:{reasoningMode:'native',reasoningEffort:'high'}})).status).toBe(409);
    const id=randomUUID();expect((await client.request('/api/v1/jobs','POST',{...base,runId:id,threadId:id,modelOptions:{reasoningMode:'native',reasoningEffort:'low'}})).status).toBe(202);expect((await finished(id)).status).toBe('completed');
    const unverified=randomUUID();expect((await client.request('/api/v1/jobs','POST',{...base,runId:unverified,threadId:unverified,modelCapability:{bindingId:current.bindingId,unverified:true},modelOptions:{reasoningMode:'native',reasoningEffort:'high'}})).status).toBe(202);expect((await finished(unverified)).status).toBe('completed');
  });
  it('isolates observations by owner and invalidates a deleted/recreated provider even when its ID/configuration is reused',async()=>{
    remote.setReasoningBehavior('supported');await finished(await submit());const old=await capabilities();
    const invitation=(await(await client.request('/api/v1/invitations','POST',{email:'synthetic-model-peer@example.test',role:'member'})).json()).value,peer=new TestClient(server.origin);await peer.acceptInvitation(new URL(invitation.url).searchParams.get('invite')!,'Synthetic model peer');
    expect((await peer.request(`/api/v1/providers/${providerId}/model-capabilities`)).status).toBe(404);
    await client.request(`/api/v1/providers/${providerId}`,'DELETE');await client.request(`/api/v1/providers/${providerId}`,'PUT',{config:configuration(remote.url)});
    const fresh=await capabilities();expect(fresh.snapshot).toBeNull();expect(fresh.bindingId).not.toBe(old.bindingId);
  });
  it('invalidates original credential observations and does not renew old controls when another control is refreshed',async()=>{
    await client.request(`/api/v1/providers/${providerId}`,'PUT',{config:{...configuration(remote.url),keyMode:'stored'},apiKey:'synthetic-original-model-key'});remote.setReasoningBehavior('supported');await finished(await submit());const previous=await capabilities();
    const repository=await testRepository(server,client);await repository.saveSecret(providerId,'api-key','synthetic-rotated-model-key');
    const rotated=await capabilities();expect(rotated.bindingId).not.toBe(previous.bindingId);expect(rotated.snapshot).toBeNull();
    const id=await submit();await finished(id);
    await repository.transaction(db=>db.query("UPDATE model_capability_snapshots SET body=jsonb_set(body,'{choices,0,observedAt}',to_jsonb('2020-01-01T00:00:00.000Z'::text)) WHERE workspace_id=$1 AND user_id=$2 AND job_id=$3",[client.workspaceId,repository.principal.user.id,id]));
    await finished(await submit('probe',{effort:'high'}));expect((await capabilities()).snapshot.choices.map((choice:{effort:string})=>choice.effort)).toEqual(['high']);
  });
});
