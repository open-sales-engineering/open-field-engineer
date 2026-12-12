import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {createServer} from 'node:http';
import {randomUUID} from 'node:crypto';
import {connectorConfigSchema} from '@ofe/contracts';
import {McpOAuthProvider} from '../../apps/server/src/mcp-oauth';
import {testRepository,testServer,TestClient} from '../support/server';

// A synthetic loopback authorization server and protected MCP endpoint. Refresh tokens rotate, and
// presenting a superseded one ends the whole sign-in, as real authorization servers do.
async function authorizationFixture(){
  const registrations:Record<string,unknown>[]=[];const tokenRequests:{parameters:URLSearchParams;authorization:string|undefined}[]=[];
  let registration=true,methods=['client_secret_basic','client_secret_post','none'],scopes:string[]|undefined;
  let lifetime=3600,failure:'invalid_grant'|'server_error'|undefined,delay=0,issued=0,refreshes=0,access='',refresh='',renewable=true;
  const issue=()=>{issued++;access=`synthetic-access-${issued}`;refresh=renewable?`synthetic-refresh-${issued}`:'';return{access_token:access,token_type:'Bearer',...(renewable?{refresh_token:refresh}:{}),expires_in:lifetime};};
  const server=createServer((request,response)=>{
    void(async()=>{
      const origin=`http://127.0.0.1:${(server.address() as {port:number}).port}`;
      const chunks:Buffer[]=[];for await(const chunk of request)chunks.push(Buffer.from(chunk));
      const body=Buffer.concat(chunks).toString('utf8');
      const path=new URL(request.url??'/',origin).pathname;
      response.setHeader('Content-Type','application/json');
      if(path.startsWith('/.well-known/oauth-protected-resource'))return response.end(JSON.stringify({resource:`${origin}/mcp`,authorization_servers:[origin],...(scopes?{scopes_supported:scopes.filter(scope=>scope!=='offline_access')}:{})}));
      if(path==='/.well-known/oauth-authorization-server')return response.end(JSON.stringify({
        issuer:origin,authorization_endpoint:`${origin}/authorize`,token_endpoint:`${origin}/token`,...(registration?{registration_endpoint:`${origin}/register`}:{}),
        response_types_supported:['code'],grant_types_supported:['authorization_code','refresh_token'],code_challenge_methods_supported:['S256'],token_endpoint_auth_methods_supported:methods,...(scopes?{scopes_supported:scopes}:{}),
      }));
      if(path==='/register'&&request.method==='POST'){
        const metadata=JSON.parse(body) as Record<string,unknown>;registrations.push(metadata);
        response.statusCode=201;return response.end(JSON.stringify({...metadata,client_id:`synthetic-registered-client-${registrations.length}`,...(metadata.token_endpoint_auth_method==='none'?{}:{client_secret:'synthetic-registered-secret'})}));
      }
      if(path==='/token'&&request.method==='POST'){
        const parameters=new URLSearchParams(body);tokenRequests.push({parameters,authorization:request.headers.authorization});
        if(delay)await new Promise(resolve=>setTimeout(resolve,delay));
        if(parameters.get('grant_type')==='refresh_token'){
          refreshes++;
          if(failure==='server_error'){response.statusCode=500;return response.end(JSON.stringify({error:'server_error'}));}
          if(failure==='invalid_grant'||!refresh||parameters.get('refresh_token')!==refresh){access='';refresh='';response.statusCode=400;return response.end(JSON.stringify({error:'invalid_grant'}));}
        }
        return response.end(JSON.stringify(issue()));
      }
      if(path==='/mcp'){
        if(!access||request.headers.authorization!==`Bearer ${access}`){response.statusCode=401;response.setHeader('WWW-Authenticate',`Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"`);return response.end('{}');}
        if(request.method!=='POST'){response.statusCode=405;return response.end();}
        const rpc=JSON.parse(body) as {id?:number|string;method:string;params?:{protocolVersion?:string}};
        if(rpc.id===undefined){response.statusCode=204;return response.end();}
        const result=rpc.method==='initialize'?{protocolVersion:rpc.params?.protocolVersion,capabilities:{tools:{}},serverInfo:{name:'synthetic-protected-mcp',version:'1.0.0'}}
          :{tools:[{name:'fixture_read',description:'Read synthetic protected evidence.',inputSchema:{type:'object',properties:{}},annotations:{readOnlyHint:true}}]};
        return response.end(JSON.stringify({jsonrpc:'2.0',id:rpc.id,result}));
      }
      response.statusCode=404;response.end('{}');
    })().catch(()=>{response.statusCode=500;response.end();});
  });
  await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  const address=server.address();if(!address||typeof address==='string')throw new Error('Fixture port missing');
  return{
    url:`http://127.0.0.1:${address.port}`,registrations,tokenRequests,
    get refreshes(){return refreshes;},get refreshToken(){return refresh;},
    reset(){registration=true;methods=['client_secret_basic','client_secret_post','none'];scopes=undefined;lifetime=3600;failure=undefined;delay=0;renewable=true;},
    setRegistration(value:boolean){registration=value;},setMethods(value:string[]){methods=value;},setScopes(value:string[]|undefined){scopes=value;},
    setLifetime(value:number){lifetime=value;},setFailure(value:typeof failure){failure=value;},setDelay(value:number){delay=value;},setRenewable(value:boolean){renewable=value;},
    revokeAccess(){access='synthetic-revoked-access';},
    async close(){server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));},
  };
}

describe('MCP OAuth sign-in, registration and renewal',()=>{
  let server:Awaited<ReturnType<typeof testServer>>;let client:TestClient;let remote:Awaited<ReturnType<typeof authorizationFixture>>;
  const connector=(id:string,oauth:Record<string,unknown>={registration:'dynamic',scopes:['synthetic.read']})=>({id,label:'Synthetic directory connector',kind:'mcp',authMode:'oauth',oauth,url:`${remote.url}/mcp`,keyMode:'none',enabled:false,allowedTools:[]});
  const save=(id:string,oauth?:Record<string,unknown>)=>client.request(`/api/v1/connectors/${id}`,'PUT',{config:connector(id,oauth)});
  const authorize=(id:string)=>client.request(`/api/v1/connectors/${id}/authorizations`,'POST');
  const discover=(id:string)=>client.request(`/api/v1/connectors/${id}/discoveries`,'POST');
  const summary=async(id:string)=>(await(await client.request('/api/v1/state')).json()).value.connectors.find((item:{id:string})=>item.id===id) as {hasKey:boolean;signIn?:string};
  async function signIn(id:string,oauth?:Record<string,unknown>){
    expect((await save(id,oauth)).status).toBe(200);
    const started=await authorize(id);expect(started.status).toBe(200);
    const url=new URL((await started.json()).value.url);
    expect((await client.request(`/api/v1/mcp/oauth/callback?state=${url.searchParams.get('state')}&code=synthetic-code`)).status).toBe(303);
    return url;
  }
  beforeAll(async()=>{remote=await authorizationFixture();server=await testServer();client=new TestClient(server.origin);await client.login();},30_000);
  beforeEach(()=>remote.reset());
  afterAll(async()=>{await remote.close();await server.close();});

  it('registers one public client, signs in with PKCE and reuses the registration',async()=>{
    const id=randomUUID();expect((await save(id)).status).toBe(200);
    const started=await authorize(id);expect(started.status).toBe(200);
    const url=new URL((await started.json()).value.url);
    expect(remote.registrations).toHaveLength(1);
    expect(remote.registrations[0]).toMatchObject({client_name:'Open Field Engineer',redirect_uris:[`${server.origin}/api/v1/mcp/oauth/callback`],token_endpoint_auth_method:'none',scope:'synthetic.read',grant_types:['authorization_code','refresh_token']});
    expect(`${url.origin}${url.pathname}`).toBe(`${remote.url}/authorize`);
    expect([url.searchParams.get('client_id'),url.searchParams.get('code_challenge_method'),url.searchParams.get('redirect_uri'),url.searchParams.get('scope'),url.searchParams.get('resource')]).toEqual(['synthetic-registered-client-1','S256',`${server.origin}/api/v1/mcp/oauth/callback`,'synthetic.read',`${remote.url}/mcp`]);
    const callback=await client.request(`/api/v1/mcp/oauth/callback?state=${url.searchParams.get('state')}&code=synthetic-code`);
    expect(callback.status).toBe(303);
    expect(remote.tokenRequests).toHaveLength(1);
    const exchange=remote.tokenRequests[0]!.parameters;
    expect([exchange.get('client_id'),exchange.get('code'),Boolean(exchange.get('code_verifier'))]).toEqual(['synthetic-registered-client-1','synthetic-code',true]);
    expect((await client.request(`/api/v1/mcp/oauth/callback?state=${url.searchParams.get('state')}&code=synthetic-code`)).status).toBe(400);
    await authorize(id);
    expect(remote.registrations).toHaveLength(1);
    const repo=await testRepository(server,client);
    expect(JSON.parse(await repo.secret(id,'oauth-tokens')??'{}')).toMatchObject({access_token:expect.stringMatching(/^synthetic-access-/),refresh_token:remote.refreshToken,obtained_at:expect.any(Number)});
    const saved=JSON.stringify((await (await client.request('/api/v1/state')).json()));
    expect(saved).not.toContain('synthetic-access-');expect(saved).not.toContain('synthetic-refresh-');expect(saved).not.toContain('synthetic-registered-client-1');
    expect(await summary(id)).toMatchObject({hasKey:true,signIn:'renewing'});
  });
  it('falls back to a confidential client when the server refuses public clients',async()=>{
    remote.setMethods(['client_secret_basic','client_secret_post']);
    const id=randomUUID();await save(id);
    expect((await authorize(id)).status).toBe(200);
    expect(remote.registrations.at(-1)?.token_endpoint_auth_method).toBe('client_secret_post');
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
    const unsigned=await discover(id);expect(unsigned.status).toBe(409);expect((await unsigned.json()).error.code).toBe('OFE_OAUTH_REQUIRED');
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
  });
  it('rejects ambiguous OAuth client configuration',async()=>{
    expect((await save(randomUUID(),{registration:'dynamic',clientId:'synthetic-client',scopes:[]})).status).toBe(400);
    expect((await save(randomUUID(),{scopes:[]})).status).toBe(400);
    expect((await save(randomUUID(),{registration:'dynamic',scopes:[],authorizationParameters:{redirect_uri:'https://attacker.example.test/'}})).status).toBe(400);
  });

  it('renews a lapsed sign-in on use, once, and keeps the rotated refresh token',async()=>{
    const id=randomUUID();remote.setLifetime(1);await signIn(id);remote.setLifetime(3600);
    const first=remote.refreshToken,before=remote.refreshes;
    const tools=await discover(id);expect(tools.status).toBe(200);
    expect((await tools.json()).value.map((tool:{name:string})=>tool.name)).toEqual(['fixture_read']);
    expect(remote.refreshes).toBe(before+1);expect(remote.refreshToken).not.toBe(first);
    expect(remote.tokenRequests.at(-1)?.parameters.get('refresh_token')).toBe(first);
    const repo=await testRepository(server,client);
    expect(JSON.parse(await repo.secret(id,'oauth-tokens')??'{}').refresh_token).toBe(remote.refreshToken);
    expect((await discover(id)).status).toBe(200);
    expect(remote.refreshes).toBe(before+1);
  });
  it('renews one caller at a time so a rotating refresh token is never presented twice',async()=>{
    const id=randomUUID();remote.setLifetime(1);await signIn(id);remote.setLifetime(3600);remote.setDelay(150);
    const before=remote.refreshes;
    const results=await Promise.all(Array.from({length:4},()=>discover(id)));
    expect(results.map(result=>result.status)).toEqual([200,200,200,200]);
    expect(remote.refreshes).toBe(before+1);
    expect(await summary(id)).toMatchObject({hasKey:true,signIn:'renewing'});
  });
  it('renews and retries when the server rejects a token that had not lapsed',async()=>{
    const id=randomUUID();await signIn(id);
    const before=remote.refreshes;remote.revokeAccess();
    expect((await discover(id)).status).toBe(200);
    expect(remote.refreshes).toBe(before+1);
  });
  it('keeps the sign-in through a failed renewal and recovers without a new sign-in',async()=>{
    const id=randomUUID();await signIn(id);
    remote.revokeAccess();remote.setFailure('server_error');
    const failed=await discover(id);expect(failed.status).toBe(503);expect((await failed.json()).error.code).toBe('OFE_OAUTH_REFRESH');
    expect(await summary(id)).toMatchObject({hasKey:true,signIn:'renewing'});
    remote.setFailure(undefined);
    expect((await discover(id)).status).toBe(200);
  });
  it('asks for a new sign-in only when the service ends it, and keeps the registered client',async()=>{
    const id=randomUUID();await signIn(id);
    const registered=remote.registrations.length;
    remote.revokeAccess();remote.setFailure('invalid_grant');
    const ended=await discover(id);expect(ended.status).toBe(409);
    const error=(await ended.json()).error;expect(error.code).toBe('OFE_OAUTH_REQUIRED');expect(error.message).toContain('Sign in again');
    expect((await summary(id)).hasKey).toBe(false);
    remote.setFailure(undefined);
    const again=await authorize(id);expect(again.status).toBe(200);
    expect(new URL((await again.json()).value.url).pathname).toBe('/authorize');
    expect(remote.registrations).toHaveLength(registered);
  });
  it('reports a sign-in the service cannot renew and uses it until it is rejected',async()=>{
    const id=randomUUID();remote.setRenewable(false);remote.setLifetime(1);await signIn(id);
    expect(await summary(id)).toMatchObject({hasKey:true,signIn:'expiring'});
    expect((await discover(id)).status).toBe(200);
    remote.revokeAccess();
    const lapsed=await discover(id);expect(lapsed.status).toBe(409);expect((await lapsed.json()).error.code).toBe('OFE_OAUTH_REQUIRED');
  });
  it('requests offline access when offered and applies per-connection sign-in settings',async()=>{
    remote.setScopes(['synthetic.read','offline_access']);
    const id=randomUUID();
    const url=await signIn(id,{registration:'dynamic',scopes:[],clientAuthentication:'client_secret_basic',authorizationParameters:{access_type:'offline',audience:'synthetic-audience'},resourceIndicator:false});
    expect(url.searchParams.get('scope')).toBe('synthetic.read offline_access');
    expect([url.searchParams.get('access_type'),url.searchParams.get('audience'),url.searchParams.get('resource')]).toEqual(['offline','synthetic-audience',null]);
    expect(remote.registrations.at(-1)?.token_endpoint_auth_method).toBe('client_secret_basic');
    const exchange=remote.tokenRequests.at(-1)!;
    expect(exchange.authorization).toBe(`Basic ${Buffer.from(`synthetic-registered-client-${remote.registrations.length}:synthetic-registered-secret`).toString('base64')}`);
    expect([exchange.parameters.get('client_secret'),exchange.parameters.get('resource')]).toEqual([null,null]);
    const explicit=randomUUID();
    expect((await signIn(explicit,{registration:'dynamic',scopes:['synthetic.read']})).searchParams.get('scope')).toBe('synthetic.read offline_access');
    remote.setScopes(undefined);
    const plain=randomUUID();
    expect((await signIn(plain,{registration:'dynamic',scopes:['synthetic.read']})).searchParams.get('scope')).toBe('synthetic.read');
  });
  it('clears the sign-in when what it may access changes',async()=>{
    const id=randomUUID();await signIn(id);
    expect((await save(id,{registration:'dynamic',scopes:['synthetic.read']})).status).toBe(200);
    expect((await summary(id)).hasKey).toBe(true);
    expect((await save(id,{registration:'dynamic',scopes:['synthetic.read','synthetic.write']})).status).toBe(200);
    expect((await summary(id)).hasKey).toBe(false);
  });
});
