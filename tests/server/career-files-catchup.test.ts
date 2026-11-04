import {beforeEach,afterEach,describe,expect,it} from 'vitest';
import {randomUUID,createHash} from 'node:crypto';
import {writeFile,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {testServer,TestClient,testRepository} from '../support/server';
import {mcpFixture} from '../support/mcp';

describe('private Career file history and bounded weekly catch-up',()=>{
  let server:Awaited<ReturnType<typeof testServer>>,remote:Awaited<ReturnType<typeof mcpFixture>>,client:TestClient;
  beforeEach(async()=>{server=await testServer();remote=await mcpFixture();client=new TestClient(server.origin);await client.login();});
  afterEach(async()=>{await remote.close();await server.close();});
  async function brag(){
    const result=await client.request('/api/v1/career/records','POST',{kind:'brag',data:{title:'Synthetic private impact',description:'Committed synthetic outcome.',date:'2026-03-16',sourceType:'manual',sourceId:randomUUID(),evidenceUrl:'',evidenceLabel:'Synthetic evidence'}});
    expect(result.status).toBe(201);return(await result.json()).value.records.find((record:{kind:string})=>record.kind==='brag');
  }
  it('preserves external writes and rejects stale file recovery while retaining committed facts',async()=>{
    const record=await brag(),repo=await testRepository(server,client);
    const path=join(repo.config.dataDirectory,'workspaces',client.workspaceId,'private',repo.principal.user.id,'career','impact-ledger.md');
    expect(await readFile(path,'utf8')).toContain('Committed synthetic outcome.');
    await writeFile(path,'Distinct synthetic external ledger content.','utf8');
    const changed=await client.request('/api/v1/career/records','POST',{id:record.id,kind:'brag',expectedVersion:record.version,data:{...record.data,description:'Newer committed synthetic impact.'}});
    expect(changed.status).toBe(201);expect((await changed.json()).value.files.find((file:{path:string})=>file.path==='impact-ledger.md').status).toBe('conflict');
    const history=(await(await client.request('/api/v1/career/file-history')).json()).value;expect(history.some((version:{content:string})=>version.content==='Distinct synthetic external ledger content.')).toBe(true);
    let file=(await(await client.request('/api/v1/career/files')).json()).value.find((file:{path:string})=>file.path==='impact-ledger.md');
    const priorHash=file.diskHash;await writeFile(path,'Newer distinct synthetic external write.','utf8');
    expect((await client.request('/api/v1/career/file-recovery','POST',{path:file.path,expectedVersion:file.version,expectedDiskHash:priorHash,action:'project-records'})).status).toBe(409);
    file=(await(await client.request('/api/v1/career/files')).json()).value.find((file:{path:string})=>file.path==='impact-ledger.md');
    expect(file.diskHash).toBe(createHash('sha256').update('Newer distinct synthetic external write.').digest('hex'));
    expect((await client.request('/api/v1/career/file-recovery','POST',{path:file.path,expectedVersion:file.version,expectedDiskHash:file.diskHash,action:'project-records'})).status).toBe(200);
    expect(await readFile(path,'utf8')).toContain('Newer committed synthetic impact.');
    const invitation=(await(await client.request('/api/v1/invitations','POST',{email:'peer@example.test',role:'admin'})).json()).value;const peer=new TestClient(server.origin);await peer.acceptInvitation(new URL(invitation.url).searchParams.get('invite')!,'Synthetic peer');
    expect((await(await peer.request('/api/v1/career/files')).json()).value).toEqual([]);expect((await(await peer.request('/api/v1/career/file-history')).json()).value).toEqual([]);
  });
  it('coalesces fixed completed weeks, stops after a cited artifact and projects private weekly Markdown',async()=>{
    const record=await brag(),providerId=randomUUID();
    await client.request(`/api/v1/providers/${providerId}`,'PUT',{config:{id:providerId,label:'Synthetic catch-up model',kind:'compatible',baseUrl:`${remote.url}/v1`,model:'fixture-model',keyMode:'none'}});
    remote.setModelReply(JSON.stringify({weekOf:'2026-03-16',title:'Synthetic weekly artifact',bullets:Array.from({length:5},(_,index)=>({text:`Source-cited synthetic outcome ${index+1}.`,sourceIds:[record.id]}))}));
    const request={fromWeek:'2026-03-16',timezone:'UTC',providerId};
    expect((await client.request('/api/v1/career/weekly-catch-up','POST',request)).status).toBe(202);await client.request('/api/v1/career/weekly-catch-up','POST',request);
    expect((await(await client.request('/api/v1/career/weekly-queue')).json()).value).toHaveLength(1);
    await server.application.scheduler.tick();
    await expect.poll(async()=>(await(await client.request('/api/v1/career')).json()).value.records.some((row:{kind:string})=>row.kind==='weekly'),{timeout:10_000}).toBe(true);
    await expect.poll(async()=>(await(await client.request('/api/v1/career/files')).json()).value.some((file:{path:string;status:string})=>file.path==='weekly/2026-03-16.md'&&file.status==='ready'),{timeout:10_000}).toBe(true);
    const queue=(await(await client.request('/api/v1/career/weekly-queue')).json()).value;expect(queue[0].enabled).toBe(false);expect(queue[0].attempts).toBe(1);
    expect(remote.modelRequests).toHaveLength(1);await server.application.scheduler.tick();expect(remote.modelRequests).toHaveLength(1);
  });
  it('caps failed private catch-up attempts and requires an explicit retry',async()=>{
    await brag();const providerId=randomUUID();
    await client.request(`/api/v1/providers/${providerId}`,'PUT',{config:{id:providerId,label:'Synthetic failing catch-up model',kind:'compatible',baseUrl:`${remote.url}/v1`,model:'fixture-model',keyMode:'none'}});
    remote.setModelReply('Invalid synthetic weekly output.');
    const request={fromWeek:'2026-03-16',timezone:'UTC',providerId};
    await client.request('/api/v1/career/weekly-catch-up','POST',request);
    const schedule=(await(await client.request('/api/v1/career/weekly-queue')).json()).value[0];
    for(let attempt=0;attempt<3;attempt++){
      const response=await client.request(`/api/v1/schedules/${schedule.id}/runs`,'POST');expect(response.status).toBe(202);const job=(await response.json()).value;
      await expect.poll(async()=>(await(await client.request(`/api/v1/jobs/${job.id}`)).json()).value.status,{timeout:10_000}).toBe('failed');
    }
    expect((await client.request(`/api/v1/schedules/${schedule.id}/runs`,'POST')).status).toBe(409);expect(remote.modelRequests).toHaveLength(3);
    const blocked=(await(await client.request('/api/v1/career/weekly-catch-up','POST',request)).json()).value;expect(blocked.queuedWeeks).toEqual([]);expect(blocked.remainingWeeks).toEqual(['2026-03-16']);
    expect((await client.request('/api/v1/career/weekly-catch-up','POST',{...request,retryFailed:true})).status).toBe(202);
    expect((await(await client.request('/api/v1/career/weekly-queue')).json()).value[0].attempts).toBe(0);
  });
});
