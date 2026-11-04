import { beforeAll,afterAll,describe,expect,it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { testServer,TestClient } from '../support/server';
import { mcpFixture } from '../support/mcp';

describe('private Career workspace and reviewed proposals',()=>{
  let server:Awaited<ReturnType<typeof testServer>>;
  let remote:Awaited<ReturnType<typeof mcpFixture>>;
  let owner:TestClient;
  const providerId=randomUUID();
  let periodId:string;
  let questionId:string;
  let sourceId:string;
  beforeAll(async()=>{
    server=await testServer();remote=await mcpFixture();owner=new TestClient(server.origin);await owner.login();
    expect((await owner.request(`/api/v1/providers/${providerId}`,'PUT',{config:{id:providerId,label:'Career fixture',kind:'compatible',baseUrl:`${remote.url}/v1`,model:'fixture-model',keyMode:'none'}})).status).toBe(200);
  },30_000);
  afterAll(async()=>{await remote.close();await server.close();});
  async function save(kind:string,data:unknown,id?:string,expectedVersion?:number){
    const response=await owner.request('/api/v1/career/records','POST',{kind,data,id,expectedVersion});
    expect(response.status).toBe(201);
    return(await response.json()).value.records;
  }
  async function state(){return(await(await owner.request('/api/v1/career')).json()).value.records;}
  async function draft(){
    const runId=randomUUID();
    const response=await owner.request('/api/v1/jobs','POST',{runId,threadId:randomUUID(),providerId,prompt:'Draft from synthetic career evidence.',connectorIds:[],workflow:'career-draft',career:{periodId,questionId,sourceIds:[sourceId]}});
    expect(response.status).toBe(202);
    await expect.poll(async()=>(await(await owner.request(`/api/v1/jobs/${runId}`)).json()).value.status,{timeout:10_000}).toBe('completed');
    return(await state()).find((row:{kind:string;data:{status?:string}})=>row.kind==='proposal'&&row.data.status==='pending');
  }
  it('creates private periods, questions and evidence without storing generated answers',async()=>{
    let rows=await save('period',{label:'Synthetic review period',start:'2026-01-01',end:'2026-03-31'});
    periodId=rows.find((row:{kind:string})=>row.kind==='period').id;
    rows=await save('question',{prompt:'What synthetic outcome was recorded?',order:0});
    questionId=rows.find((row:{kind:string})=>row.kind==='question').id;
    rows=await save('source',{title:'Synthetic evidence',content:'Synthetic workshop preparation was completed. No revenue or adoption metric is claimed.',sourceType:'manual',url:''});
    sourceId=rows.find((row:{kind:string})=>row.kind==='source').id;
    const proposal=await draft();
    expect(proposal.data.status).toBe('pending');
    expect((await state()).some((row:{kind:string})=>row.kind==='answer')).toBe(false);
    expect(remote.executions).toBe(0);
    const applied=await owner.request(`/api/v1/career/proposals/${proposal.id}/reviews`,'POST',{expectedVersion:proposal.version,action:'apply',content:'A reviewed synthetic outcome.'});
    expect(applied.status).toBe(200);
    const answer=(await applied.json()).value.records.find((row:{kind:string})=>row.kind==='answer');
    expect(answer.data.content).toBe('A reviewed synthetic outcome.');
  });
  it('prevents a pending proposal from overwriting a newer saved answer',async()=>{
    const proposal=await draft();
    const answer=(await state()).find((row:{kind:string})=>row.kind==='answer');
    await save('answer',{...answer.data,content:'Newer private answer.'},answer.id,answer.version);
    const stale=await owner.request(`/api/v1/career/proposals/${proposal.id}/reviews`,'POST',{expectedVersion:proposal.version,action:'apply'});
    expect(stale.status).toBe(409);
    expect((await state()).find((row:{kind:string})=>row.kind==='answer').data.content).toBe('Newer private answer.');
    expect((await owner.request(`/api/v1/career/proposals/${proposal.id}/reviews`,'POST',{expectedVersion:proposal.version,action:'discard'})).status).toBe(200);
  });
  it('does not expose career records to other members or workspace administrators',async()=>{
    const invitation=await(await owner.request('/api/v1/invitations','POST',{email:'career-admin@example.test',role:'admin'})).json();
    const token=new URL(invitation.value.url).searchParams.get('invite');if(!token)throw new Error('Invitation missing');
    const other=new TestClient(server.origin);await other.acceptInvitation(token,'Synthetic other administrator');
    const response=await other.request('/api/v1/career');
    expect((await response.json()).value.records).toEqual([]);
    const question=(await state()).find((row:{kind:string})=>row.kind==='question');
    const forbidden=await other.request(`/api/v1/career/records/${question.id}`,'DELETE',{expectedVersion:question.version});
    expect(forbidden.status).toBe(404);
    const ordinary=(await(await owner.request('/api/v1/state')).json()).value;
    expect(JSON.stringify(ordinary.workspace)).not.toContain('Newer private answer.');
  });
  it('refines the current edited proposal against its original question and guards reviewed parents',async()=>{
    const proposal=await draft();
    const runId=randomUUID();
    const request={runId,threadId:randomUUID(),providerId,prompt:'Keep the synthetic answer concise.',connectorIds:[],workflow:'career-draft',career:{periodId,questionId,sourceIds:[sourceId],refinement:{proposalId:proposal.id,expectedVersion:proposal.version,currentContent:'Edited synthetic draft before refinement.'}}};
    expect((await owner.request('/api/v1/jobs','POST',request)).status).toBe(202);
    await expect.poll(async()=>(await(await owner.request(`/api/v1/jobs/${runId}`)).json()).value.status,{timeout:10_000}).toBe('completed');
    expect(JSON.stringify(remote.modelRequests)).toContain('Edited synthetic draft before refinement.');
    const original=(await state()).find((row:{id:string})=>row.id===proposal.id);
    expect(original.data.status).toBe('discarded');
    expect((await owner.request('/api/v1/jobs','POST',{...request,runId:randomUUID()})).status).toBe(409);
    const replacement=(await state()).find((row:{kind:string;data:{status?:string}})=>row.kind==='proposal'&&row.data.status==='pending');
    await owner.request(`/api/v1/career/proposals/${replacement.id}/reviews`,'POST',{expectedVersion:replacement.version,action:'discard'});
  });
  it('exports only committed reflection answers, without sources, pending proposals or impact records',async()=>{
    const result=await owner.request(`/api/v1/career/exports/answers?periodId=${periodId}`);
    expect(result.status).toBe(200);
    const content=(await result.json()).value.content;
    expect(content).toContain('Newer private answer.');
    expect(content).not.toContain('Synthetic workshop preparation');
    expect(content).not.toContain('Edited synthetic draft');
  });
  it('deduplicates recorded work and keeps deletion tombstones and detached goal evidence',async()=>{
    const accountId=randomUUID();
    await owner.request('/api/v1/workspace/mutations','POST',{type:'save-account',id:accountId,name:'Synthetic career account',industry:'',website:'',notes:''});
    await owner.request('/api/v1/workspace/mutations','POST',{type:'save-engagement',accountId,title:'Synthetic recorded workshop',kind:'demo',date:'2026-01-05',notes:'Recorded synthetic work evidence.'});
    let captured=await(await owner.request('/api/v1/career/brag/captures','POST')).json();
    expect(captured.value.records.filter((row:{kind:string})=>row.kind==='brag')).toHaveLength(1);
    captured=await(await owner.request('/api/v1/career/brag/captures','POST')).json();
    expect(captured.value.records.filter((row:{kind:string})=>row.kind==='brag')).toHaveLength(1);
    const brag=captured.value.records.find((row:{kind:string})=>row.kind==='brag');
    const goals=await save('goal',{title:'Synthetic growth goal',description:'Fixture goal',status:'active'});
    const goal=goals.find((row:{kind:string})=>row.kind==='goal');
    await save('contribution',{goalId:goal.id,bragId:brag.id,description:'Explicit synthetic evidence',points:20,sourceDetached:false});
    expect((await owner.request(`/api/v1/career/records/${brag.id}`,'DELETE',{expectedVersion:brag.version})).status).toBe(200);
    captured=await(await owner.request('/api/v1/career/brag/captures','POST')).json();
    expect(captured.value.records.filter((row:{kind:string})=>row.kind==='brag')).toEqual([]);
    const evidence=captured.value.records.find((row:{kind:string})=>row.kind==='contribution');
    expect(evidence.data.sourceDetached).toBe(true);
    expect(evidence.data.bragId).toBeUndefined();
  });
  it('persists exactly five source-referenced bullets for a fully completed UTC week',async()=>{
    const source=randomUUID();
    const records=await save('brag',{title:'Synthetic weekly evidence',description:'Recorded synthetic work, without invented metrics.',date:'2026-03-16',sourceType:'manual',sourceId:source,evidenceUrl:'',evidenceLabel:'Synthetic fixture'});
    const brag=records.find((row:{kind:string;data:{sourceId?:string}})=>row.kind==='brag'&&row.data.sourceId===source);
    remote.setModelReply(JSON.stringify({weekOf:'2026-03-16',title:'Synthetic weekly impact',bullets:Array.from({length:5},(_,index)=>({text:`Synthetic evidence-backed bullet ${index+1}.`,sourceIds:[brag.id]}))}));
    const runId=randomUUID();
    expect((await owner.request('/api/v1/jobs','POST',{runId,threadId:randomUUID(),providerId,prompt:'Draft the completed synthetic week.',connectorIds:[],workflow:'weekly-impact',career:{weekOf:'2026-03-16',sourceIds:[]}})).status).toBe(202);
    await expect.poll(async()=>(await(await owner.request(`/api/v1/jobs/${runId}`)).json()).value.status,{timeout:10_000}).toBe('completed');
    const weekly=(await state()).find((row:{kind:string})=>row.kind==='weekly');
    expect(weekly.data.bullets).toHaveLength(5);expect(weekly.data.bullets.every((bullet:{sourceIds:string[]})=>bullet.sourceIds.includes(brag.id))).toBe(true);
    remote.setModelReply(undefined);
  });
});
