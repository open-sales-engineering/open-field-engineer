import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {z} from 'zod';
import {testServer,TestClient} from '../support/server';
import {WorkspaceRepository} from '../../apps/server/src/repository';
import {userSummary} from '../../apps/server/src/auth';

const realFetch=fetch;
describe('private calendars and confirmed self-only writes',()=>{
  let server:Awaited<ReturnType<typeof testServer>>;
  let client:TestClient;
  let repo:WorkspaceRepository;
  let conflict=false;
  let malformed=false;
  let crossOrigin=false;
  let uncertain=false;
  const writes:{url:string;body:Record<string,unknown>}[]=[];
  let tokenRequests=0;
  beforeEach(async()=>{
    writes.length=0;conflict=false;malformed=false;crossOrigin=false;uncertain=false;tokenRequests=0;
    vi.stubGlobal('fetch',async(input:Parameters<typeof fetch>[0],init?:RequestInit)=>{
      const url=new URL(typeof input==='string'?input:input instanceof URL?input:input.url);
      if(url.hostname==='127.0.0.1')return realFetch(input,init);
      if(url.hostname==='oauth2.googleapis.com'&&url.pathname==='/token'){
        tokenRequests++;
        return Response.json({access_token:'synthetic-calendar-token',refresh_token:'synthetic-refreshed-token',expires_in:3600,token_type:'Bearer'});
      }
      if(!['www.googleapis.com','graph.microsoft.com'].includes(url.hostname))throw new Error('No external network is allowed in this fixture.');
      expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer synthetic-calendar-token');
      if(init?.method==='POST'){
        writes.push({url:url.toString(),body:z.record(z.string(),z.unknown()).parse(JSON.parse(String(init.body)))});
        if(uncertain)throw new TypeError('Synthetic transport interruption after dispatch');
        return Response.json({id:'synthetic-created-event'});
      }
      if(malformed)return Response.json({});
      const isWeek=url.searchParams.get('timeMin')?.startsWith('2026-03-22')||url.searchParams.get('startDateTime')?.startsWith('2026-03-22');
      const event={id:'synthetic-meeting',summary:'Synthetic meeting',start:{dateTime:'2026-03-23T08:00:00Z'},end:{dateTime:'2026-03-23T09:00:00Z'}};
      const overlap={id:'synthetic-conflict',summary:'New conflicting meeting',start:{dateTime:'2031-03-24T10:00:00Z'},end:{dateTime:'2031-03-24T11:00:00Z'}};
      if(url.hostname==='www.googleapis.com')return Response.json({
        items:conflict?[overlap]:isWeek&&!url.searchParams.has('pageToken')?[event]:[],
        ...(isWeek&&!url.searchParams.has('pageToken')?{nextPageToken:'synthetic-next-page'}:{}),
      });
      return Response.json({value:[],...(crossOrigin?{'@odata.nextLink':'https://example.test/credential-leak'}:{})});
    });
    server=await testServer({OFE_GOOGLE_CLIENT_ID:'synthetic-google-client',OFE_GOOGLE_CLIENT_SECRET:'synthetic-google-secret',OFE_MICROSOFT_CLIENT_ID:'synthetic-outlook-client',OFE_MICROSOFT_CLIENT_SECRET:'synthetic-outlook-secret'});
    client=new TestClient(server.origin);await client.login();
    const user=(await server.application.database.pool.query('SELECT * FROM users WHERE email=$1',['owner@example.test'])).rows[0];
    const principal=await server.application.auth.principal({hash:'fixture',user:userSummary(user)},client.workspaceId);
    repo=new WorkspaceRepository(server.application.database,principal,server.application.auth.secrets,server.application.config);
  });
  afterEach(async()=>{await server.close();vi.unstubAllGlobals();});
  async function connect(provider:'google'|'outlook',writeEnabled=true){
    const response=await client.request('/api/v1/calendars/connections','POST',{provider,label:`Synthetic ${provider}`,writeEnabled});
    expect(response.status).toBe(201);
    const id=(await response.json()).value.find((row:{provider:string})=>row.provider===provider).id as string;
    await repo.saveSecret(id,'calendar-tokens',JSON.stringify({access_token:'synthetic-calendar-token',refresh_token:'synthetic-refresh-token',expires_at:Date.now()+3600_000}));
    await repo.transaction((connection)=>connection.query('UPDATE calendar_connections SET is_connected=true WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[client.workspaceId,repo.principal.user.id,id]));
    return id;
  }
  async function preview(id:string){
    return client.request('/api/v1/calendars/actions','POST',{connectionId:id,title:'Synthetic focus time',description:'Private synthetic block.',start:'2031-03-24T10:00:00Z',end:'2031-03-24T10:45:00Z',timezone:'Europe/Rome'});
  }
  it('synchronizes paged Google/Outlook events and uses IANA daylight-saving boundaries',async()=>{
    await connect('google');await connect('outlook',false);
    const response=await client.request('/api/v1/calendars/syncs','POST',{start:'2026-03-23',timezone:'Europe/Rome'});
    expect(response.status).toBe(200);const week=(await response.json()).value;
    expect(week.events).toHaveLength(1);expect(week.suggestions[0].start).toBe('2026-03-23T09:00:00Z');
    const daylight=await client.request('/api/v1/calendars/week?start=2026-03-30&timezone=Europe%2FRome');
    expect((await daylight.json()).value.suggestions[0].start).toBe('2026-03-30T07:00:00Z');
    const invite=await client.request('/api/v1/invitations','POST',{email:'calendar-reader@example.test',role:'member'});
    const other=new TestClient(server.origin);await other.acceptInvitation(new URL((await invite.json()).value.url).searchParams.get('invite')!,'Synthetic calendar reader');
    expect((await(await other.request('/api/v1/calendars/connections')).json()).value).toEqual([]);
    expect((await(await other.request('/api/v1/calendars/week?start=2026-03-23&timezone=UTC')).json()).value.events).toEqual([]);
  });
  it('fails malformed responses and refuses cross-origin pagination before sending credentials',async()=>{
    await connect('outlook');malformed=true;
    expect((await client.request('/api/v1/calendars/syncs','POST',{start:'2026-03-23',timezone:'UTC'})).status).not.toBe(200);
    malformed=false;crossOrigin=true;
    expect((await client.request('/api/v1/calendars/syncs','POST',{start:'2026-03-23',timezone:'UTC'})).status).toBe(502);
  });
  it('uses registered-client OAuth with PKCE and consumes browser/session-bound state once',async()=>{
    const id=await connect('google',false);
    const started=await client.request(`/api/v1/calendars/connections/${id}/authorizations`,'POST');
    expect(started.status).toBe(200);const url=new URL((await started.json()).value.url);
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');expect(url.searchParams.get('scope')).not.toContain('calendar.events');
    const state=url.searchParams.get('state');expect(state).toBeTruthy();
    const callback=`/api/v1/calendars/oauth/callback?state=${state}&code=synthetic-code`;
    const response=await client.request(callback);expect(response.status).toBe(303);expect(tokenRequests).toBe(1);
    expect((await client.request(callback)).status).toBe(400);expect(tokenRequests).toBe(1);
    const pending=await client.request(`/api/v1/calendars/connections/${id}/authorizations`,'POST');
    const oldState=new URL((await pending.json()).value.url).searchParams.get('state');
    await client.request(`/api/v1/calendars/connections/${id}/disconnections`,'POST');
    expect((await client.request(`/api/v1/calendars/oauth/callback?state=${oldState}&code=synthetic-code`)).status).toBe(400);
    expect(tokenRequests).toBe(1);
  });
  it.each(['google','outlook'] as const)('consumes %s previews exactly once and never invites attendees',async(provider)=>{
    const id=await connect(provider);
    const prepared=await preview(id);expect(prepared.status).toBe(201);expect(writes).toEqual([]);
    const action=(await prepared.json()).value;
    const results=await Promise.all([client.request(`/api/v1/calendars/actions/${action.id}/confirmations`,'POST'),client.request(`/api/v1/calendars/actions/${action.id}/confirmations`,'POST')]);
    expect(results.map((result)=>result.status).sort()).toEqual([200,409]);
    expect(writes).toHaveLength(1);expect(writes[0]?.body.attendees).toEqual([]);
    if(provider==='google')expect(writes[0]?.body.id).toMatch(/^[a-f0-9]{40}$/);else expect(writes[0]?.body.transactionId).toBe(action.id);
  });
  it('blocks conflicts introduced after preview without consuming the action',async()=>{
    const id=await connect('google');const action=(await(await preview(id)).json()).value;
    conflict=true;expect((await client.request(`/api/v1/calendars/actions/${action.id}/confirmations`,'POST')).status).toBe(409);expect(writes).toHaveLength(0);
    conflict=false;expect((await client.request(`/api/v1/calendars/actions/${action.id}/confirmations`,'POST')).status).toBe(200);
  });
  it('persists uncertain dispatches and does not retry them',async()=>{
    const id=await connect('google');const action=(await(await preview(id)).json()).value;uncertain=true;
    expect((await client.request(`/api/v1/calendars/actions/${action.id}/confirmations`,'POST')).status).toBe(502);
    expect((await client.request(`/api/v1/calendars/actions/${action.id}/confirmations`,'POST')).status).toBe(409);expect(writes).toHaveLength(1);
    const status=await repo.transaction((connection)=>connection.query('SELECT status FROM calendar_actions WHERE id=$1',[action.id]));
    expect(status.rows[0]?.status).toBe('unknown');
    const history=await client.request('/api/v1/calendars/actions');expect((await history.json()).value[0].status).toBe('unknown');
    expect((await client.request(`/api/v1/calendars/actions/${action.id}/reconciliations`,'POST',{outcome:'observed-absent'})).status).toBe(200);
    expect((await client.request(`/api/v1/calendars/actions/${action.id}/reconciliations`,'POST',{outcome:'observed-completed'})).status).toBe(409);
  });
  it('reserves overlapping slots across distinct concurrently confirmed previews',async()=>{
    const id=await connect('google');const first=(await(await preview(id)).json()).value;const second=(await(await preview(id)).json()).value;
    const results=await Promise.all([client.request(`/api/v1/calendars/actions/${first.id}/confirmations`,'POST'),client.request(`/api/v1/calendars/actions/${second.id}/confirmations`,'POST')]);
    expect(results.map((result)=>result.status).sort()).toEqual([200,409]);expect(writes).toHaveLength(1);
  });
  it('recovers interrupted dispatches as uncertain, without repeating the provider call',async()=>{
    const id=await connect('google');const action=(await(await preview(id)).json()).value;
    await repo.transaction((connection)=>connection.query("UPDATE calendar_actions SET status='dispatched',updated_at=now()-interval '3 minutes' WHERE id=$1",[action.id]));
    const history=await client.request('/api/v1/calendars/actions');
    expect((await history.json()).value.find((row:{id:string})=>row.id===action.id).status).toBe('unknown');
    expect(writes).toEqual([]);
    expect((await client.request(`/api/v1/calendars/actions/${action.id}/reconciliations`,'POST',{outcome:'observed-absent'})).status).toBe(200);
  });
  it('disconnects credentials, clears private cached events and invalidates previews',async()=>{
    const id=await connect('google');const action=(await(await preview(id)).json()).value;
    await client.request('/api/v1/calendars/syncs','POST',{start:'2026-03-23',timezone:'Europe/Rome'});
    expect((await client.request(`/api/v1/calendars/connections/${id}/disconnections`,'POST')).status).toBe(200);
    expect(await repo.secret(id,'calendar-tokens')).toBeUndefined();
    expect((await(await client.request('/api/v1/calendars/week?start=2026-03-23&timezone=Europe%2FRome')).json()).value.events).toEqual([]);
    expect((await client.request(`/api/v1/calendars/actions/${action.id}/confirmations`,'POST')).status).toBe(409);
  });
  it('retains stable event identity and local corrections across a native refresh',async()=>{
    await connect('google');
    const query='/api/v1/calendars/week?start=2026-03-23&timezone=Europe%2FRome';
    const synced=(await(await client.request('/api/v1/calendars/syncs','POST',{start:'2026-03-23',timezone:'Europe/Rome'})).json()).value;
    const event=synced.events[0];
    expect((await client.request('/api/v1/calendars/corrections','POST',{connectionId:event.connectionId,sourceId:event.sourceId,expectedVersion:0,expectedSourceHash:event.sourceHash,changes:{title:'Corrected synthetic meeting'}})).status).toBe(200);
    const again=(await(await client.request('/api/v1/calendars/syncs','POST',{start:'2026-03-23',timezone:'Europe/Rome'})).json()).value;
    expect(again.events[0].id).toBe(event.id);expect(again.events[0].title).toBe('Corrected synthetic meeting');expect(again.events[0].correctionVersion).toBe(1);
    expect((await client.request('/api/v1/calendars/corrections','POST',{connectionId:event.connectionId,sourceId:event.sourceId,expectedVersion:0,expectedSourceHash:event.sourceHash,changes:{title:'Stale correction'}})).status).toBe(409);
    expect((await client.request('/api/v1/calendars/corrections','POST',{connectionId:event.connectionId,sourceId:event.sourceId,expectedVersion:1,expectedSourceHash:again.events[0].sourceHash,changes:{localDeleted:true}})).status).toBe(200);
    expect((await(await client.request(query)).json()).value.events).toEqual([]);
    expect((await(await client.request(`${query}&includeDeleted=true`)).json()).value.events[0].localDeleted).toBe(true);
  });
  it('rejects ambiguous daylight-saving drag targets and old authorization previews',async()=>{
    const id=await connect('google');
    const synced=(await(await client.request('/api/v1/calendars/syncs','POST',{start:'2026-03-23',timezone:'Europe/Rome'})).json()).value;
    const event=synced.events[0];
    expect((await client.request('/api/v1/calendars/corrections','POST',{connectionId:event.connectionId,sourceId:event.sourceId,expectedVersion:0,expectedSourceHash:event.sourceHash,changes:{},move:{date:'2026-03-29',time:'02:30',timezone:'Europe/Rome'}})).status).toBe(400);
    const action=(await(await preview(id)).json()).value;
    await repo.transaction(connection=>connection.query('UPDATE calendar_connections SET authorization_generation=authorization_generation+1 WHERE id=$1',[id]));
    expect((await client.request(`/api/v1/calendars/actions/${action.id}/confirmations`,'POST')).status).toBe(409);
    expect(writes).toEqual([]);
  });
});
