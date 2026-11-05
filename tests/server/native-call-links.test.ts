import {afterEach,beforeEach,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {testServer,TestClient} from '../support/server';

describe('native call source version admission through the existing authenticated API',()=>{
  let server:Awaited<ReturnType<typeof testServer>>,client:TestClient,call:{id:string;updatedAt:string};
  beforeEach(async()=>{
    server=await testServer();client=new TestClient(server.origin);await client.login();const accountId=randomUUID(),id=randomUUID();
    await client.request('/api/v1/workspace/mutations','POST',{type:'save-account',id:accountId,name:'Synthetic native account',industry:'Synthetic',website:'',notes:''});
    const saved=await client.request('/api/v1/workspace/mutations','POST',{type:'save-engagement',id,accountId,title:'Synthetic native call',kind:'discovery',date:'2026-01-05',notes:''});call=(await saved.json()).value.workspace.engagements.find((row:{id:string})=>row.id===id);
  });
  afterEach(async()=>{await server.close();});
  it('reads only a current authorized call and refuses stale native transcript sharing without importing content',async()=>{
    expect((await client.request(`/api/v1/calls/${call.id}`)).status).toBe(200);expect((await client.request(`/api/v1/calls/${randomUUID()}`)).status).toBe(404);
    const response=await client.request(`/api/v1/calls/${call.id}/transcripts`,'POST',{content:'Synthetic exact local transcript',sourceType:'upload',sourceRef:'synthetic-transcript.txt',expectedCallUpdatedAt:'2020-01-01T00:00:00.000Z'});
    expect(response.status).toBe(409);expect((await(await client.request(`/api/v1/calls/${call.id}/transcripts`)).json()).value).toEqual([]);
  });
  it('retains exact uploaded provenance and content deduplication under the original call version',async()=>{
    const input={content:'Synthetic exact local transcript',sourceType:'upload',sourceRef:'synthetic-transcript.txt',expectedCallUpdatedAt:call.updatedAt};
    for(let n=0;n<2;n++){const response=await client.request(`/api/v1/calls/${call.id}/transcripts`,'POST',input);expect(response.status).toBe(201);const sources=(await response.json()).value;expect(sources).toHaveLength(1);expect(sources[0]).toMatchObject({callId:call.id,sourceType:'upload',sourceRef:'synthetic-transcript.txt',content:input.content});}
  });
});
