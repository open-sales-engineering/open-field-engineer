import {afterEach,beforeEach,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {appStateSchema} from '../../packages/contracts/src/runtime';
import {topicDataSchema} from '../../packages/contracts/src/company';
import type {CatalogRecord} from '@ofe/contracts';
import {testServer,TestClient} from '../support/server';

describe('managed call topics preserve original call history',()=>{
  let server:Awaited<ReturnType<typeof testServer>>,owner:TestClient;
  const accountId=randomUUID();
  beforeEach(async()=>{
    server=await testServer();owner=new TestClient(server.origin);await owner.login();
    expect((await owner.request('/api/v1/workspace/mutations','POST',{type:'save-account',id:accountId,name:'Synthetic topic customer',industry:'',website:'',notes:''})).status).toBe(200);
  },30_000);
  afterEach(async()=>{await server?.close();});
  async function state(response:Response){expect(response.status).toBeLessThan(300);return appStateSchema.parse((await response.json()).value);}
  async function topic(name='Synthetic original'){
    const saved=await state(await owner.request('/api/v1/catalog/records','POST',{kind:'topic',data:{name,description:''}}));
    return saved.catalog.find(row=>row.kind==='topic'&&row.data.name===name)!;
  }
  async function edit(row:CatalogRecord,changes:Record<string,unknown>){
    const saved=await state(await owner.request('/api/v1/catalog/records','POST',{id:row.id,kind:'topic',expectedVersion:row.version,data:{...topicDataSchema.parse(row.data),...changes}}));
    return saved.catalog.find(item=>item.id===row.id)!;
  }
  const call=(topic?:CatalogRecord)=>({type:'save-engagement',accountId,title:'Synthetic historical call',kind:'demo',date:'2026-03-25',notes:'Original evidence.',...topic?{topicId:topic.id,topicVersion:topic.version}:{}});
  it('renames and retires without rewriting calls, and permits unrelated historical edits',async()=>{
    const original=await topic();
    const created=await state(await owner.request('/api/v1/workspace/mutations','POST',call(original)));
    const saved=created.workspace.engagements[0]!;
    expect(saved.topic).toBe('Synthetic original');expect(saved.topicId).toBe(original.id);
    const renamed=await edit(original,{name:'Synthetic renamed'}),retired=await edit(renamed,{retired:true});
    const unchanged=await state(await owner.request('/api/v1/state'));
    expect(unchanged.workspace.engagements[0]).toEqual(saved);
    const updated=await state(await owner.request('/api/v1/workspace/mutations','POST',{...call(original),id:saved.id,notes:'New note without reclassification.'}));
    expect(updated.workspace.engagements[0]).toMatchObject({topic:'Synthetic original',topicId:original.id,topicVersion:original.version});
    expect((await owner.request('/api/v1/workspace/mutations','POST',call(retired))).status).toBe(409);
    expect((await owner.request(`/api/v1/catalog/records/${retired.id}`,'DELETE',{expectedVersion:retired.version})).status).toBe(409);
    const restored=await edit(retired,{retired:false});
    expect((await owner.request('/api/v1/workspace/mutations','POST',call(restored))).status).toBe(200);
  });
  it('atomically reorders a complete versioned list and rejects stale or partial orders',async()=>{
    const a=await topic('Synthetic A'),b=await topic('Synthetic B');
    const order={topics:[{id:b.id,expectedVersion:b.version},{id:a.id,expectedVersion:a.version}]};
    const saved=await state(await owner.request('/api/v1/catalog/topics/order','POST',order));
    expect(topicDataSchema.parse(saved.catalog.find(row=>row.id===b.id)!.data).position).toBe(0);
    expect(topicDataSchema.parse(saved.catalog.find(row=>row.id===a.id)!.data).position).toBe(1);
    expect((await owner.request('/api/v1/catalog/topics/order','POST',order)).status).toBe(409);
    expect((await owner.request('/api/v1/catalog/topics/order','POST',{topics:[]})).status).toBe(409);
    expect((await owner.request('/api/v1/catalog/topics/order','POST',{topics:[order.topics[0],order.topics[0]]})).status).toBe(400);
  });
  it('keeps stable configured filters separate from legacy and unclassified records',async()=>{
    const configured=await topic('Unclassified');
    await owner.request('/api/v1/workspace/mutations','POST',call(configured));
    await owner.request('/api/v1/workspace/mutations','POST',{...call(),topic:'Unclassified'});
    await owner.request('/api/v1/workspace/mutations','POST',call());
    await edit(configured,{name:'Synthetic renamed',retired:true});
    const report=(await(await owner.request('/api/v1/analytics')).json()).value;
    expect(report.calls).toBe(3);
    expect(report.charts.topics).toEqual(expect.arrayContaining([
      expect.objectContaining({key:`configured:${configured.id}`,label:'Synthetic renamed (retired)',count:1}),
      expect.objectContaining({key:'legacy:Unclassified',count:1}),expect.objectContaining({key:'unclassified',count:1}),
    ]));
    for(const key of[`configured:${configured.id}`,'legacy:Unclassified','unclassified']){
      const selected=(await(await owner.request(`/api/v1/analytics?${new URLSearchParams({topicKey:key})}`)).json()).value;
      expect(selected.calls).toBe(1);
    }
    expect((await owner.request('/api/v1/workspace/mutations','POST',call({...configured,id:randomUUID()}))).status).toBe(409);
  });
  it('lets members classify calls but not manage topics',async()=>{
    const configured=await topic();
    const invitation=(await(await owner.request('/api/v1/invitations','POST',{email:'topic-member@example.test',role:'member'})).json()).value;
    const member=new TestClient(server.origin);await member.acceptInvitation(new URL(invitation.url).searchParams.get('invite')!,'Synthetic member');
    expect((await member.request('/api/v1/workspace/mutations','POST',call(configured))).status).toBe(200);
    expect((await member.request('/api/v1/catalog/records','POST',{kind:'topic',data:{name:'Forbidden',description:''}})).status).toBe(403);
    expect((await member.request('/api/v1/catalog/topics/order','POST',{topics:[{id:configured.id,expectedVersion:configured.version}]})).status).toBe(403);
  });
});
