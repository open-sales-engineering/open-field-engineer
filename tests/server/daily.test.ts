import {beforeEach,afterEach,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {testServer,TestClient} from '../support/server';

describe('private recorded daily priorities and baseline windows',()=>{
  let server:Awaited<ReturnType<typeof testServer>>,client:TestClient;
  const accountId=randomUUID(),callId=randomUUID();
  beforeEach(async()=>{
    server=await testServer();client=new TestClient(server.origin);await client.login();
    await client.request('/api/v1/workspace/mutations','POST',{type:'save-account',id:accountId,name:'Synthetic daily customer',industry:'',website:'',notes:'',annualRevenue:100,currency:'EUR'});
    await client.request('/api/v1/workspace/mutations','POST',{type:'save-engagement',id:callId,accountId,title:'Synthetic upcoming preparation',kind:'demo',date:'2026-11-03',status:'scheduled',notes:''});
  });
  afterEach(async()=>{await server.close();});
  async function run(daily:unknown){
    const runId=randomUUID();expect((await client.request('/api/v1/jobs','POST',{runId,threadId:randomUUID(),prompt:'Build recorded private daily review.',connectorIds:[],workflow:'daily-brief',daily})).status).toBe(202);
    await expect.poll(async()=>(await(await client.request(`/api/v1/jobs/${runId}`)).json()).value.status,{timeout:10_000}).toBe('completed');
    const job=(await(await client.request(`/api/v1/jobs/${runId}`)).json()).value;
    return(await(await client.request('/api/v1/daily-runs')).json()).value.find((row:{id:string})=>row.id===job.result.dailyRunId);
  }
  it('scores recorded prep with explanations and persists user overrides/history',async()=>{
    const first=await run({kind:'morning',date:'2026-11-03',timezone:'UTC'});expect(first.priorities[0]).toMatchObject({id:callId,kind:'prep',score:100});expect(first.priorities[0].reason).toContain('no linked preparation');
    await client.request('/api/v1/daily-priority-overrides','POST',{sourceId:callId,score:25});
    const second=await run({kind:'morning',date:'2026-11-03',timezone:'UTC'});expect(second.priorities[0].score).toBe(25);expect((await(await client.request('/api/v1/daily-runs')).json()).value).toHaveLength(2);
    const invitation=(await(await client.request('/api/v1/invitations','POST',{email:'peer@example.test',role:'admin'})).json()).value;
    const peer=new TestClient(server.origin);await peer.acceptInvitation(new URL(invitation.url).searchParams.get('invite')!,'Synthetic peer');expect((await(await peer.request('/api/v1/daily-runs')).json()).value).toEqual([]);
  });
  it('compares recorded revenue only with a compatible baseline currency and leaves absent evidence unknown',async()=>{
    const baseline=await run({kind:'morning',date:'2026-11-03',timezone:'UTC'});
    await client.request('/api/v1/workspace/mutations','POST',{type:'save-account',id:accountId,name:'Synthetic daily customer',industry:'',website:'',notes:'',annualRevenue:140,currency:'EUR'});
    const changed=await run({kind:'return',date:'2026-11-04',timezone:'UTC',from:'2026-11-01',through:'2026-11-04',baselineId:baseline.id});expect(changed.changes[0]).toMatchObject({delta:40,before:100,after:140,currency:'EUR'});
    const unknown=await run({kind:'return',date:'2026-11-04',timezone:'UTC',from:'2026-11-01',through:'2026-11-04'});expect(unknown.changes).toEqual([]);expect(unknown.sections.find((section:{title:string})=>section.title==='Baseline account changes').coverage).toContain('unknown');
  });
  it('backfills only explicitly reviewed notes for a current completed call',async()=>{
    const saved=await client.request('/api/v1/workspace/mutations','POST',{type:'save-engagement',id:callId,accountId,title:'Synthetic completed review',kind:'demo',date:'2026-11-03',status:'completed',notes:''});
    const call=(await saved.json()).value.workspace.engagements[0];
    const wrap=await run({kind:'wrap-up',date:'2026-11-03',timezone:'UTC'});expect(wrap.wrap[0].missingNotes).toBe(true);
    const notes=await client.request(`/api/v1/calls/${callId}/wrap-up-notes`,'POST',{expectedCallUpdatedAt:call.updatedAt,content:'Human-reviewed synthetic discussion and outcomes.'});expect(notes.status).toBe(200);expect((await notes.json()).value.workspace.engagements[0].notesDocumentId).toBeDefined();
  });
});
