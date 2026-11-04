import {afterEach,beforeEach,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {testServer,TestClient,testRepository} from '../support/server';

describe('owner-private original Career source detachment',()=>{
  let server:Awaited<ReturnType<typeof testServer>>,client:TestClient;
  beforeEach(async()=>{server=await testServer();client=new TestClient(server.origin);await client.login();});
  afterEach(async()=>{await server.close();});
  it('detaches removed original evidence once, preserves manual goal points and refreshes the private ledger',async()=>{
    const accountId=randomUUID(),callId=randomUUID();
    await client.request('/api/v1/workspace/mutations','POST',{type:'save-account',id:accountId,name:'Synthetic source-detachment customer',industry:'',website:'',notes:''});
    await client.request('/api/v1/workspace/mutations','POST',{type:'save-engagement',id:callId,accountId,title:'Synthetic original completed call',kind:'discovery',date:'2026-03-16',notes:'Recorded synthetic planning discussion.'});
    const captured=(await(await client.request('/api/v1/career/brag/captures','POST')).json()).value,brag=captured.records.find((row:{kind:string})=>row.kind==='brag');
    let rows=(await(await client.request('/api/v1/career/records','POST',{kind:'goal',data:{title:'Synthetic attribution goal',description:'Retain explicitly recorded manual progress.',status:'active'}})).json()).value.records;
    const goal=rows.find((row:{kind:string})=>row.kind==='goal');
    await client.request('/api/v1/career/records','POST',{kind:'contribution',data:{goalId:goal.id,bragId:brag.id,description:'Explicit synthetic contribution.',points:20,sourceDetached:false}});
    await client.request('/api/v1/workspace/mutations','POST',{type:'delete',entity:'engagement',id:callId});
    const detached=await client.request('/api/v1/career');expect(detached.status).toBe(200);rows=(await detached.json()).value.records;
    expect(rows.find((row:{id:string})=>row.id===brag.id).data.sourceDetached).toBe(true);
    const contribution=rows.find((row:{kind:string})=>row.kind==='contribution');expect(contribution.data).toMatchObject({points:20,sourceDetached:true});expect(contribution.data.bragId).toBeUndefined();
    const repo=await testRepository(server,client);const ledger=await readFile(join(repo.config.dataDirectory,'workspaces',client.workspaceId,'private',repo.principal.user.id,'career','impact-ledger.md'),'utf8');expect(ledger).toContain('Original source unavailable; retained manual fact');
    const first=(await(await client.request('/api/v1/career/attribution')).json()).value.filter((entry:{action:string})=>entry.action==='career.source.detached');expect(first).toHaveLength(1);
    await client.request('/api/v1/career');const again=(await(await client.request('/api/v1/career/attribution')).json()).value.filter((entry:{action:string})=>entry.action==='career.source.detached');expect(again).toHaveLength(1);
    expect((await client.request('/api/v1/career/records','POST',{kind:'contribution',data:{goalId:goal.id,bragId:brag.id,description:'Must choose manual evidence explicitly.',points:5,sourceDetached:false}})).status).toBe(409);
  });
});
