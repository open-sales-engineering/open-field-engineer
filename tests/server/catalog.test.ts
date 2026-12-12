import {beforeAll,afterAll,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {testServer,TestClient} from '../support/server';

describe('shared customer metadata and fiscal periods',()=>{
  let server:Awaited<ReturnType<typeof testServer>>;let client:TestClient;
  const activeId=randomUUID();const wonId=randomUUID();
  beforeAll(async()=>{
    server=await testServer();client=new TestClient(server.origin);await client.login();
    for(const [id,status]of[[activeId,'in-progress'],[wonId,'won']]as const)expect((await client.request('/api/v1/workspace/mutations','POST',{type:'save-account',id,name:`Synthetic ${status}`,industry:'',website:'',notes:'',status})).status).toBe(200);
  },30_000);
  afterAll(async()=>{await server.close();});
  it('creates a complete fiscal year and carries only active accounts forward',async()=>{
    const response=await client.request('/api/v1/catalog/fiscal-years','POST',{label:'Synthetic FY',start:'2026-01-01',carryForward:true});
    expect(response.status).toBe(201);
    const state=(await response.json()).value;
    expect(state.catalog.filter((row:{kind:string})=>row.kind==='period')).toHaveLength(7);
    expect(state.catalog.filter((row:{data:{type:string}})=>row.data.type==='quarter')).toHaveLength(4);
    expect(state.workspace.accounts.find((row:{id:string})=>row.id===activeId).periodIds).toHaveLength(1);
    expect(state.workspace.accounts.find((row:{id:string})=>row.id===wonId).periodIds).toBeUndefined();
    expect((await client.request('/api/v1/catalog/fiscal-years','POST',{label:'Overlapping',start:'2026-07-01',carryForward:false})).status).toBe(409);
  });
  it('validates catalog references and preserves fields during unrelated account edits',async()=>{
    const created=await client.request('/api/v1/catalog/records','POST',{kind:'executive',data:{name:'Synthetic executive',email:'executive@example.test',active:true}});
    expect(created.status).toBe(201);
    const state=(await created.json()).value;
    const executive=state.catalog.find((row:{kind:string})=>row.kind==='executive');
    let response=await client.request('/api/v1/workspace/mutations','POST',{type:'save-account',id:activeId,name:'Synthetic active',industry:'',website:'',notes:'New note',executiveId:executive.id,annualRevenue:42000,currency:'EUR',topics:['Synthetic evaluation'],emailDomains:['example.test'],redFlags:['Unverified deployment date']});
    expect(response.status).toBe(200);
    response=await client.request('/api/v1/workspace/mutations','POST',{type:'save-account',id:activeId,name:'Synthetic renamed',industry:'',website:'',notes:'Unrelated edit'});
    const saved=(await response.json()).value.workspace.accounts.find((row:{id:string})=>row.id===activeId);
    expect(saved.executiveId).toBe(executive.id);expect(saved.annualRevenue).toBe(42000);expect(saved.currency).toBe('EUR');expect(saved.periodIds).toHaveLength(1);
    expect((await client.request(`/api/v1/catalog/records/${executive.id}`,'DELETE',{expectedVersion:executive.version})).status).toBe(409);
    expect((await client.request('/api/v1/workspace/mutations','POST',{type:'save-account',id:activeId,name:'Synthetic renamed',industry:'',website:'',notes:'',executiveId:randomUUID()})).status).toBe(409);
  });
  it('lets a workspace define its own stages and engagement types',async()=>{
    const records=async(response:Response)=>(await response.json()).value as {catalog:{id:string;kind:string;version:number;data:{name:string}}[];workspace:{opportunities:{id:string;stage:string;customStageId?:string}[];engagements:{id:string;kind:string;customKindId?:string}[]}};
    let state=await records(await client.request('/api/v1/catalog/records','POST',{kind:'stage',data:{name:'Synthetic security review',outcome:'open'}}));
    const stage=state.catalog.find(row=>row.kind==='stage');if(!stage)throw new Error('Synthetic stage missing');
    state=await records(await client.request('/api/v1/catalog/records','POST',{kind:'engagement-type',data:{name:'Synthetic architecture workshop'}}));
    const type=state.catalog.find(row=>row.kind==='engagement-type');if(!type)throw new Error('Synthetic engagement type missing');
    expect((await client.request('/api/v1/catalog/records','POST',{kind:'stage',data:{name:'Synthetic invalid',outcome:'stalled'}})).status).toBe(400);
    const opportunityId=randomUUID(),callId=randomUUID();
    const opportunity={type:'save-opportunity',id:opportunityId,accountId:activeId,name:'Synthetic opportunity',stage:'discovery',customStageId:stage.id,amount:1200,currency:'EUR',nextStep:''};
    state=await records(await client.request('/api/v1/workspace/mutations','POST',opportunity));
    expect(state.workspace.opportunities.find(row=>row.id===opportunityId)).toMatchObject({stage:'open',customStageId:stage.id});
    state=await records(await client.request('/api/v1/workspace/mutations','POST',{type:'save-engagement',id:callId,accountId:activeId,title:'Synthetic workshop',kind:'demo',customKindId:type.id,date:'2026-02-03',notes:''}));
    expect(state.workspace.engagements.find(row=>row.id===callId)).toMatchObject({kind:'general',customKindId:type.id});
    expect((await client.request('/api/v1/workspace/mutations','POST',{...opportunity,id:randomUUID(),customStageId:type.id})).status).toBe(409);
    expect((await client.request('/api/v1/workspace/mutations','POST',{type:'save-engagement',accountId:activeId,title:'Synthetic mismatch',kind:'general',customKindId:stage.id,date:'2026-02-03',notes:''})).status).toBe(409);
    state=await records(await client.request('/api/v1/catalog/records','POST',{id:stage.id,kind:'stage',expectedVersion:stage.version,data:{name:'Synthetic signed',outcome:'won'}}));
    expect(state.workspace.opportunities.find(row=>row.id===opportunityId)?.stage).toBe('won');
    const renamed=state.catalog.find(row=>row.id===stage.id);if(!renamed)throw new Error('Synthetic stage missing after rename');
    expect((await client.request(`/api/v1/catalog/records/${stage.id}`,'DELETE',{expectedVersion:renamed.version})).status).toBe(409);
    expect((await client.request(`/api/v1/catalog/records/${type.id}`,'DELETE',{expectedVersion:type.version})).status).toBe(409);
    state=await records(await client.request('/api/v1/workspace/mutations','POST',{...opportunity,stage:'proposal',customStageId:null}));
    expect(state.workspace.opportunities.find(row=>row.id===opportunityId)?.stage).toBe('proposal');
    expect((await client.request(`/api/v1/catalog/records/${stage.id}`,'DELETE',{expectedVersion:renamed.version})).status).toBe(200);
  });
});
