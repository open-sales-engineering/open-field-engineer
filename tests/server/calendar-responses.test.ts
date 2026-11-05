import {afterEach,beforeEach,describe,expect,it} from 'vitest';
import {testServer,TestClient} from '../support/server';
import {invitationFixture,seedInvitation} from '../support/calendar-responses';

describe('confirmed native self invitation responses',()=>{
  let server:Awaited<ReturnType<typeof testServer>>,client:TestClient,fixture:ReturnType<typeof invitationFixture>|undefined;
  beforeEach(async()=>{server=await testServer({OFE_GOOGLE_CLIENT_ID:'synthetic-rsvp-google',OFE_GOOGLE_CLIENT_SECRET:'synthetic-rsvp-secret',OFE_MICROSOFT_CLIENT_ID:'synthetic-rsvp-outlook',OFE_MICROSOFT_CLIENT_SECRET:'synthetic-rsvp-secret'});client=new TestClient(server.origin);await client.login();});
  afterEach(async()=>{await server.close();fixture?.close();fixture=undefined;});
  async function preview(id:string,event:{sourceId:string;sourceHash:string},response='accepted'){
    const result=await client.request('/api/v1/calendars/responses','POST',{connectionId:id,sourceId:event.sourceId,expectedSourceHash:event.sourceHash,response,comment:'Synthetic explicitly reviewed response.',sendResponse:true});expect(result.status,JSON.stringify(await result.clone().json())).toBe(201);return(await result.json()).value;
  }
  it.each(['google','outlook']as const)('responds once to only the verified %s owner and preserves guests',async provider=>{
    fixture=invitationFixture(provider);const {id,event}=await seedInvitation(server,client,provider),action=await preview(id,event);
    expect(fixture.writes).toEqual([]);const results=await Promise.all([client.request(`/api/v1/calendars/responses/${action.id}/confirmations`,'POST',{expectedVersion:action.version,confirmed:true}),client.request(`/api/v1/calendars/responses/${action.id}/confirmations`,'POST',{expectedVersion:action.version,confirmed:true})]);
    expect(results.map(result=>result.status).sort()).toEqual([200,409]);expect(fixture.writes).toHaveLength(1);expect(fixture.response).toBe('accepted');
    const history=(await(await client.request('/api/v1/calendars/responses')).json()).value;expect(history[0]).toMatchObject({status:'completed',selfEmail:'owner@example.test',organizerEmail:'organizer@customer.example.test'});
    if(provider==='google')expect(fixture.writes[0]?.body).toMatchObject({attendeesOmitted:true,attendees:[{email:'owner@example.test',responseStatus:'accepted'}]});else expect(fixture.writes[0]?.body).toMatchObject({sendResponse:true});
  });
  it('rejects source changes, own-organizer events and other-user preview access',async()=>{
    fixture=invitationFixture('google');const {id,event}=await seedInvitation(server,client,'google'),action=await preview(id,event);fixture.change();
    expect((await client.request(`/api/v1/calendars/responses/${action.id}/confirmations`,'POST',{expectedVersion:action.version,confirmed:true})).status).toBe(409);expect(fixture.writes).toHaveLength(0);
    fixture.setOrganizer(true);expect((await client.request('/api/v1/calendars/responses','POST',{connectionId:id,sourceId:event.sourceId,expectedSourceHash:event.sourceHash,response:'accepted',comment:'',sendResponse:true})).status).toBe(409);
    const invitation=(await(await client.request('/api/v1/invitations','POST',{email:'rsvp-peer@example.test',role:'member'})).json()).value,peer=new TestClient(server.origin);await peer.acceptInvitation(new URL(invitation.url).searchParams.get('invite')!,'Synthetic RSVP peer');
    expect((await(await peer.request('/api/v1/calendars/responses')).json()).value).toEqual([]);
    expect((await peer.request(`/api/v1/calendars/responses/${action.id}/confirmations`,'POST',{expectedVersion:action.version,confirmed:true})).status).toBe(409);
  });
  it('preserves uncertain dispatches and records provider observations without replay',async()=>{
    fixture=invitationFixture('outlook');const {id,event}=await seedInvitation(server,client,'outlook'),action=await preview(id,event,'declined');fixture.setUncertain(true);
    expect((await client.request(`/api/v1/calendars/responses/${action.id}/confirmations`,'POST',{expectedVersion:action.version,confirmed:true})).status).toBe(409);
    const unknown=(await(await client.request('/api/v1/calendars/responses')).json()).value[0];expect(unknown.status).toBe('unknown');
    expect((await client.request(`/api/v1/calendars/responses/${action.id}/confirmations`,'POST',{expectedVersion:unknown.version,confirmed:true})).status).toBe(409);
    expect((await client.request(`/api/v1/calendars/responses/${action.id}/reconciliations`,'POST',{expectedVersion:unknown.version,outcome:'provider-response-verified',confirmed:true})).status).toBe(200);expect(fixture.writes).toHaveLength(1);
    const week=(await(await client.request('/api/v1/calendars/syncs','POST',{start:'2031-03-24',timezone:'UTC'})).json()).value;expect(week.events[0].busy).toBe(false);
  });
});
