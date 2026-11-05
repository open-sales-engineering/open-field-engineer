import {afterEach,beforeEach,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {testServer,TestClient} from '../support/server';
import {mcpFixture} from '../support/mcp';
import {preparationFixture,seedPreparation,finishSyntheticJob} from '../support/preparation';

describe('proactive calendar-led preparation admissions and publication guards',()=>{
  let server:Awaited<ReturnType<typeof testServer>>,client:TestClient,model:Awaited<ReturnType<typeof mcpFixture>>,native:ReturnType<typeof preparationFixture>,seed:Awaited<ReturnType<typeof seedPreparation>>;
  beforeEach(async()=>{
    native=preparationFixture(3);server=await testServer({OFE_GOOGLE_CLIENT_ID:'synthetic-proactive-client',OFE_GOOGLE_CLIENT_SECRET:'synthetic-proactive-secret'});client=new TestClient(server.origin);await client.login();model=await mcpFixture();seed=await seedPreparation(server,client,native,model.url);model.setModelReply('# Synthetic proactive briefing\n\nReview saved goals and open technical questions; no customer commitments are invented.');
  });
  afterEach(async()=>{await server?.close();await model?.close();native?.close();});
  async function policy(maxCalls=1,continueOnError=false){
    const response=await client.request('/api/v1/preparation-policies','POST',{label:'Synthetic automatic preparation',expectedVersion:0,settings:{accountId:seed.accountId,providerId:seed.providerId,calendarIds:[seed.calendarId],timezone:'UTC',leadHours:4,maxCalls,enabled:true,continueOnError},confirmed:true});expect(response.status,JSON.stringify(await response.clone().json())).toBe(201);
    return(await response.json()).value.policies[0];
  }
  async function scout(source:Awaited<ReturnType<typeof policy>>){
    const response=await client.request(`/api/v1/schedules/${source.id}/runs`,'POST');expect(response.status,JSON.stringify(await response.clone().json())).toBe(202);
    return finishSyntheticJob(client,(await response.json()).value.id);
  }
  async function workspace(){return(await(await client.request('/api/v1/preparation-policies')).json()).value;}
  it('creates real briefings in a measured lead-window budget and filters existing admissions before the next batch',async()=>{
    const source=await policy();expect((await scout(source)).result.admissionIds).toHaveLength(1);
    await expect.poll(async()=>(await workspace()).admissions[0]?.status,{timeout:10_000}).toBe('completed');
    let docs=(await(await client.request('/api/v1/documents')).json()).value;expect(docs).toHaveLength(1);expect(docs[0].kind).toBe('call-prep');expect(docs[0].projection).toBe('ready');
    expect((await scout(source)).result.admissionIds).toHaveLength(1);
    await expect.poll(async()=>(await workspace()).admissions.filter((row:{status:string})=>row.status==='completed').length,{timeout:10_000}).toBe(2);
    docs=(await(await client.request('/api/v1/documents')).json()).value;expect(docs).toHaveLength(2);expect(model.modelRequests).toHaveLength(2);expect(native.requests.every(request=>request.method==='GET')).toBe(true);
    expect((await(await client.request('/api/v1/state')).json()).value.workspace.engagements).toHaveLength(3);
  },20_000);
  it('does not turn a missing reviewed native call link into a new call or briefing',async()=>{
    const source=await policy(3);
    await seed.repository.transaction(db=>db.query('DELETE FROM call_source_links WHERE workspace_id=$1',[client.workspaceId]));
    expect((await scout(source)).result.admissionIds).toEqual([]);expect((await workspace()).admissions).toEqual([]);expect(model.modelRequests).toEqual([]);
    expect((await(await client.request('/api/v1/state')).json()).value.workspace.engagements).toHaveLength(3);
  });
  it('rejects native meeting changes after model acquisition and preserves the original unprepared call',async()=>{
    model.setDelay(800);const source=await policy();expect((await scout(source)).status).toBe('completed');
    await expect.poll(()=>model.modelRequests.length,{timeout:10_000}).toBe(1);native.change();
    await expect.poll(async()=>(await workspace()).admissions[0]?.status,{timeout:10_000}).toBe('failed');
    expect((await(await client.request('/api/v1/documents')).json()).value).toEqual([]);
    expect((await(await client.request('/api/v1/state')).json()).value.workspace.engagements.every((call:{prepDocumentId?:string})=>!call.prepDocumentId)).toBe(true);
  },15_000);
  it('cancels admitted children when the policy is removed and denies immutable admission replay/substitution',async()=>{
    model.setDelay(1500);const source=await policy();expect((await scout(source)).status).toBe('completed');
    await expect.poll(()=>model.modelRequests.length,{timeout:10_000}).toBe(1);const admission=(await workspace()).admissions[0],job=(await(await client.request(`/api/v1/jobs/${admission.jobId}`)).json()).value,id=randomUUID();
    const substituted=await client.request('/api/v1/jobs','POST',{...job.request,runId:id,threadId:id,prompt:'Substitute a different automatic generation request.'});expect(substituted.status).toBe(403);
    const duplicate=randomUUID();expect((await client.request('/api/v1/jobs','POST',{...job.request,runId:duplicate,threadId:duplicate})).status).toBe(409);expect(model.modelRequests).toHaveLength(1);
    expect((await client.request(`/api/v1/preparation-policies/${source.id}`,'DELETE',{incarnation:source.incarnation,version:source.version,confirmed:true})).status).toBe(200);
    const next=randomUUID();expect((await client.request('/api/v1/jobs','POST',{...job.request,runId:next,threadId:next})).status).toBe(409);
    await expect.poll(async()=>(await(await client.request(`/api/v1/jobs/${admission.jobId}`)).json()).value.status,{timeout:10_000}).toBe('cancelled');
    expect((await(await client.request('/api/v1/documents')).json()).value).toEqual([]);
  },15_000);
  it.each(['calendar','provider'] as const)('requires explicit policy renewal after the %s authorization/target changes',async kind=>{
    const source=await policy();const before=native.requests.length;
    await seed.repository.transaction(async db=>{
      if(kind==='calendar')await db.query('UPDATE calendar_connections SET authorization_generation=authorization_generation+1 WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[client.workspaceId,seed.repository.principal.user.id,seed.calendarId]);
      else await db.query("UPDATE configurations SET body=body||'{\"model\":\"changed-synthetic-model\"}'::jsonb WHERE workspace_id=$1 AND user_id=$2 AND id=$3",[client.workspaceId,seed.repository.principal.user.id,seed.providerId]);
    });
    const id=randomUUID(),rejected=await client.request('/api/v1/jobs','POST',{runId:id,threadId:id,prompt:'Do not replace an old automatic calendar authorization.',connectorIds:[],workflow:'prep-scout',prepScout:{policyId:source.id,incarnation:source.incarnation,version:source.version}});
    expect(rejected.status).toBe(409);expect(native.requests).toHaveLength(before);expect(model.modelRequests).toEqual([]);
  });
  it('does not convert all failed native calendars into successful empty automatic preparation',async()=>{
    const source=await policy(1,true);native.setUnavailable(true);
    const job=await scout(source);expect(job.status).toBe('failed');expect(job.error.code).toBe('OFE_PREP_SOURCE_EMPTY');expect((await workspace()).admissions).toEqual([]);expect(model.modelRequests).toEqual([]);
  });
  it('keeps new or ambiguous customer-domain evidence out of automatic preparation',async()=>{
    const source=await policy(3);native.setWrongCustomer(true);
    const job=await scout(source);expect(job.status).toBe('completed');expect(job.result.admissionIds).toEqual([]);expect(job.result.skipped).toHaveLength(3);expect(model.modelRequests).toEqual([]);
  });
});
