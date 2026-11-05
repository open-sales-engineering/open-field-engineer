import {afterEach,beforeEach,describe,expect,it} from 'vitest';
import {createServer} from 'node:http';
import {testServer,TestClient} from '../support/server';
import {mcpFixture} from '../support/mcp';
import {randomUUID} from 'node:crypto';

describe('configurable release feeds',()=>{
  let server:Awaited<ReturnType<typeof testServer>>;
  let client:TestClient;
  let feed:ReturnType<typeof createServer>;
  let url:string;
  let body:string;
  beforeEach(async()=>{
    body=JSON.stringify({version:'https://jsonfeed.org/version/1.1',items:[{id:'release-1',title:'Synthetic public preview',url:'https://example.test/releases/one',summary:'A synthetic capability.'}]});
    feed=createServer((_request,response)=>{response.setHeader('Content-Type','application/json');response.end(body);});
    await new Promise<void>((resolve)=>feed.listen(0,'127.0.0.1',resolve));
    const address=feed.address();if(!address||typeof address==='string')throw new Error('Feed fixture did not bind.');
    url=`http://127.0.0.1:${address.port}/feed`;
    server=await testServer();client=new TestClient(server.origin);await client.login();
  });
  afterEach(async()=>{feed.closeAllConnections();await new Promise<void>((resolve)=>feed.close(()=>resolve()));await server.close();});
  async function source(format='json-feed'){
    const response=await client.request('/api/v1/releases/sources','POST',{name:'Synthetic release feed',url,format,enabled:true});
    expect(response.status).toBe(201);return(await response.json()).value.sources[0].id as string;
  }
  it('deduplicates observed releases and preserves reviewed metadata on refresh',async()=>{
    const id=await source();
    const refresh=async()=>(await(await client.request(`/api/v1/releases/sources/${id}/refreshes`,'POST')).json()).value;
    const first=await refresh();expect(first.releases).toHaveLength(1);expect(first.releases[0].stage).toBe('public-preview');
    const releaseId=first.releases[0].id;
    expect((await client.request(`/api/v1/releases/${releaseId}`,'PATCH',{favorite:true,owner:'Synthetic owner',contactUrl:'https://example.test/contact',notes:'Reviewed relevance.'})).status).toBe(200);
    body=JSON.stringify({items:[{id:'release-1',title:'Synthetic capability is now generally available',url:'https://example.test/releases/one',summary:'General availability.'}]});
    const updated=await refresh();
    expect(updated.releases).toHaveLength(1);expect(updated.releases[0]).toMatchObject({id:releaseId,stage:'ga',favorite:true,notes:'Reviewed relevance.'});
  });
  it.each([
    ['RSS','<rss version="2.0"><channel><title>Synthetic</title><item><guid>rss-1</guid><title>Synthetic deprecation</title><link>https://example.test/releases/rss</link><description>Retiring a synthetic feature.</description><pubDate>Mon, 23 Mar 2026 10:00:00 GMT</pubDate></item></channel></rss>','deprecation'],
    ['Atom','<feed xmlns="http://www.w3.org/2005/Atom"><entry><id>atom-1</id><title>Synthetic private preview</title><link rel="alternate" href="https://example.test/releases/atom"/><summary>Test-only release.</summary><updated>2026-03-23T10:00:00Z</updated></entry></feed>','private-preview'],
  ])('reads bounded %s feeds without vendor defaults',async(_name,xml,stage)=>{
    body=xml;const id=await source('rss-atom');
    const response=await client.request(`/api/v1/releases/sources/${id}/refreshes`,'POST');
    expect(response.status).toBe(200);const value=(await response.json()).value;
    expect(value.releases).toHaveLength(1);expect(value.releases[0].stage).toBe(stage);
  });
  it('rejects malformed or oversized feeds without partial persistence',async()=>{
    const id=await source('rss-atom');body='<rss><broken>';
    expect((await client.request(`/api/v1/releases/sources/${id}/refreshes`,'POST')).status).toBe(502);
    body='x'.repeat(2_000_001);
    expect((await client.request(`/api/v1/releases/sources/${id}/refreshes`,'POST')).status).toBe(413);
    expect((await(await client.request('/api/v1/releases')).json()).value.releases).toEqual([]);
  });
  it('versions metadata, measures actual date movement and preserves Clear suppression after cache reset',async()=>{
    const id=await source();let state=(await(await client.request(`/api/v1/releases/sources/${id}/refreshes`,'POST')).json()).value;
    let release=state.releases[0];
    for(const date of['2026-11-10','2026-11-17','2026-11-24']){
      const result=await client.request(`/api/v1/releases/${release.id}`,'PATCH',{favorite:false,owner:'Synthetic observed owner',contactUrl:'https://example.test/public',notes:'Recorded metadata.',plannedShipDate:date,expectedVersion:release.version});
      expect(result.status).toBe(200);release=(await result.json()).value.releases[0];
    }
    expect(release.shipMoves).toBe(2);expect(release.confidence).toBe('low');
    expect((await client.request(`/api/v1/releases/${release.id}`,'PATCH',{favorite:true,owner:'',contactUrl:'',notes:'',expectedVersion:1})).status).toBe(409);
    expect((await client.request(`/api/v1/releases/${release.id}/discovery-clear`,'POST',{expectedVersion:release.version,confirm:true})).status).toBe(200);
    await client.request(`/api/v1/releases/sources/${id}/cache-clear`,'POST',{confirm:true});
    state=(await(await client.request(`/api/v1/releases/sources/${id}/refreshes`,'POST')).json()).value;
    expect(state.releases[0].discoverySuppressed).toBe(true);
    expect((await client.request(`/api/v1/releases/${state.releases[0].id}/discovery-enable`,'POST',{expectedVersion:state.releases[0].version,confirm:true})).status).toBe(200);
  });
  it('caches a complete source-quoted value batch and invalidates it when feed evidence changes',async()=>{
    const model=await mcpFixture();
    try{
      const providerId=randomUUID();await client.request(`/api/v1/providers/${providerId}`,'PUT',{config:{id:providerId,label:'Synthetic release model',kind:'compatible',baseUrl:`${model.url}/v1`,model:'fixture-model',keyMode:'none'}});
      const id=await source();const release=(await(await client.request(`/api/v1/releases/sources/${id}/refreshes`,'POST')).json()).value.releases[0];
      model.setModelReply(JSON.stringify({summaries:[{id:release.id,text:'A source-grounded synthetic value draft.',quote:'A synthetic capability.'}]}));
      const runId=randomUUID();expect((await client.request('/api/v1/jobs','POST',{runId,threadId:randomUUID(),providerId,prompt:'Draft synthetic release value.',connectorIds:[],workflow:'release-summarize',release:{releaseIds:[release.id]}})).status).toBe(202);
      await expect.poll(async()=>(await(await client.request(`/api/v1/jobs/${runId}`)).json()).value.status,{timeout:10_000}).toBe('completed');
      expect((await(await client.request('/api/v1/releases')).json()).value.releases[0].valueSummary.text).toBe('A source-grounded synthetic value draft.');
      body=JSON.stringify({items:[{id:'release-1',title:'Changed synthetic release',url:'https://example.test/releases/one',summary:'Changed source evidence.'}]});
      expect((await(await client.request(`/api/v1/releases/sources/${id}/refreshes`,'POST')).json()).value.releases[0].valueSummary).toBeUndefined();
    }finally{await model.close();}
  });
});
