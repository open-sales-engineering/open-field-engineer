import {afterEach,beforeEach,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {testServer,TestClient,testRepository} from '../support/server';

describe('manual demos and atomic draft reference creation',()=>{
  let server:Awaited<ReturnType<typeof testServer>>;let client:TestClient;
  const accountId=randomUUID();const callId=randomUUID();
  const account={type:'save-account',id:accountId,name:'Synthetic existing customer',industry:'Software',website:'https://example.test',notes:'Preserve existing customer context.',status:'in-progress'};
  const call={type:'save-engagement',id:callId,accountId,title:'Synthetic existing call',kind:'discovery',date:'2026-11-03',notes:'Preserve existing call evidence.'};
  beforeEach(async()=>{server=await testServer();client=new TestClient(server.origin);await client.login();});
  afterEach(async()=>{await server.close();});
  const input=()=>({id:randomUUID(),expectedVersion:0,name:'Synthetic product demo',environment:'Local sandbox',status:'draft',url:'',notes:'Manual placeholder only.',customer:{type:'name',name:'Synthetic new customer'}});
  async function state(){return(await(await client.request('/api/v1/state')).json()).value;}
  async function create(body:unknown){const response=await client.request('/api/v1/demos','POST',body);expect(response.status).toBe(201);return(await response.json()).value;}
  it('creates only a name-only draft customer and undated draft call, atomically with the demo',async()=>{
    const body=input();const saved=await create(body);const workspace=(await state()).workspace;
    expect(workspace.accounts).toHaveLength(1);expect(workspace.engagements).toHaveLength(1);
    expect(workspace.accounts[0]).toMatchObject({name:'Synthetic new customer',status:'draft',industry:'',website:'',notes:''});
    expect(workspace.accounts[0].annualRevenue).toBeUndefined();
    expect(workspace.engagements[0]).toMatchObject({accountId:workspace.accounts[0].id,status:'draft',date:'',kind:'demo',notes:''});
    expect(saved.demo).toMatchObject({id:body.id,accountId:workspace.accounts[0].id,callId:workspace.engagements[0].id,environment:'Local sandbox'});
    const replay=await create(body);expect(replay.demo.id).toBe(body.id);
    expect((await state()).workspace.accounts).toHaveLength(1);expect((await state()).workspace.engagements).toHaveLength(1);
    const analytics=(await(await client.request('/api/v1/analytics')).json()).value;
    expect(analytics.calls).toBe(0);
    expect((await client.request('/api/v1/career/brag/captures','POST')).status).toBe(201);
    const career=(await(await client.request('/api/v1/career')).json()).value;
    expect(career.records.filter((row:{kind:string})=>row.kind==='brag')).toEqual([]);
  });
  it('reuses an existing customer by explicit identity or normalized exact name without changing its fields',async()=>{
    await client.request('/api/v1/workspace/mutations','POST',account);
    const saved=await create({...input(),customer:{type:'name',name:'  SYNTHETIC   existing customer  '}});
    expect(saved.demo.accountId).toBe(accountId);expect(saved.created.customer).toBe(false);expect(saved.created.call).toBe(true);
    const workspace=(await state()).workspace;expect(workspace.accounts).toHaveLength(1);expect(workspace.accounts[0]).toMatchObject({notes:account.notes,status:'in-progress',industry:'Software'});
    const second=await create({...input(),customer:{type:'existing',id:accountId}});
    expect(second.demo.callId).toBe(saved.demo.callId);expect(second.created.call).toBe(false);
    expect((await state()).workspace.engagements).toHaveLength(1);
  });
  it('reuses the only existing call and requires explicit selection rather than guessing among multiple calls',async()=>{
    await client.request('/api/v1/workspace/mutations','POST',account);await client.request('/api/v1/workspace/mutations','POST',call);
    const saved=await create({...input(),customer:{type:'existing',id:accountId}});
    expect(saved.demo.callId).toBe(callId);expect(saved.created).toEqual({customer:false,call:false});
    const otherCall=randomUUID();await client.request('/api/v1/workspace/mutations','POST',{...call,id:otherCall,title:'Another synthetic call'});
    const rejected=await client.request('/api/v1/demos','POST',{...input(),customer:{type:'existing',id:accountId}});
    expect(rejected.status).toBe(409);expect((await rejected.json()).error.code).toBe('OFE_DEMO_CALL_SELECTION');
    expect((await create({...input(),customer:{type:'existing',id:accountId},callId:otherCall})).demo.callId).toBe(otherCall);
  });
  it('requires an explicit customer choice for duplicate names rather than creating another customer',async()=>{
    await client.request('/api/v1/workspace/mutations','POST',account);
    await client.request('/api/v1/workspace/mutations','POST',{...account,id:randomUUID()});
    const response=await client.request('/api/v1/demos','POST',{...input(),customer:{type:'name',name:account.name}});
    expect(response.status).toBe(409);expect((await response.json()).error.code).toBe('OFE_DEMO_CUSTOMER_SELECTION');
    expect((await state()).workspace.accounts).toHaveLength(2);expect((await state()).workspace.engagements).toEqual([]);
  });
  it('requires a date before a draft call can become completed activity',async()=>{
    const saved=await create(input());const draft=(await state()).workspace.engagements[0];
    expect((await client.request('/api/v1/workspace/mutations','POST',{...draft,type:'save-engagement',status:'completed'})).status).toBe(400);
    expect((await client.request('/api/v1/workspace/mutations','POST',{...draft,type:'save-engagement',status:'completed',date:'2026-11-03'})).status).toBe(200);
    expect((await(await client.request('/api/v1/analytics')).json()).value.calls).toBe(1);
    expect((await(await client.request(`/api/v1/demos?accountId=${saved.demo.accountId}&callId=${saved.demo.callId}`)).json()).value.total).toBe(1);
  });
  it('rejects mismatched calls and rolls back any new customer created by a failed request',async()=>{
    await client.request('/api/v1/workspace/mutations','POST',account);await client.request('/api/v1/workspace/mutations','POST',call);
    const invalid=await client.request('/api/v1/demos','POST',{...input(),callId});
    expect(invalid.status).toBe(409);expect((await state()).workspace.accounts).toHaveLength(1);
    expect((await(await client.request('/api/v1/demos')).json()).value.records).toEqual([]);
    expect((await client.request('/api/v1/demos','POST',{...input(),url:'https://secret:token@example.test/demo'})).status).toBe(400);
  });
  it('updates with optimistic versions, blocks linked call reassignment/deletion and leaves references after deleting only the demo',async()=>{
    await client.request('/api/v1/workspace/mutations','POST',account);await client.request('/api/v1/workspace/mutations','POST',call);
    const body={...input(),customer:{type:'existing',id:accountId},callId};const saved=await create(body);
    const update={...body,expectedVersion:saved.demo.version,environment:'Remote sandbox',status:'ready'};
    const changed=await client.request(`/api/v1/demos/${body.id}`,'PUT',update);expect(changed.status).toBe(200);
    expect((await changed.json()).value.demo).toMatchObject({environment:'Remote sandbox',version:2});
    expect((await client.request(`/api/v1/demos/${body.id}`,'PUT',update)).status).toBe(409);
    const otherAccount=randomUUID();await client.request('/api/v1/workspace/mutations','POST',{...account,id:otherAccount,name:'Other synthetic customer'});
    expect((await client.request('/api/v1/workspace/mutations','POST',{...call,accountId:otherAccount})).status).toBe(409);
    expect((await client.request('/api/v1/workspace/mutations','POST',{type:'delete',entity:'engagement',id:callId})).status).toBe(409);
    expect((await client.request(`/api/v1/demos/${body.id}`,'DELETE',{expectedVersion:1})).status).toBe(409);
    expect((await client.request(`/api/v1/demos/${body.id}`,'DELETE',{expectedVersion:2})).status).toBe(200);
    expect((await state()).workspace.engagements).toHaveLength(1);expect((await state()).workspace.accounts).toHaveLength(2);
  });
  it('shares demos with workspace readers but never grants them write or cross-workspace access',async()=>{
    const saved=await create(input());
    const invitation=await client.request('/api/v1/invitations','POST',{email:'demo-reader@example.test',role:'viewer'});
    const viewer=new TestClient(server.origin);await viewer.acceptInvitation(new URL((await invitation.json()).value.url).searchParams.get('invite')!,'Synthetic demo reader');
    expect((await(await viewer.request('/api/v1/demos')).json()).value.records[0].id).toBe(saved.demo.id);
    expect((await viewer.request('/api/v1/demos','POST',input())).status).toBe(403);
    expect((await viewer.request(`/api/v1/demos/${saved.demo.id}`,'DELETE',{expectedVersion:1})).status).toBe(403);
    viewer.workspaceId=randomUUID();expect((await viewer.request('/api/v1/demos')).status).toBe(404);
  });
  it('serializes concurrent demo creation without duplicating blank customers or calls',async()=>{
    const first=input();const second={...input(),name:'Another synthetic demo',environment:'Second environment'};
    const responses=await Promise.all([client.request('/api/v1/demos','POST',first),client.request('/api/v1/demos','POST',second)]);
    expect(responses.map(response=>response.status)).toEqual([201,201]);
    const workspace=(await state()).workspace;expect(workspace.accounts).toHaveLength(1);expect(workspace.engagements).toHaveLength(1);
    expect((await(await client.request('/api/v1/demos')).json()).value.total).toBe(2);
  });
  it('cascades registry records on customer deletion without any external action',async()=>{
    const saved=await create(input());
    expect((await client.request('/api/v1/workspace/mutations','POST',{type:'delete',entity:'account',id:saved.demo.accountId})).status).toBe(200);
    expect((await(await client.request('/api/v1/demos')).json()).value.records).toEqual([]);
    const repository=await testRepository(server,client);expect(await repository.transaction(async db=>(await db.query('SELECT id FROM demo_records')).rowCount)).toBe(0);
  });
  it('paginates the exact 50-record boundary and filters by customer/call/environment',async()=>{
    const saved=await create(input());const repository=await testRepository(server,client);
    await repository.transaction(async db=>{
      await db.query(`
        INSERT INTO demo_records(workspace_id,id,account_id,call_id,name,environment,status,url,notes,create_input,created_by)
        SELECT $1,gen_random_uuid(),$2,$3,'Synthetic page demo '||value,'Second sandbox','draft','','','{}'::jsonb,$4
        FROM generate_series(1,50) AS value
      `,[client.workspaceId,saved.demo.accountId,saved.demo.callId,repository.principal.user.id]);
    },true);
    const first=(await(await client.request('/api/v1/demos')).json()).value;
    const second=(await(await client.request('/api/v1/demos?page=2')).json()).value;
    expect(first).toMatchObject({total:51,page:1,pageSize:50});expect(first.records).toHaveLength(50);expect(second.records).toHaveLength(1);
    expect(new Set([...first.records,...second.records].map((record:{id:string})=>record.id)).size).toBe(51);
    const filtered=(await(await client.request(`/api/v1/demos?accountId=${saved.demo.accountId}&callId=${saved.demo.callId}&q=Second%20sandbox`)).json()).value;
    expect(filtered.total).toBe(50);
  });
});
