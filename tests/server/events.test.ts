import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {testServer,TestClient} from '../support/server';

describe('field events and period-aware recorded-work analytics',()=>{
  let server:Awaited<ReturnType<typeof testServer>>;let client:TestClient;
  const accountId=randomUUID();
  beforeAll(async()=>{
    server=await testServer();client=new TestClient(server.origin);await client.login();
    await client.request('/api/v1/workspace/mutations','POST',{type:'save-account',id:accountId,name:'Synthetic reporting account',industry:'',website:'',notes:'',status:'at-risk',redFlags:['Synthetic evaluation blocker.']});
    for(const [currency,amount,stage]of[['USD',100,'evaluation'],['EUR',200,'won']]as const)await client.request('/api/v1/workspace/mutations','POST',{type:'save-opportunity',accountId,name:`Synthetic ${currency} opportunity`,currency,amount,stage,closeDate:'2026-03-20',nextStep:''});
    await client.request('/api/v1/workspace/mutations','POST',{type:'save-engagement',accountId,title:'Synthetic report call',kind:'evaluation',date:'2026-03-23',durationMinutes:45,notes:''});
  });
  afterAll(async()=>{await server.close();});
  it('uses recorded dates and does not sum incompatible currencies',async()=>{
    const event=await client.request('/api/v1/field-events','POST',{title:'Synthetic on-site workshop',kind:'onsite',start:'2026-03-24',end:'2026-03-24',location:'Synthetic location',accountIds:[accountId],attendees:5,notes:'Fixture notes.',outcomes:'Recorded fixture outcome.'});
    expect(event.status).toBe(201);
    const response=await client.request(`/api/v1/analytics?accountId=${accountId}&start=2026-03-01&end=2026-03-31`);
    expect(response.status).toBe(200);const report=(await response.json()).value;
    expect(report).toMatchObject({accounts:1,atRisk:1,calls:1,callMinutes:45,events:1,monthlyCalls:[{month:'2026-03',count:1}]});
    expect(report.pipeline).toEqual(expect.arrayContaining([{currency:'USD',open:100,won:0,lost:0},{currency:'EUR',open:0,won:200,lost:0}]));
    const empty=(await(await client.request('/api/v1/analytics?start=2026-04-01&end=2026-04-30')).json()).value;
    expect(empty.calls).toBe(0);expect(empty.pipeline).toEqual([]);
  });
  it('rejects invalid event bindings, inverted dates and stale updates',async()=>{
    expect((await client.request('/api/v1/field-events','POST',{title:'Invalid event',kind:'onsite',start:'2026-03-24',end:'2026-03-23',location:'',accountIds:[],attendees:0,notes:'',outcomes:''})).status).toBe(400);
    expect((await client.request('/api/v1/analytics?start=2026-04-01&end=2026-03-01')).status).toBe(400);
    expect((await client.request('/api/v1/analytics?accountId='+randomUUID())).status).toBe(404);
  });
});
