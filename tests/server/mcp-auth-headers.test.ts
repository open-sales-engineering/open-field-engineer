import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {createServer,type IncomingHttpHeaders} from 'node:http';
import {randomUUID} from 'node:crypto';
import {testRepository,testServer,TestClient} from '../support/server';

// A synthetic MCP server that authenticates with a bare key in its own header plus a second secret header.
async function headerFixture(){
  const seen:IncomingHttpHeaders[]=[];
  const server=createServer((request,response)=>{
    void(async()=>{
      const chunks:Buffer[]=[];for await(const chunk of request)chunks.push(Buffer.from(chunk));
      seen.push(request.headers);response.setHeader('Content-Type','application/json');
      if(request.headers['x-api-key']!=='synthetic-primary-key'||request.headers['x-second-key']!=='synthetic-second-key'||request.headers['x-workspace-id']!=='synthetic-workspace'){response.statusCode=401;return response.end('{}');}
      if(request.method!=='POST'){response.statusCode=405;return response.end();}
      const rpc=JSON.parse(Buffer.concat(chunks).toString('utf8')) as {id?:number|string;method:string;params?:{protocolVersion?:string}};
      if(rpc.id===undefined){response.statusCode=204;return response.end();}
      const result=rpc.method==='initialize'?{protocolVersion:rpc.params?.protocolVersion,capabilities:{tools:{}},serverInfo:{name:'synthetic-header-mcp',version:'1.0.0'}}
        :{tools:[{name:'fixture_read',description:'Read synthetic header-protected evidence.',inputSchema:{type:'object',properties:{}},annotations:{readOnlyHint:true}}]};
      response.end(JSON.stringify({jsonrpc:'2.0',id:rpc.id,result}));
    })().catch(()=>{response.statusCode=500;response.end();});
  });
  await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  const address=server.address();if(!address||typeof address==='string')throw new Error('Fixture port missing');
  return{url:`http://127.0.0.1:${address.port}`,seen,async close(){server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));}};
}

describe('configurable MCP token and header authentication',()=>{
  let server:Awaited<ReturnType<typeof testServer>>;let client:TestClient;let remote:Awaited<ReturnType<typeof headerFixture>>;
  const id=randomUUID();
  const config=(overrides:Record<string,unknown>={})=>({id,label:'Synthetic header connector',kind:'mcp',authMode:'token',keyMode:'stored',url:`${remote.url}/mcp`,enabled:false,allowedTools:[],
    auth:{tokenHeader:'X-Api-Key',tokenScheme:'',headers:{'X-Workspace-Id':'synthetic-workspace'},secretHeaders:['X-Second-Key']},...overrides});
  const save=(body:Record<string,unknown>)=>client.request(`/api/v1/connectors/${id}`,'PUT',body);
  const discover=()=>client.request(`/api/v1/connectors/${id}/discoveries`,'POST');
  const state=async()=>(await(await client.request('/api/v1/state')).json()).value;
  beforeAll(async()=>{remote=await headerFixture();server=await testServer();client=new TestClient(server.origin);await client.login();},30_000);
  afterAll(async()=>{await remote.close();await server.close();});

  it('sends the token in its configured header with additional plain and secret headers',async()=>{
    const missing=await save({config:config(),apiKey:'synthetic-primary-key'});
    expect(missing.status).toBe(400);expect((await missing.json()).error.code).toBe('OFE_KEY_MISSING');
    expect((await save({config:config(),apiKey:'synthetic-primary-key',secretHeaders:{'X-Second-Key':'synthetic-second-key'}})).status).toBe(200);
    const tools=await discover();expect(tools.status).toBe(200);
    expect((await tools.json()).value.map((tool:{name:string})=>tool.name)).toEqual(['fixture_read']);
    expect(remote.seen.at(-1)).toMatchObject({'x-api-key':'synthetic-primary-key','x-second-key':'synthetic-second-key','x-workspace-id':'synthetic-workspace'});
    expect(remote.seen.every(headers=>headers.authorization===undefined)).toBe(true);
    const saved=await state();
    expect(JSON.stringify(saved)).not.toContain('synthetic-second-key');expect(JSON.stringify(saved)).not.toContain('synthetic-primary-key');
    expect(saved.connectors.find((item:{id:string})=>item.id===id)).toMatchObject({hasKey:true,storedSecretHeaders:['X-Second-Key']});
  });
  it('keeps stored secret values across unrelated edits and requires them again for a new target',async()=>{
    expect((await save({config:config({label:'Synthetic renamed header connector'})})).status).toBe(200);
    expect((await discover()).status).toBe(200);
    const moved=await save({config:config({url:`${remote.url}/other`})});
    expect(moved.status).toBe(400);expect((await moved.json()).error.code).toBe('OFE_KEY_MISSING');
    expect((await save({config:config(),secretHeaders:{'X-Unlisted':'synthetic-unlisted'}})).status).toBe(400);
    const repo=await testRepository(server,client);
    expect(JSON.parse(await repo.secret(id,'auth-headers')??'{}')).toEqual({'X-Second-Key':'synthetic-second-key'});
  });
  it('uses a bearer token by default and reports rejected credentials',async()=>{
    expect((await save({config:config({auth:undefined}),apiKey:'synthetic-primary-key'})).status).toBe(200);
    const rejected=await discover();expect(rejected.status).toBe(400);expect((await rejected.json()).error.code).toBe('OFE_MCP_AUTH');
    expect(remote.seen.at(-1)).toMatchObject({authorization:'Bearer synthetic-primary-key'});
    expect(remote.seen.at(-1)?.['x-second-key']).toBeUndefined();
    const repo=await testRepository(server,client);
    expect(await repo.secret(id,'auth-headers')).toBeUndefined();
  });
  it('rejects managed, duplicated and plain-text credential headers',async()=>{
    for(const auth of[
      {headers:{Host:'attacker.example.test'}},{headers:{Authorization:'Bearer synthetic-plain'}},{headers:{'Mcp-Session-Id':'synthetic'}},{headers:{'X-Line':'synthetic\r\nX-Injected: 1'}},
      {tokenHeader:'X-Api-Key',secretHeaders:['x-api-key']},{secretHeaders:['Cookie']},{tokenScheme:'Bearer token'},
    ])expect((await save({config:config({auth}),apiKey:'synthetic-primary-key'})).status,JSON.stringify(auth)).toBe(400);
    expect((await save({config:config({authMode:'none',keyMode:'none',auth:{tokenHeader:'X-Api-Key'}})})).status).toBe(400);
  });
});
