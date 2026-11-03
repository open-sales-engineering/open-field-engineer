import {beforeAll,afterAll,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {readFile,writeFile,mkdir,symlink} from 'node:fs/promises';
import {testServer,TestClient} from '../support/server';
import {mcpFixture} from '../support/mcp';

describe('call transcript extraction and authorized workspace Note Vault',()=>{
  let server:Awaited<ReturnType<typeof testServer>>;let remote:Awaited<ReturnType<typeof mcpFixture>>;let client:TestClient;
  const accountId=randomUUID();const callId=randomUUID();const providerId=randomUUID();
  const quote='Please send the technical evaluation plan and confirm the next workshop.';
  let transcriptId:string;
  beforeAll(async()=>{
    server=await testServer();remote=await mcpFixture();client=new TestClient(server.origin);await client.login();
    expect((await client.request('/api/v1/workspace/mutations','POST',{type:'save-account',id:accountId,name:'Synthetic transcript account',industry:'',website:'',notes:'Saved CRM context for the synthetic account.'})).status).toBe(200);
    expect((await client.request('/api/v1/workspace/mutations','POST',{type:'save-engagement',id:callId,accountId,title:'Synthetic technical call',kind:'evaluation',date:'2026-01-05',notes:''})).status).toBe(200);
    await client.request(`/api/v1/providers/${providerId}`,'PUT',{config:{id:providerId,label:'Transcript fixture',kind:'compatible',baseUrl:`${remote.url}/v1`,model:'fixture-model',keyMode:'none'}});
  },30_000);
  afterAll(async()=>{await remote.close();await server.close();});
  async function run(workflow:'call-prep'|'followup-extract'|'feedback-extract'){
    const runId=randomUUID();
    const response=await client.request('/api/v1/jobs','POST',{runId,threadId:randomUUID(),accountId,providerId,prompt:'Process the synthetic call evidence.',connectorIds:[],workflow,call:{callId,transcriptId}});
    expect(response.status).toBe(202);
    await expect.poll(async()=>(await(await client.request(`/api/v1/jobs/${runId}`)).json()).value.status,{timeout:10_000}).toMatch(/completed|failed/);
    return(await(await client.request(`/api/v1/jobs/${runId}`)).json()).value;
  }
  it('deduplicates transcript content and prevents cross-account reassignment',async()=>{
    const content=`Synthetic speaker: ${quote}\nCustomer: The product needs a configurable data retention setting.`;
    const first=await client.request(`/api/v1/calls/${callId}/transcripts`,'POST',{content,sourceType:'manual'});
    expect(first.status).toBe(201);transcriptId=(await first.json()).value[0].id;
    const duplicate=await client.request(`/api/v1/calls/${callId}/transcripts`,'POST',{content,sourceType:'upload',sourceRef:'fixture.txt'});
    expect((await duplicate.json()).value).toHaveLength(1);
    const other=randomUUID();await client.request('/api/v1/workspace/mutations','POST',{type:'save-account',id:other,name:'Another synthetic account',industry:'',website:'',notes:''});
    expect((await client.request('/api/v1/workspace/mutations','POST',{type:'save-engagement',id:callId,accountId:other,title:'Wrong binding',kind:'evaluation',date:'2026-01-05',notes:''})).status).toBe(409);
  });
  it('extracts exact-quote follow-ups once and tracks reviewed status/checklists',async()=>{
    remote.setModelReply(JSON.stringify({items:[{title:'Synthetic evaluation follow-up',body:'Draft technical evaluation plan.',channel:'email',sourceQuote:quote,tasks:[{title:'Prepare the plan'}]}]}));
    expect((await run('followup-extract')).status).toBe('completed');
    let rows=(await(await client.request('/api/v1/follow-ups')).json()).value;
    expect(rows).toHaveLength(1);expect(rows[0].sourceQuote).toBe(quote);expect(rows[0].status).toBe('pending');
    expect((await run('followup-extract')).status).toBe('completed');
    expect((await(await client.request('/api/v1/follow-ups')).json()).value).toHaveLength(1);
    const row=rows[0];rows=(await(await client.request(`/api/v1/follow-ups/${row.id}`,'PATCH',{title:row.title,body:'Reviewed synthetic draft',status:'sent',channel:'email',tasks:row.tasks.map((task:{id:string;title:string})=>({...task,done:true})),expectedVersion:row.version})).json()).value;
    expect(rows[0].status).toBe('sent');expect(rows[0].tasks[0].done).toBe(true);
    expect((await client.request(`/api/v1/follow-ups/${row.id}`,'PATCH',{title:row.title,body:'Stale',status:'pending',channel:'email',tasks:[],expectedVersion:row.version})).status).toBe(409);
  });
  it('rejects fabricated feedback quotes instead of ledgering an empty success',async()=>{
    remote.setModelReply(JSON.stringify({items:[{type:'feature-request',title:'Unverified item',detail:'Must not save',sourceQuote:'This sentence never appeared in the transcript.'}]}));
    expect((await run('feedback-extract')).status).toBe('failed');
    expect((await(await client.request('/api/v1/feedback')).json()).value).toEqual([]);
    remote.setModelReply(JSON.stringify({items:[{type:'feature-request',title:'Configurable retention',detail:'Synthetic requested control.',sourceQuote:'The product needs a configurable data retention setting.'}]}));
    expect((await run('feedback-extract')).status).toBe('completed');
    expect((await(await client.request('/api/v1/feedback')).json()).value[0].status).toBe('draft');
  });
  it('projects Markdown safely and refuses traversal, symlinks and external-write conflicts',async()=>{
    const saved=await client.request('/api/v1/documents','POST',{accountId,title:'Synthetic vault note',path:'knowledge/fixture.md',content:'# Synthetic knowledge',kind:'knowledge'});
    expect(saved.status).toBe(201);const doc=(await saved.json()).value;
    const root=join(server.application.config.dataDirectory,'workspaces',client.workspaceId,'vault');
    expect(await readFile(join(root,'knowledge/fixture.md'),'utf8')).toBe('# Synthetic knowledge');
    expect((await client.request('/api/v1/documents','POST',{title:'Bad path',path:'../private.md',content:'No',kind:'knowledge'})).status).toBe(400);
    await writeFile(join(root,'knowledge/fixture.md'),'# External fixture edit');
    expect((await client.request('/api/v1/documents','POST',{id:doc.id,expectedVersion:doc.version,accountId,title:doc.title,path:doc.path,content:'# Must not clobber',kind:'knowledge'})).status).toBe(409);
    const synced=await client.request('/api/v1/vault/syncs','POST');
    expect(synced.status).toBe(200);expect((await synced.json()).value.find((row:{id:string})=>row.id===doc.id).content).toBe('# External fixture edit');
    const outside=join(server.application.config.dataDirectory,'outside');await mkdir(outside);await symlink(outside,join(root,'linked'),'dir');
    expect((await client.request('/api/v1/documents','POST',{title:'Bad link',path:'linked/secret.md',content:'No',kind:'knowledge'})).status).toBe(403);
  });
  it('prepares from saved CRM/call evidence and attaches the projected briefing',async()=>{
    remote.setModelReply('# Synthetic briefing\n\nValidate the recorded evaluation goals and open questions.');
    const prepared=await run('call-prep');expect(prepared.status).toBe('completed');
    const state=(await(await client.request('/api/v1/state')).json()).value;
    expect(state.workspace.engagements.find((row:{id:string})=>row.id===callId).prepDocumentId).toBeTruthy();
    const docs=(await(await client.request('/api/v1/documents')).json()).value;
    expect(docs.some((row:{kind:string;projection:string})=>row.kind==='call-prep'&&row.projection==='ready')).toBe(true);
    expect(JSON.stringify(remote.modelRequests)).toContain('Saved CRM context for the synthetic account.');
  });
});
