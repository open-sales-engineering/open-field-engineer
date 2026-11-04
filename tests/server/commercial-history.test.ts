import {afterEach,beforeEach,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {testServer,TestClient} from '../support/server';
import {commercialFixture,seedCommercialHistory} from '../support/commercial-history';

describe('native live account observations and private return-window comparison',()=>{
  let server:Awaited<ReturnType<typeof testServer>>,client:TestClient,native:Awaited<ReturnType<typeof commercialFixture>>,seed:Awaited<ReturnType<typeof seedCommercialHistory>>;
  beforeEach(async()=>{server=await testServer();client=new TestClient(server.origin);await client.login();native=await commercialFixture();seed=await seedCommercialHistory(server,client,native);});
  afterEach(async()=>{await server.close();await native.close();});
  async function history(){return(await(await client.request('/api/v1/commercial-history')).json()).value;}
  async function run(body:Record<string,unknown>={}){
    const id=randomUUID(),created=await client.request('/api/v1/jobs','POST',{runId:id,threadId:id,prompt:'Observe current native Account/Opportunity evidence without backdating or shared CRM mutation.',connectorIds:[],workflow:'commercial-read',commercialRead:seed.ref,...body});
    expect(created.status,JSON.stringify(await created.clone().json())).toBe(202);
    await expect.poll(async()=>(await(await client.request(`/api/v1/jobs/${id}`)).json()).value.status,{timeout:10_000}).toMatch(/completed|failed|cancelled/);
    return(await(await client.request(`/api/v1/jobs/${id}`)).json()).value;
  }
  it('captures real positive parent/currency/stage proof privately without rewriting recorded customer amounts',async()=>{
    const before=(await(await client.request('/api/v1/state')).json()).value;
    const job=await run();expect(job.status).toBe('completed');const observed=(await history()).observations[0];
    expect(observed.accounts[0]).toMatchObject({accountId:seed.accountId,crmAccountId:native.account,totals:{EUR:1500},observedCurrencies:['EUR'],opportunityCount:1});expect(observed.metric).toBe('observed-linked-opportunity-value');expect(observed.actor.id).toBe(native.user);
    const after=(await(await client.request('/api/v1/state')).json()).value;expect(after.workspace.revision).toBe(before.workspace.revision);expect(after.workspace.accounts[0].commercial).toBeUndefined();expect(after.workspace.accounts[0].annualRevenue).toBeUndefined();
    const proof=await seed.repository.transaction(async db=>(await db.query('SELECT body FROM commercial_observations WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[client.workspaceId,seed.repository.principal.user.id,observed.id])).rows[0]);expect(proof.body.proofs[0].snapshot.opportunities[0].accountId).toBe(native.account);expect(native.api.requests.every(request=>request.method==='GET')).toBe(true);
    const invitation=(await(await client.request('/api/v1/invitations','POST',{email:'synthetic-commercial-peer@example.test',role:'member'})).json()).value,peer=new TestClient(server.origin);await peer.acceptInvitation(new URL(invitation.url).searchParams.get('invite')!,'Synthetic commercial peer');
    expect((await(await peer.request('/api/v1/commercial-history')).json()).value).toEqual({sources:[],observations:[]});
  });
  it('acquires current native values inside a real private return brief and compares only actual observed endpoints',async()=>{
    const first=await run(),today=new Date().toISOString().slice(0,10);native.setAmount(2100);
    const job=await run({workflow:'daily-brief',commercialRead:undefined,daily:{kind:'return',timezone:'UTC',from:today,through:today,weekdaysOnly:false,dueHour:0,leave:[],commercialSources:[seed.ref],commercialBaselineIds:[first.result.observationId]}});
    expect(job.status,JSON.stringify(job.error)).toBe('completed');const daily=(await(await client.request('/api/v1/daily-runs')).json()).value[0];
    expect(daily.changes[0]).toMatchObject({accountId:seed.accountId,before:1500,after:2100,delta:600,currency:'EUR'});expect(daily.commercialObservationIds).toHaveLength(1);expect(daily.sections.some((section:{coverage:string})=>section.coverage.includes('not a retroactive valuation'))).toBe(true);
    expect((await history()).observations).toHaveLength(2);
  });
  it('rejects wrong native parents, unknown currency, incomplete pages and changed native actors without empty observations',async()=>{
    native.setWrongParent(true);expect((await run()).status).toBe('failed');native.setWrongParent(false);
    native.setCurrency(undefined);expect((await run()).status).toBe('failed');native.setCurrency('EUR');
    native.setPartial(true);expect((await run()).status).toBe('failed');native.setPartial(false);
    native.setWrongActor(true);expect((await run()).error.code).toBe('OFE_COMMERCIAL_ACTOR');
    expect((await history()).observations).toEqual([]);
  });
  it('retains explicit all-lost zero but does not fabricate a prior-currency zero for an empty native opportunity result',async()=>{
    native.setLost(true);expect((await run()).status).toBe('completed');expect((await history()).observations[0].accounts[0].totals).toEqual({EUR:0});
    native.setEmpty(true);expect((await run()).status).toBe('completed');expect((await history()).observations[0].accounts[0].totals).toEqual({});
  });
  it('pins credentials at policy admission and rejects a rotated key before any native request',async()=>{
    const before=native.api.requests.length;await seed.repository.saveConfig('connector',seed.config,'synthetic-rotated-commercial-token');
    const id=randomUUID(),rejected=await client.request('/api/v1/jobs','POST',{runId:id,threadId:id,prompt:'Do not replace an old source actor key.',connectorIds:[],workflow:'commercial-read',commercialRead:seed.ref});
    expect(rejected.status).toBe(409);expect(native.api.requests).toHaveLength(before);expect((await history()).observations).toEqual([]);
  });
  it('rejects changed customer scope after native dispatch instead of caching stale facts',async()=>{
    native.api.setDelay(600);const before=native.api.requests.length,id=randomUUID();
    expect((await client.request('/api/v1/jobs','POST',{runId:id,threadId:id,prompt:'Reject late changed customer source scope.',connectorIds:[],workflow:'commercial-read',commercialRead:seed.ref})).status).toBe(202);
    await expect.poll(()=>native.api.requests.length).toBeGreaterThan(before);await client.request('/api/v1/workspace/mutations','POST',{type:'save-account',id:seed.accountId,name:'Synthetic observed commercial customer',industry:'',website:'',notes:'A newer human context.'});
    await expect.poll(async()=>(await(await client.request(`/api/v1/jobs/${id}`)).json()).value.status,{timeout:10_000}).toBe('failed');expect((await history()).observations).toEqual([]);
  });
});
