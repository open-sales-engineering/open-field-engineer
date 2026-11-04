import {beforeEach,afterEach,describe,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {testServer,TestClient,testRepository} from '../support/server';

const realFetch=fetch;
describe('calendar-first reviewed customer call imports',()=>{
  let server:Awaited<ReturnType<typeof testServer>>,client:TestClient,connectionId:string;
  const accountId=randomUUID();
  beforeEach(async()=>{
    vi.stubGlobal('fetch',async(input:Parameters<typeof fetch>[0],init?:RequestInit)=>{
      const url=new URL(typeof input==='string'?input:input instanceof URL?input:input.url);
      if(url.hostname==='127.0.0.1')return realFetch(input,init);
      if(url.hostname!=='www.googleapis.com')throw new Error('Only synthetic calendar requests are allowed.');
      expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer synthetic-meeting-token');
      if(url.pathname==='/calendar/v3/calendars/primary')return Response.json({id:'owner@example.test'});
      return Response.json({items:[{id:'meeting-1',iCalUID:'synthetic-meeting-identity',summary:'Synthetic product demo',start:{dateTime:'2026-11-03T10:00:00Z'},end:{dateTime:'2026-11-03T11:00:00Z'},attendees:[{email:'owner@example.test',self:true},{email:'contact@customer.example.test'}]}]});
    });
    server=await testServer({OFE_GOOGLE_CLIENT_ID:'synthetic-client',OFE_GOOGLE_CLIENT_SECRET:'synthetic-secret'});client=new TestClient(server.origin);await client.login();
    await client.request('/api/v1/workspace/mutations','POST',{type:'save-account',id:accountId,name:'Synthetic meeting customer',industry:'',website:'',notes:'',emailDomains:['customer.example.test']});
    const created=await client.request('/api/v1/calendars/connections','POST',{provider:'google',label:'Synthetic native calendar',writeEnabled:false});
    connectionId=(await created.json()).value[0].id;
    const repo=await testRepository(server,client);await repo.saveSecret(connectionId,'calendar-tokens',JSON.stringify({access_token:'synthetic-meeting-token',expires_at:Date.now()+3600_000}));
    await repo.transaction(connection=>connection.query('UPDATE calendar_connections SET is_connected=true WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[client.workspaceId,repo.principal.user.id,connectionId]));
  });
  afterEach(async()=>{await server.close();vi.unstubAllGlobals();});
  async function preview(){
    const runId=randomUUID();
    expect((await client.request('/api/v1/jobs','POST',{runId,threadId:randomUUID(),connectorIds:[],workflow:'meeting-inventory',prompt:'Discover synthetic calendar meetings.',inventory:{start:'2026-11-02',timezone:'UTC'}})).status).toBe(202);
    await expect.poll(async()=>(await(await client.request(`/api/v1/jobs/${runId}`)).json()).value.status,{timeout:10_000}).toBe('completed');
    return(await(await client.request('/api/v1/calls/inventories')).json()).value[0];
  }
  it('matches actual participant domains, creates a bound call and rejects repeat source imports',async()=>{
    const inventory=await preview();expect(inventory.rows).toHaveLength(1);expect(inventory.rows[0].matches).toEqual([accountId]);
    const decision={sourceKey:inventory.rows[0].sourceKey,kind:'demo',topic:'',customer:{type:'existing',id:accountId}};
    const imported=await client.request(`/api/v1/calls/inventories/${inventory.id}/imports`,'POST',decision);expect(imported.status).toBe(200);
    const call=(await imported.json()).value.workspace.engagements[0];expect(call.date).toBe('2026-11-03');expect(call.durationMinutes).toBe(60);expect(call.calendarSource.meetingIdentity).toBe('synthetic-meeting-identity');
    expect((await client.request(`/api/v1/calls/inventories/${inventory.id}/imports`,'POST',decision)).status).toBe(409);
    const invitation=(await(await client.request('/api/v1/invitations','POST',{email:'peer@example.test',role:'admin'})).json()).value;
    const peer=new TestClient(server.origin);await peer.acceptInvitation(new URL(invitation.url).searchParams.get('invite')!,'Synthetic peer');
    expect((await(await peer.request('/api/v1/calls/inventories')).json()).value).toEqual([]);
  });
  it('blocks a changed native source instead of importing a stale call',async()=>{
    const inventory=await preview();const repo=await testRepository(server,client);
    await repo.transaction(connection=>connection.query("UPDATE calendar_events SET body=body||'{\"title\":\"Changed synthetic source\"}'::jsonb WHERE workspace_id=$1",[client.workspaceId]));
    expect((await client.request(`/api/v1/calls/inventories/${inventory.id}/imports`,'POST',{sourceKey:inventory.rows[0].sourceKey,kind:'demo',topic:'',customer:{type:'existing',id:accountId}})).status).toBe(409);
    expect((await repo.snapshot()).engagements).toEqual([]);
  });
});
