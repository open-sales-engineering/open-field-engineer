import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {createServer} from 'node:http';
import {randomUUID} from 'node:crypto';
import {connectorConfigSchema} from '@ofe/contracts';
import {McpOAuthProvider} from '../../apps/server/src/mcp-oauth';
import {testRepository,testServer,TestClient} from '../support/server';

async function authorizationFixture(){
  const registrations:Record<string,unknown>[]=[];const tokenRequests:URLSearchParams[]=[];
  let registration=true;let methods=['client_secret_basic','client_secret_post','none'];
  const server=createServer((request,response)=>{
    void(async()=>{
      const origin=`http://127.0.0.1:${(server.address() as {port:number}).port}`;
      const chunks:Buffer[]=[];for await(const chunk of request)chunks.push(Buffer.from(chunk));
      const body=Buffer.concat(chunks).toString('utf8');
      const path=new URL(request.url??'/',origin).pathname;
      response.setHeader('Content-Type','application/json');
      if(path.startsWith('/.well-known/oauth-protected-resource'))return response.end(JSON.stringify({resource:`${origin}/mcp`,authorization_servers:[origin]}));
      if(path==='/.well-known/oauth-authorization-server')return response.end(JSON.stringify({
        issuer:origin,authorization_endpoint:`${origin}/authorize`,token_endpoint:`${origin}/token`,...(registration?{registration_endpoint:`${origin}/register`}:{}),
        response_types_supported:['code'],grant_types_supported:['authorization_code','refresh_token'],code_challenge_methods_supported:['S256'],token_endpoint_auth_methods_supported:methods,
      }));
      if(path==='/register'&&request.method==='POST'){
        const metadata=JSON.parse(body) as Record<string,unknown>;registrations.push(metadata);
        response.statusCode=201;return response.end(JSON.stringify({...metadata,client_id:`synthetic-registered-client-${registrations.length}`,...(metadata.token_endpoint_auth_method==='none'?{}:{client_secret:'synthetic-registered-secret'})}));
      }
      if(path==='/token'&&request.method==='POST'){
        tokenRequests.push(new URLSearchParams(body));
        return response.end(JSON.stringify({access_token:'synthetic-access-token',token_type:'Bearer',refresh_token:'synthetic-refresh-token',expires_in:3600}));
      }
      response.statusCode=404;response.end('{}');
    })().catch(()=>{response.statusCode=500;response.end();});
  });
  await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  const address=server.address();if(!address||typeof address==='string')throw new Error('Fixture port missing');
  return{
    url:`http://127.0.0.1:${address.port}`,registrations,tokenRequests,
    setRegistration(value:boolean){registration=value;},setMethods(value:string[]){methods=value;},
    async close(){server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));},
  };
}

describe('MCP OAuth with automatic client registration',()=>{
  let server:Awaited<ReturnType<typeof testServer>>;let client:TestClient;let remote:Awaited<ReturnType<typeof authorizationFixture>>;
  const connector=(id:string,oauth:Record<string,unknown>={registration:'dynamic',scopes:['synthetic.read']})=>({id,label:'Synthetic directory connector',kind:'mcp',authMode:'oauth',oauth,url:`${remote.url}/mcp`,keyMode:'none',enabled:false,allowedTools:[]});
  const save=(id:string,oauth?:Record<string,unknown>)=>client.request(`/api/v1/connectors/${id}`,'PUT',{config:connector(id,oauth)});
  const authorize=(id:string)=>client.request(`/api/v1/connectors/${id}/authorizations`,'POST');
  beforeAll(async()=>{remote=await authorizationFixture();server=await testServer();client=new TestClient(server.origin);await client.login();},30_000);
  afterAll(async()=>{await remote.close();await server.close();});

  it('registers one public client, signs in with PKCE and reuses the registration',async()=>{
    const id=randomUUID();expect((await save(id)).status).toBe(200);
    const started=await authorize(id);expect(started.status).toBe(200);
    const url=new URL((await started.json()).value.url);
    expect(remote.registrations).toHaveLength(1);
    expect(remote.registrations[0]).toMatchObject({client_name:'Open Field Engineer',redirect_uris:[`${server.origin}/api/v1/mcp/oauth/callback`],token_endpoint_auth_method:'none',scope:'synthetic.read'});
    expect(`${url.origin}${url.pathname}`).toBe(`${remote.url}/authorize`);
    expect([url.searchParams.get('client_id'),url.searchParams.get('code_challenge_method'),url.searchParams.get('redirect_uri'),url.searchParams.get('scope')]).toEqual(['synthetic-registered-client-1','S256',`${server.origin}/api/v1/mcp/oauth/callback`,'synthetic.read']);
    const callback=await client.request(`/api/v1/mcp/oauth/callback?state=${url.searchParams.get('state')}&code=synthetic-code`);
    expect(callback.status).toBe(303);
    expect(remote.tokenRequests).toHaveLength(1);
    expect([remote.tokenRequests[0]?.get('client_id'),remote.tokenRequests[0]?.get('code'),Boolean(remote.tokenRequests[0]?.get('code_verifier'))]).toEqual(['synthetic-registered-client-1','synthetic-code',true]);
    expect((await client.request(`/api/v1/mcp/oauth/callback?state=${url.searchParams.get('state')}&code=synthetic-code`)).status).toBe(400);
    await authorize(id);
    expect(remote.registrations).toHaveLength(1);
    const repo=await testRepository(server,client);
    expect(JSON.parse(await repo.secret(id,'oauth-tokens')??'{}')).toMatchObject({access_token:'synthetic-access-token',refresh_token:'synthetic-refresh-token'});
    const saved=JSON.stringify((await (await client.request('/api/v1/state')).json()));
    expect(saved).not.toContain('synthetic-access-token');expect(saved).not.toContain('synthetic-registered-client-1');
  });
  it('falls back to a confidential client when the server refuses public clients',async()=>{
    remote.setMethods(['client_secret_basic','client_secret_post']);
    const id=randomUUID();await save(id);
    expect((await authorize(id)).status).toBe(200);
    expect(remote.registrations.at(-1)?.token_endpoint_auth_method).toBe('client_secret_post');
    remote.setMethods(['client_secret_basic','client_secret_post','none']);
  });
  it('never registers or follows a changed authorization server from a background job',async()=>{
    const repo=await testRepository(server,client);
    const unconnected=connectorConfigSchema.parse(connector(randomUUID()));
    const count=remote.registrations.length;
    const state={authorizationServerUrl:remote.url,authorizationServerMetadata:undefined};
    await expect(new McpOAuthProvider(unconnected,repo).saveDiscoveryState(state)).rejects.toMatchObject({code:'OFE_OAUTH_REQUIRED'});
    await expect(new McpOAuthProvider(unconnected,repo).saveClientInformation({client_id:'synthetic-background-client'})).rejects.toMatchObject({code:'OFE_OAUTH_REQUIRED'});
    const id=randomUUID();await save(id);expect((await authorize(id)).status).toBe(200);
    const connected=connectorConfigSchema.parse(connector(id));
    await expect(new McpOAuthProvider(connected,repo).saveDiscoveryState(state)).resolves.toBeUndefined();
    await expect(new McpOAuthProvider(connected,repo).saveDiscoveryState({...state,authorizationServerUrl:'http://127.0.0.1:9/moved'})).rejects.toMatchObject({code:'OFE_OAUTH_ISSUER'});
    expect(remote.registrations).toHaveLength(count+1);
  });
  it('explains the alternatives when a server offers no automatic registration',async()=>{
    remote.setRegistration(false);
    const id=randomUUID();await save(id);
    const refused=await authorize(id);expect(refused.status).toBe(502);
    const error=(await refused.json()).error;
    expect(error.code).toBe('OFE_OAUTH_CONNECT');expect(error.message).toContain('registered OAuth client');
    const registered=randomUUID();expect((await save(registered,{clientId:'synthetic-preregistered',issuer:remote.url,scopes:[]})).status).toBe(200);
    const started=await authorize(registered);expect(started.status).toBe(200);
    expect(new URL((await started.json()).value.url).searchParams.get('client_id')).toBe('synthetic-preregistered');
    remote.setRegistration(true);
  });
  it('rejects ambiguous OAuth client configuration',async()=>{
    expect((await save(randomUUID(),{registration:'dynamic',clientId:'synthetic-client',scopes:[]})).status).toBe(400);
    expect((await save(randomUUID(),{scopes:[]})).status).toBe(400);
  });
});
