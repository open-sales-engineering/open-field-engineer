import {afterEach,beforeEach,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {testServer,TestClient} from '../support/server';
import {gongFixture,seedGong} from '../support/gong';
import {apiTools} from '../../apps/server/src/api-tools';
import {CredentialResolver} from '../../apps/server/src/credentials';
import {connectorConfigSchema} from '@ofe/contracts';

describe('native commercially scoped recorded-call recovery and scouting',()=>{
  let server:Awaited<ReturnType<typeof testServer>>,client:TestClient,native:Awaited<ReturnType<typeof gongFixture>>;
  beforeEach(async()=>{server=await testServer();client=new TestClient(server.origin);await client.login();native=await gongFixture();});
  afterEach(async()=>{await server.close();await native.close();});
  async function evidence(){return(await(await client.request('/api/v1/gong')).json()).value;}
  async function submit(seed:Awaited<ReturnType<typeof seedGong>>,mode='target',extra:Record<string,unknown>={}){
    const id=randomUUID(),created=await client.request('/api/v1/jobs','POST',{runId:id,threadId:id,prompt:'Recover only the exact qualified native recorded-call evidence.',connectorIds:[],workflow:'gong-read',gong:{sourceId:seed.source.id,sourceGeneration:seed.source.incarnation,expectedVersion:seed.source.version,mode,...mode==='target'?{callId:seed.callId,expectedCallUpdatedAt:seed.call.updatedAt}:{},...mode==='account-context'?{accountId:seed.accountId,expectedAccountUpdatedAt:seed.account.updatedAt}:{},...extra}});
    expect(created.status,JSON.stringify(await created.clone().json())).toBe(202);
    await expect.poll(async()=>(await(await client.request(`/api/v1/jobs/${id}`)).json()).value.status,{timeout:20_000}).toMatch(/completed|failed|cancelled/);
    return(await(await client.request(`/api/v1/jobs/${id}`)).json()).value;
  }
  it('acquires real native evidence pending review, rechecks source privacy and imports one full transcript without duplication',async()=>{
    const seed=await seedGong(server,client,native);expect((await submit(seed)).status).toBe('completed');let row=(await evidence()).evidence[0];
    expect(row).toMatchObject({callId:seed.callId,accountId:seed.accountId,remoteCallId:native.remoteId,status:'pending',attended:true});expect(row.content).toContain('Please send the technical evaluation plan');expect((await(await client.request(`/api/v1/calls/${seed.callId}/transcripts`)).json()).value).toEqual([]);
    native.setPrivate(true);expect((await client.request(`/api/v1/gong/evidence/${row.id}/imports`,'POST',{expectedVersion:row.version,confirmedSharedImport:true})).status).toBe(409);native.setPrivate(false);
    expect((await client.request(`/api/v1/gong/evidence/${row.id}/imports`,'POST',{expectedVersion:row.version,confirmedSharedImport:true})).status).toBe(200);
    let transcripts=(await(await client.request(`/api/v1/calls/${seed.callId}/transcripts`)).json()).value;expect(transcripts).toHaveLength(1);expect(transcripts[0].sourceType).toBe('gong');expect(transcripts[0].sourceRef).toContain(`id=${native.remoteId}`);
    expect((await submit(seed,'target',{importTranscript:true})).status).toBe('completed');transcripts=(await(await client.request(`/api/v1/calls/${seed.callId}/transcripts`)).json()).value;expect(transcripts).toHaveLength(1);row=(await evidence()).evidence[0];expect(row.status).toBe('imported');
    expect(native.api.requests.every(request=>request.method==='GET'||request.method==='POST'&&['/v2/calls/extensive','/v2/calls/transcript'].includes(new URL(request.path,native.api.url).pathname))).toBe(true);
  });
  it('rejects native CRM/participant/trusted-user mismatches and incomplete pages before any transcript fallback',async()=>{
    const seed=await seedGong(server,client,native);
    native.setWrongAccount(true);expect((await submit(seed)).error.code).toBe('OFE_GONG_MATCH');native.setWrongAccount(false);
    native.setInviteOnly(true);expect((await submit(seed)).error.code).toBe('OFE_GONG_MATCH');native.setInviteOnly(false);
    native.setWrongIdentity(true);expect((await submit(seed)).error.code).toBe('OFE_GONG_IDENTITY');native.setWrongIdentity(false);
    native.setPartial(true);expect((await submit(seed)).error.code).toBe('OFE_GONG_PAGE');native.setPartial(false);
    expect((await evidence()).evidence).toEqual([]);expect(native.api.requests.some(request=>request.path==='/v2/calls/transcript')).toBe(false);
  });
  it('uses observed commercial qualification, not manual company AnnualRevenue or a guessed account',async()=>{
    const seed=await seedGong(server,client,native);
    await seed.repository.transaction(async db=>{await db.query("UPDATE accounts SET body=(body-'commercial')||'{\"annualRevenue\":100000,\"currency\":\"EUR\"}'::jsonb WHERE workspace_id=$1 AND id=$2",[client.workspaceId,seed.accountId]);});
    const id=randomUUID(),created=await client.request('/api/v1/jobs','POST',{runId:id,threadId:id,prompt:'Do not infer commercial eligibility from company revenue.',connectorIds:[],workflow:'gong-read',gong:{sourceId:seed.source.id,sourceGeneration:seed.source.incarnation,expectedVersion:1,mode:'target',callId:seed.callId,expectedCallUpdatedAt:seed.call.updatedAt}});
    expect(created.status).toBe(409);expect((await created.json()).error.code).toBe('OFE_GONG_COMMERCIAL');expect(native.api.requests).toEqual([]);
  });
  it('runs a persisted unattended scout and does not repeat already acquired call/source versions',async()=>{
    const seed=await seedGong(server,client,native,{automaticScout:true,automaticImport:true});
    const schedule=(await(await client.request('/api/v1/schedules')).json()).value.find((schedule:{id:string})=>schedule.id===seed.source.id);expect(schedule.enabled).toBe(true);
    const run=await client.request(`/api/v1/schedules/${schedule.id}/runs`,'POST');expect(run.status).toBe(202);const id=(await run.json()).value.id;
    await expect.poll(async()=>(await(await client.request(`/api/v1/jobs/${id}`)).json()).value.status,{timeout:20_000}).toBe('completed');
    expect((await(await client.request(`/api/v1/calls/${seed.callId}/transcripts`)).json()).value).toHaveLength(1);const before=native.api.requests.filter(request=>request.path==='/v2/calls/transcript').length;
    expect((await submit(seed,'scout')).status).toBe('completed');expect(native.api.requests.filter(request=>request.path==='/v2/calls/transcript')).toHaveLength(before);
  });
  it('keeps bounded historical account context separate from the selected saved meeting',async()=>{
    const seed=await seedGong(server,client,native);expect((await submit(seed,'account-context')).status).toBe('completed');const row=(await evidence()).evidence[0];expect(row.callId).toBeUndefined();expect(row.accountId).toBe(seed.accountId);
    expect((await client.request(`/api/v1/gong/evidence/${row.id}/imports`,'POST',{expectedVersion:row.version,confirmedSharedImport:true})).status).toBe(403);expect((await(await client.request(`/api/v1/calls/${seed.callId}/transcripts`)).json()).value).toEqual([]);
  });
  it('rotates unavailable scout targets before the call budget instead of starving a later recorded meeting',async()=>{
    const seed=await seedGong(server,client,native,{maxCalls:1});
    await client.request('/api/v1/workspace/mutations','POST',{type:'delete',entity:'engagement',id:seed.callId});
    const missing='00000000-0000-4000-8000-000000000001',recorded='00000000-0000-4000-8000-000000000002';
    for(const[id,url]of[[missing,'https://meet.example.test/synthetic-unrecorded'],[recorded,native.meetingUrl]]as const)expect((await client.request('/api/v1/workspace/mutations','POST',{type:'save-engagement',id,accountId:seed.accountId,title:`Synthetic scout ${id}`,kind:'evaluation',date:native.date,notes:'',status:'completed',meetingUrl:url})).status).toBe(200);
    const first=await submit(seed,'scout');expect(first.status).toBe('completed');expect(first.result.evidenceIds).toEqual([]);expect(first.result.skipped.some((item:{callId:string})=>item.callId===missing)).toBe(true);
    expect((await submit(seed,'scout')).status).toBe('completed');expect((await evidence()).evidence[0].callId).toBe(recorded);
  });
  it.each([false,true])('commits partial native transcripts only under the explicit allowPartial=%s grant',async allowPartial=>{
    const seed=await seedGong(server,client,native,{automaticImport:true,allowPartial});
    const other=randomUUID();expect((await client.request('/api/v1/workspace/mutations','POST',{type:'save-engagement',id:other,accountId:seed.accountId,title:'Second synthetic saved meeting reference',kind:'evaluation',date:native.date,notes:'',status:'completed',meetingUrl:native.meetingUrl})).status).toBe(200);
    native.setTranscriptLimit(1);
    const job=await submit(seed,'scout');expect(job.status).toBe(allowPartial?'completed':'failed');
    expect((await evidence()).evidence).toHaveLength(allowPartial?1:0);
    const total=(await(await client.request(`/api/v1/calls/${seed.callId}/transcripts`)).json()).value.length+(await(await client.request(`/api/v1/calls/${other}/transcripts`)).json()).value.length;
    expect(total).toBe(allowPartial?1:0);if(allowPartial){expect(job.result.partial).toBe(true);expect(job.result.failures).toHaveLength(1);}
  });
  it('pins credentials at exact API operation admission and never sends a rotated key as a substitute',async()=>{
    const seed=await seedGong(server,client,native),config=connectorConfigSchema.parse(seed.config),tools=await apiTools(config,new CredentialResolver(seed.repository)),read=tools.find(tool=>tool.operationName==='get_user')!;
    const before=native.api.requests.length;await seed.repository.saveConfig('connector',config,'synthetic-rotated-gong-secret');
    await expect(read.execute({id:native.userId},new AbortController().signal)).rejects.toMatchObject({code:'OFE_API_CHANGED'});expect(native.api.requests).toHaveLength(before);
    const id=randomUUID(),rejected=await client.request('/api/v1/jobs','POST',{runId:id,threadId:id,prompt:'Reject a stale native source key.',connectorIds:[],workflow:'gong-read',gong:{sourceId:seed.source.id,sourceGeneration:seed.source.incarnation,expectedVersion:1,mode:'scout'}});expect(rejected.status).toBe(409);
  });
  it('rejects late target changes/cancellation and isolates private acquisition from another workspace member',async()=>{
    const seed=await seedGong(server,client,native);native.api.setDelay(600);const count=native.api.requests.length,id=randomUUID();
    expect((await client.request('/api/v1/jobs','POST',{runId:id,threadId:id,prompt:'Cancel native acquisition before source admission.',connectorIds:[],workflow:'gong-read',gong:{sourceId:seed.source.id,sourceGeneration:seed.source.incarnation,expectedVersion:1,mode:'target',callId:seed.callId,expectedCallUpdatedAt:seed.call.updatedAt}})).status).toBe(202);
    await expect.poll(()=>native.api.requests.length).toBeGreaterThan(count);await client.request(`/api/v1/jobs/${id}/cancellations`,'POST');await expect.poll(async()=>(await(await client.request(`/api/v1/jobs/${id}`)).json()).value.status).toBe('cancelled');native.api.setDelay(0);expect((await evidence()).evidence).toEqual([]);
    await submit(seed);const invitation=(await(await client.request('/api/v1/invitations','POST',{email:'native-recording-peer@example.test',role:'member'})).json()).value,peer=new TestClient(server.origin);await peer.acceptInvitation(new URL(invitation.url).searchParams.get('invite')!,'Synthetic recording peer');expect((await(await peer.request('/api/v1/gong')).json()).value).toEqual({sources:[],evidence:[]});
  });
});
