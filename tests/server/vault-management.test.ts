import {beforeEach,afterEach,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {testServer,TestClient,testRepository} from '../support/server';

describe('server-owned Vault archive, binding and source deletion',()=>{
  let server:Awaited<ReturnType<typeof testServer>>,client:TestClient;
  const accountId=randomUUID(),callId=randomUUID();
  beforeEach(async()=>{
    server=await testServer();client=new TestClient(server.origin);await client.login();
    await client.request('/api/v1/workspace/mutations','POST',{type:'save-account',id:accountId,name:'Synthetic vault customer',industry:'',website:'',notes:''});
    await client.request('/api/v1/workspace/mutations','POST',{type:'save-engagement',id:callId,accountId,title:'Synthetic vault call',kind:'demo',date:'2026-11-03',notes:''});
  });
  afterEach(async()=>{await server.close();});
  it('matches only exact call-ID filenames, preserves prep links and suppresses retained deleted files',async()=>{
    const repo=await testRepository(server,client),root=join(repo.config.dataDirectory,'workspaces',client.workspaceId,'vault');
    await mkdir(join(root,'call-notes'),{recursive:true});const path=join(root,'call-notes',`${callId}.md`);await writeFile(path,'Synthetic notes from the observed customer call.','utf8');
    const synced=(await(await client.request('/api/v1/vault/syncs','POST')).json()).value;const note=synced.find((doc:{kind:string})=>doc.kind==='call-notes');
    expect(note.accountId).toBe(accountId);let call=(await repo.snapshot()).engagements[0]!;expect(call.notesDocumentId).toBe(note.id);
    const prep=(await(await client.request('/api/v1/documents','POST',{accountId,title:'Synthetic prep',path:'prep/synthetic.md',kind:'call-prep',content:'Saved synthetic preparation.'})).json()).value;
    expect((await client.request(`/api/v1/documents/${prep.id}/call-links`,'POST',{expectedVersion:prep.version,callId,expectedCallUpdatedAt:call.updatedAt,kind:'preparation'})).status).toBe(200);
    call=(await repo.snapshot()).engagements[0]!;expect(call.notesDocumentId).toBe(note.id);expect(call.prepDocumentId).toBe(prep.id);
    const archived=(await(await client.request(`/api/v1/documents/${note.id}/archive`,'PATCH',{expectedVersion:note.version,archived:true})).json()).value.find((doc:{id:string})=>doc.id===note.id);expect(archived.archived).toBe(true);
    expect((await client.request(`/api/v1/documents/${note.id}`,'DELETE',{expectedVersion:archived.version,confirm:true})).status).toBe(200);
    call=(await repo.snapshot()).engagements[0]!;expect(call.notesDocumentId).toBeUndefined();expect(call.prepDocumentId).toBe(prep.id);
    expect(await readFile(path,'utf8')).toContain('Synthetic notes');
    expect((await(await client.request('/api/v1/vault/syncs','POST')).json()).value.some((doc:{id:string})=>doc.id===note.id)).toBe(false);
  });
  it('creates a persistent background folder scan without a model or arbitrary filesystem bridge',async()=>{
    expect((await client.request('/api/v1/vault/background-sync','POST',{enabled:true})).status).toBe(200);
    await server.application.scheduler.tick();
    const jobs=(await(await client.request('/api/v1/jobs')).json()).value;
    const scan=jobs.find((job:{kind:string})=>job.kind==='vault-sync');expect(scan).toBeDefined();
    await expect.poll(async()=>(await(await client.request(`/api/v1/jobs/${scan.id}`)).json()).value.status,{timeout:10_000}).toBe('completed');
    expect(scan.request.providerId).toBeUndefined();expect(scan.request.connectorIds).toEqual([]);
  });
});
