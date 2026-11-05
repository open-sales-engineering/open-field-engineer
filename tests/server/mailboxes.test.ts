import {afterEach,beforeEach,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {TestClient,testServer} from '../support/server';
import {mailboxFixture,seedMailbox} from '../support/mailbox';

describe('native private mailbox discovery and non-sending drafts',()=>{
  let server:Awaited<ReturnType<typeof testServer>>,client:TestClient,fixture:ReturnType<typeof mailboxFixture>|undefined;
  beforeEach(async()=>{server=await testServer({OFE_GOOGLE_CLIENT_ID:'synthetic-native-google-client',OFE_GOOGLE_CLIENT_SECRET:'synthetic-google-secret',OFE_MICROSOFT_CLIENT_ID:'synthetic-native-outlook-client',OFE_MICROSOFT_CLIENT_SECRET:'synthetic-outlook-secret'});client=new TestClient(server.origin);await client.login();});
  afterEach(async()=>{await server.close();fixture?.close();fixture=undefined;});
  async function scan(connectionId:string){
    const runId=randomUUID(),response=await client.request('/api/v1/jobs','POST',{runId,threadId:randomUUID(),prompt:'Scan synthetic native self inbox.',connectorIds:[],workflow:'mailbox-scan',mailbox:{connectionId,expectedVersion:1}});expect(response.status).toBe(202);
    await expect.poll(async()=>(await(await client.request(`/api/v1/jobs/${runId}`)).json()).value.status,{timeout:10_000}).toMatch(/completed|failed/);
    return(await(await client.request(`/api/v1/jobs/${runId}`)).json()).value;
  }
  async function followup(connectionId:string){
    fixture!.setMessages([fixture!.message('synthetic-request','Please share the synthetic evaluation plan and confirm the next workshop.')]);expect((await scan(connectionId)).status).toBe('completed');
    const message=(await(await client.request('/api/v1/mailboxes')).json()).value.messages[0];
    expect((await client.request(`/api/v1/mailboxes/messages/${message.id}/reviews`,'POST',{expectedVersion:message.version,action:'followup'})).status).toBe(200);
    const loaded=await client.request('/api/v1/follow-ups');expect(loaded.status,JSON.stringify(await loaded.clone().json())).toBe(200);const entry=(await loaded.json()).value[0];
    const reviewed=(await(await client.request(`/api/v1/follow-ups/${entry.id}`,'PATCH',{expectedVersion:entry.version,title:entry.title,body:'Here is the synthetic evaluation plan for explicit review.',status:'pending',channel:'email',tasks:[]})).json()).value[0];return reviewed;
  }
  it('admits only original customer/self-recipient requests and preserves ignore/dedup/owner boundaries',async()=>{
    fixture=mailboxFixture('outlook');const {connectionId}=await seedMailbox(server,client,'outlook');
    fixture.setMessages([fixture.message('valid','Please share the synthetic evaluation plan.'),fixture.message('forward','Forwarded message:\nPlease share a private evaluation plan.'),fixture.message('other-sender','Please share a synthetic plan.',{sender:'stranger@unknown.example.test'}),fixture.message('other-recipient','Please share a synthetic plan.',{recipient:'another@example.test'}),fixture.message('automatic','Please share a synthetic plan.',{automatic:true})]);
    expect((await scan(connectionId)).status).toBe('completed');let data=(await(await client.request('/api/v1/mailboxes')).json()).value;expect(data.messages).toHaveLength(1);
    await client.request(`/api/v1/mailboxes/messages/${data.messages[0].id}/reviews`,'POST',{expectedVersion:data.messages[0].version,action:'ignore'});await scan(connectionId);
    data=(await(await client.request('/api/v1/mailboxes')).json()).value;expect(data.messages).toHaveLength(1);expect(data.messages[0].status).toBe('ignored');
    const invitation=(await(await client.request('/api/v1/invitations','POST',{email:'mailbox-peer@example.test',role:'admin'})).json()).value,peer=new TestClient(server.origin);await peer.acceptInvitation(new URL(invitation.url).searchParams.get('invite')!,'Synthetic mailbox peer');
    expect((await(await peer.request('/api/v1/mailboxes')).json()).value).toEqual({connections:[],messages:[]});
    expect((await peer.request(`/api/v1/mailboxes/messages/${data.messages[0].id}/reviews`,'POST',{expectedVersion:2,action:'followup'})).status).toBe(409);
  });
  it.each(['google','outlook']as const)('creates one verified unsent %s draft after exact recipient/body review',async provider=>{
    fixture=mailboxFixture(provider);const {connectionId}=await seedMailbox(server,client,provider),source=await followup(connectionId);
    expect((await client.request('/api/v1/mailbox-drafts','POST',{connectionId,followupId:source.id,expectedFollowupVersion:source.version,to:['stranger@unknown.example.test'],subject:'Synthetic scoped draft',body:source.body})).status).toBe(403);
    const preview=await client.request('/api/v1/mailbox-drafts','POST',{connectionId,followupId:source.id,expectedFollowupVersion:source.version,to:['requester@customer.example.test'],subject:'Synthetic scoped draft',body:source.body});expect(preview.status).toBe(201);const action=(await preview.json()).value[0];
    expect(fixture.drafts.size).toBe(0);
    const result=await client.request(`/api/v1/mailbox-drafts/${action.id}/confirmations`,'POST',{expectedVersion:action.version,confirmed:true});expect(result.status,JSON.stringify(await result.clone().json())).toBe(200);
    expect((await result.json()).value[0]).toMatchObject({status:'completed',sourceApplied:true});expect(fixture.drafts.size).toBe(1);
    expect((await client.request(`/api/v1/mailbox-drafts/${action.id}/confirmations`,'POST',{expectedVersion:action.version,confirmed:true})).status).toBe(409);
    expect((await(await client.request('/api/v1/follow-ups')).json()).value[0].status).toBe('pending');expect(fixture.requests.every(request=>!new URL(request.url).pathname.endsWith('/send'))).toBe(true);
  });
  it('reconciles an uncertain draft without resending and detects only later original customer replies',async()=>{
    fixture=mailboxFixture('outlook');const {connectionId,repo}=await seedMailbox(server,client,'outlook',{detectReplies:true}),source=await followup(connectionId);
    const action=(await(await client.request('/api/v1/mailbox-drafts','POST',{connectionId,followupId:source.id,expectedFollowupVersion:source.version,to:['requester@customer.example.test'],subject:source.title,body:source.body})).json()).value[0];fixture.setUncertain(true);
    expect((await client.request(`/api/v1/mailbox-drafts/${action.id}/confirmations`,'POST',{expectedVersion:action.version,confirmed:true})).status).toBe(409);
    const uncertain=(await(await client.request('/api/v1/mailbox-drafts')).json()).value[0];expect(uncertain.status).toBe('unknown');fixture.setUncertain(false);
    expect((await client.request(`/api/v1/mailbox-drafts/${uncertain.id}/reconciliations`,'POST',{expectedVersion:uncertain.version,confirmed:true})).status).toBe(200);expect(fixture.drafts.size).toBe(1);
    const saved=(await(await client.request('/api/v1/follow-ups')).json()).value[0];
    await client.request(`/api/v1/follow-ups/${saved.id}`,'PATCH',{expectedVersion:saved.version,title:saved.title,body:saved.body,status:'sent',channel:'email',tasks:[]});
    await repo.transaction(db=>db.query("UPDATE customer_followups SET updated_at=now()-interval '5 minutes' WHERE workspace_id=$1 AND id=$2",[client.workspaceId,saved.id]));
    fixture.setMessages([fixture.message('synthetic-reply','Thank you, the synthetic evaluation plan is clear.',{threadId:'synthetic-created-draft-thread'})]);await scan(connectionId);
    expect((await(await client.request('/api/v1/follow-ups')).json()).value[0].status).toBe('replied');
  });
  it('persists partial-source diagnostics and runs explicitly enabled native schedules without a client',async()=>{
    fixture=mailboxFixture('outlook');const {connectionId}=await seedMailbox(server,client,'outlook',{automatic:true,privateTriage:true});fixture.setPartial(true);fixture.setMessages([fixture.message('synthetic-partial','Please review the synthetic retained source.')]);
    expect((await client.request(`/api/v1/mailboxes/${connectionId}/schedules`,'POST')).status).toBe(201);await server.application.scheduler.tick();
    await expect.poll(async()=>(await(await client.request('/api/v1/mailboxes')).json()).value.connections[0].lastScanAt,{timeout:10_000}).toBeTruthy();
    const jobs=(await(await client.request('/api/v1/jobs')).json()).value;expect(jobs[0].result.partial).toBe(true);expect(jobs[0].approval).toBeUndefined();
    const notices=(await(await client.request('/api/v1/notifications')).json()).value;expect(notices.some((notice:{code:string})=>notice.code==='OFE_MAILBOX_PARTIAL')).toBe(true);
    const auth=await client.request(`/api/v1/mailboxes/${connectionId}/authorizations`,'POST');const url=new URL((await auth.json()).value.url);expect(url.searchParams.get('scope')).toContain('Mail.ReadWrite');expect(url.searchParams.get('code_challenge_method')).toBe('S256');expect(url.searchParams.get('redirect_uri')).toContain('/mailboxes/oauth/callback');expect(url.searchParams.has('client_secret')).toBe(false);
  });
});
