import {afterEach,beforeEach,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {testServer,TestClient} from '../support/server';
import {invitationFixture,seedInvitation} from '../support/calendar-responses';

describe('private native week analysis and acknowledgement',()=>{
  let server:Awaited<ReturnType<typeof testServer>>,client:TestClient,fixture:ReturnType<typeof invitationFixture>;
  beforeEach(async()=>{server=await testServer({OFE_GOOGLE_CLIENT_ID:'synthetic-analysis-client',OFE_GOOGLE_CLIENT_SECRET:'synthetic-analysis-secret'});client=new TestClient(server.origin);await client.login();fixture=invitationFixture('google');await seedInvitation(server,client,'google');});
  afterEach(async()=>{await server.close();fixture.close();});
  async function run(){
    const runId=randomUUID();expect((await client.request('/api/v1/jobs','POST',{runId,threadId:randomUUID(),prompt:'Analyze a synthetic native week.',connectorIds:[],workflow:'week-analysis',weekAnalysis:{timezone:'UTC',mode:'selected-week',start:'2031-03-24'}})).status).toBe(202);
    await expect.poll(async()=>(await(await client.request(`/api/v1/jobs/${runId}`)).json()).value.status,{timeout:10_000}).toMatch(/completed|failed/);
    expect((await(await client.request(`/api/v1/jobs/${runId}`)).json()).value.status).toBe('completed');
    return(await(await client.request('/api/v1/calendars/analyses')).json()).value[0];
  }
  it('saves accurate private availability, preserves unchanged acknowledgement and rejects stale versions',async()=>{
    const analysis=await run();expect(analysis).toMatchObject({start:'2031-03-24',eventRecords:1,busyMinutes:45,acknowledged:false});expect(analysis.focusGaps.length).toBeGreaterThan(0);
    expect((await client.request(`/api/v1/calendars/analyses/${analysis.id}/acknowledgements`,'POST',{expectedVersion:analysis.version,acknowledged:true})).status).toBe(200);
    const again=await run();expect(again.id).toBe(analysis.id);expect(again.acknowledged).toBe(true);expect(again.version).toBe(analysis.version);expect(fixture.writes).toEqual([]);
    expect((await client.request(`/api/v1/calendars/analyses/${analysis.id}/acknowledgements`,'POST',{expectedVersion:analysis.version+1,acknowledged:true})).status).toBe(409);
    const invitation=(await(await client.request('/api/v1/invitations','POST',{email:'analysis-peer@example.test',role:'member'})).json()).value,peer=new TestClient(server.origin);await peer.acceptInvitation(new URL(invitation.url).searchParams.get('invite')!,'Synthetic analysis peer');
    expect((await(await peer.request('/api/v1/calendars/analyses')).json()).value).toEqual([]);
  });
  it('admits a native next-week schedule once per target week without an open client',async()=>{
    const saved=await client.request('/api/v1/schedules','POST',{name:'Synthetic native next-week analysis',intervalMinutes:60,startDelayMinutes:0,enabled:true,request:{runId:randomUUID(),threadId:randomUUID(),prompt:'Analyze the next synthetic native week.',connectorIds:[],workflow:'week-analysis',weekAnalysis:{timezone:'UTC',mode:'next-week',dueWeekday:1,dueHour:0}}});expect(saved.status).toBe(201);
    await server.application.scheduler.tick();
    await expect.poll(async()=>(await(await client.request('/api/v1/calendars/analyses')).json()).value.length,{timeout:10_000}).toBe(1);
    const jobs=(await(await client.request('/api/v1/jobs')).json()).value;expect(jobs[0].approval).toBeUndefined();expect(jobs[0].status).toBe('completed');
    await server.application.scheduler.tick();expect((await(await client.request('/api/v1/jobs')).json()).value).toHaveLength(1);expect(fixture.writes).toEqual([]);
  });
});
