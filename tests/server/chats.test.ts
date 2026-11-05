import {afterEach,beforeEach,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {testServer,TestClient,testRepository} from '../support/server';
import {slackChatFixture,seedSlackSource,teamsChatFixture,seedTeamsSource} from '../support/chat';
import {chatWorkspaceSchema} from '@ofe/contracts/domain';
import {openExternalTools} from '../../apps/server/src/connectors';
import {CredentialResolver} from '../../apps/server/src/credentials';
import {mailboxFixture,seedMailbox} from '../support/mailbox';

describe('owner-private native Slack and Teams request discovery',()=>{
  let server:Awaited<ReturnType<typeof testServer>>,client:TestClient,slack:Awaited<ReturnType<typeof slackChatFixture>>,teams:ReturnType<typeof teamsChatFixture>;
  beforeEach(async()=>{server=await testServer({OFE_MICROSOFT_CLIENT_ID:'synthetic-chat-oauth-client',OFE_MICROSOFT_CLIENT_SECRET:'synthetic-chat-oauth-secret'});client=new TestClient(server.origin);await client.login();slack=await slackChatFixture();teams=teamsChatFixture();});
  afterEach(async()=>{await server.close();teams.close();await slack.close();});
  async function data(){return chatWorkspaceSchema.parse((await(await client.request('/api/v1/chat-sources')).json()).value);}
  async function run(source:{id:string;version:number;incarnation:string}){
    const id=randomUUID(),created=await client.request('/api/v1/jobs','POST',{runId:id,threadId:id,prompt:'Discover original native self-recipient requests only.',connectorIds:[],workflow:'chat-scan',chatSource:{connectionId:source.id,sourceGeneration:source.incarnation,expectedVersion:source.version}});
    expect(created.status,JSON.stringify(await created.clone().json())).toBe(202);
    await expect.poll(async()=>(await(await client.request(`/api/v1/jobs/${id}`)).json()).value.status,{timeout:10_000}).toMatch(/completed|failed|cancelled/);
    return(await(await client.request(`/api/v1/jobs/${id}`)).json()).value;
  }
  it('proves original native requester/self/workspace evidence without quotes, bots or fictional calls',async()=>{
    const seed=await seedSlackSource(client,slack);expect((await run(seed.source)).status).toBe('completed');let state=await data();
    expect(state.connections[0]?.self).toMatchObject({id:slack.self,email:'owner@business.example.test',namespace:slack.team});expect(state.messages).toHaveLength(2);
    const customer=state.messages.find(message=>message.kind==='customer-request')!,internal=state.messages.find(message=>message.kind==='internal-request')!;
    expect(customer.accountIds).toEqual([seed.accountId]);expect(customer.text).not.toContain('copied');expect(internal.sender).toBe('peer@business.example.test');
    const beforeVersion=customer.version;expect((await run(seed.source)).status).toBe('completed');state=await data();expect(state.messages.find(message=>message.id===customer.id)?.version).toBe(beforeVersion);
    expect((await client.request(`/api/v1/chat-sources/messages/${customer.id}/reviews`,'POST',{expectedVersion:customer.version,action:'followup',accountId:seed.accountId})).status).toBe(200);
    expect((await client.request(`/api/v1/chat-sources/messages/${internal.id}/reviews`,'POST',{expectedVersion:internal.version,action:'reminder'})).status).toBe(200);
    const followups=(await(await client.request('/api/v1/follow-ups')).json()).value;expect(followups[0]).toMatchObject({status:'pending',channel:'slack',requester:'requester@customer.example.test'});expect(followups[0].callId).toBeUndefined();expect(followups[0].transcriptId).toBeUndefined();
    expect((await(await client.request('/api/v1/state')).json()).value.workspace.engagements).toEqual([]);
    expect((await run(seed.source)).status).toBe('completed');expect((await data()).messages.filter(message=>message.status==='pending')).toEqual([]);expect((await(await client.request('/api/v1/follow-ups')).json()).value).toHaveLength(1);
    expect(slack.api.requests.every(request=>request.method==='GET')).toBe(true);
  });
  it('refuses private history without its separate grant and requires explicit private-to-customer sharing',async()=>{
    const seed=await seedSlackSource(client,slack,{conversationIds:[slack.privateId]});const denied=await run(seed.source);expect(denied.status).toBe('failed');expect(denied.error.code).toBe('OFE_CHAT_SOURCE');
    expect(slack.api.requests.some(request=>request.path.startsWith('/conversations.history'))).toBe(false);expect((await data()).messages).toEqual([]);
    const updated=await client.request(`/api/v1/chat-sources/${seed.source.id}/settings`,'PUT',{expectedVersion:seed.source.version,settings:{...seed.source.settings,allowPrivate:true},nativeReadsConfirmed:true,privateReadsConfirmed:true});expect(updated.status).toBe(200);
    const source=(await updated.json()).value.connections[0];expect((await run(source)).status).toBe('completed');const message=(await data()).messages[0]!;
    expect(message.privacy).toBe('direct');expect((await client.request(`/api/v1/chat-sources/messages/${message.id}/reviews`,'POST',{expectedVersion:message.version,action:'followup',accountId:seed.accountId})).status).toBe(403);
    expect((await client.request(`/api/v1/chat-sources/messages/${message.id}/reviews`,'POST',{expectedVersion:message.version,action:'followup',accountId:seed.accountId,confirmSharePrivateCustomerSource:true})).status).toBe(200);
  });
  it('reads bounded original Slack thread replies and exposes partial/rate-limit failures without MCP retry',async()=>{
    const seed=await seedSlackSource(client,slack);slack.messages.set(slack.publicId,[slack.message(8,'Unrelated root context.',slack.peer,{reply_count:1})]);expect((await run(seed.source)).status).toBe('completed');expect((await data()).messages[0]?.text).toContain('thread-specific');
    slack.setIncomplete(true);const partial=await run(seed.source);expect(partial.result.partial).toBe(true);expect(partial.result.warnings.length).toBeGreaterThan(0);slack.setIncomplete(false);
    const before=JSON.stringify((await data()).messages);slack.setUnavailable(true);expect((await run(seed.source)).error.code).toBe('OFE_API_RATE_LIMIT');slack.setUnavailable(false);expect(JSON.stringify((await data()).messages)).toBe(before);
    slack.setBot(true);expect((await run(seed.source)).error.code).toBe('OFE_CHAT_IDENTITY');slack.setBot(false);
  });
  it('verifies Teams own-chat roster and original native mentions, keeping private review separate',async()=>{
    const seed=await seedTeamsSource(server,client,teams);expect((await run(seed.source)).status).toBe('completed');let message=(await data()).messages[0]!;
    expect(message).toMatchObject({provider:'teams',privacy:'direct',kind:'customer-request',sender:'requester@customer.example.test'});
    expect((await client.request(`/api/v1/chat-sources/messages/${message.id}/reviews`,'POST',{expectedVersion:message.version,action:'followup',accountId:seed.accountId})).status).toBe(403);
    expect((await client.request(`/api/v1/chat-sources/messages/${message.id}/reviews`,'POST',{expectedVersion:message.version,action:'followup',accountId:seed.accountId,confirmSharePrivateCustomerSource:true})).status).toBe(200);
    teams.setGroup(true);teams.setMessages([teams.message('synthetic-group-quote','<p>Unrelated original text.</p><blockquote><at id="0">Self</at> Please send a copied request.</blockquote>'),teams.message('synthetic-group-actual','<p><at id="0">Self</at> Please review the internal synthetic checklist.</p>',teams.peer)]);
    expect((await run(seed.source)).status).toBe('completed');message=(await data()).messages.find(message=>message.messageId==='synthetic-group-actual')!;expect(message.kind).toBe('internal-request');expect((await data()).messages.some(message=>message.messageId==='synthetic-group-quote')).toBe(false);
    teams.setMissingSelf(true);expect((await run(seed.source)).status).toBe('failed');teams.setMissingSelf(false);
    expect(teams.requests.filter(request=>new URL(request.url).hostname==='graph.microsoft.com').every(request=>request.method==='GET')).toBe(true);
  });
  it('uses separate Teams OAuth state/PKCE/scopes and keeps native tokens outside generic model tools',async()=>{
    const response=await client.request('/api/v1/chat-sources','POST',{provider:'teams',label:'Synthetic OAuth-only Teams',settings:{allowPrivate:true},nativeReadsConfirmed:true,privateReadsConfirmed:true});expect(response.status).toBe(201);
    const id=(await response.json()).value.createdConnectionId,authorized=await client.request(`/api/v1/chat-sources/${id}/authorizations`,'POST');expect(authorized.status).toBe(200);
    const url=new URL((await authorized.json()).value.url);expect(url.searchParams.get('scope')).toContain('Chat.Read');expect(url.searchParams.get('scope')).not.toContain('Mail.');expect(url.searchParams.get('scope')).not.toContain('Calendars.');expect(url.searchParams.get('code_challenge_method')).toBe('S256');expect(url.searchParams.get('redirect_uri')).toBe(`${server.origin}/api/v1/chat-sources/oauth/callback`);
    const callback=`/api/v1/chat-sources/oauth/callback?state=${url.searchParams.get('state')}&code=synthetic-native-code`;expect((await client.request(callback)).status).toBe(303);expect((await client.request(callback)).status).toBe(400);
    const repository=await testRepository(server,client);expect(await repository.secret(id,'chat-tokens')).toContain('synthetic-teams-access-token');expect(await repository.secret(id,'mailbox-tokens')).toBeUndefined();
    const config=(await repository.getConnector(id))!;await expect(openExternalTools([config],new CredentialResolver(repository),new AbortController().signal)).rejects.toMatchObject({code:'OFE_CONNECTOR_KIND'});
  });
  it('pins changed source authority, preserves receipt suppression and separates another owner',async()=>{
    const seed=await seedSlackSource(client,slack);await run(seed.source);const messages=(await data()).messages,ignored=messages[0]!;
    expect((await client.request(`/api/v1/chat-sources/messages/${ignored.id}/reviews`,'POST',{expectedVersion:ignored.version,action:'ignore'})).status).toBe(200);
    const invite=(await(await client.request('/api/v1/invitations','POST',{email:'native-chat-peer@example.test',role:'member'})).json()).value,peer=new TestClient(server.origin);await peer.acceptInvitation(new URL(invite.url).searchParams.get('invite')!,'Synthetic native chat peer');expect((await(await peer.request('/api/v1/chat-sources')).json()).value).toMatchObject({connections:[],messages:[]});
    expect((await peer.request(`/api/v1/chat-sources/messages/${ignored.id}/reviews`,'POST',{expectedVersion:ignored.version,action:'reminder'})).status).toBe(409);
    await client.request(`/api/v1/connectors/${seed.connectorId}`,'PUT',{config:{...seed.config,label:'Synthetic renamed Slack API'}});
    const id=randomUUID(),stale=await client.request('/api/v1/jobs','POST',{runId:id,threadId:id,prompt:'Reject stale native authority.',connectorIds:[],workflow:'chat-scan',chatSource:{connectionId:seed.source.id,sourceGeneration:seed.source.incarnation,expectedVersion:seed.source.version}});expect(stale.status).toBe(409);
    expect((await client.request(`/api/v1/chat-sources/${seed.source.id}/settings`,'PUT',{expectedVersion:seed.source.version,settings:seed.source.settings,nativeReadsConfirmed:true})).status).toBe(200);
    const source=(await data()).connections[0]!;expect((await run(source)).status).toBe('completed');expect((await data()).messages.some(message=>message.id!==ignored.id&&message.sourceId===ignored.sourceId&&message.status==='pending')).toBe(false);
  });
  it('rejects source-ID reuse, retains suppression after raw-cache removal and stops old schedules',async()=>{
    const seed=await seedSlackSource(client,slack,{automatic:true});await run(seed.source);const original=(await data()).messages.find(message=>message.kind==='customer-request')!;
    await client.request(`/api/v1/chat-sources/messages/${original.id}/reviews`,'POST',{expectedVersion:original.version,action:'ignore'});
    expect((await client.request(`/api/v1/chat-sources/${seed.source.id}`,'DELETE',{expectedVersion:seed.source.version,confirm:true})).status).toBe(200);
    expect((await(await client.request('/api/v1/schedules')).json()).value).toEqual([]);
    const created=await client.request('/api/v1/chat-sources','POST',{provider:'slack',connectorId:seed.connectorId,label:'Synthetic renewed native source',settings:seed.source.settings,nativeReadsConfirmed:true});expect(created.status).toBe(201);
    const renewed=(await created.json()).value.connections[0];expect(renewed.id).toBe(seed.source.id);expect(renewed.incarnation).not.toBe(seed.source.incarnation);
    const id=randomUUID();expect((await client.request('/api/v1/jobs','POST',{runId:id,threadId:id,prompt:'Reject the deleted native incarnation.',connectorIds:[],workflow:'chat-scan',chatSource:{connectionId:seed.source.id,sourceGeneration:seed.source.incarnation,expectedVersion:seed.source.version}})).status).toBe(409);
    await run(renewed);expect((await data()).messages.some(message=>message.sourceId===original.sourceId)).toBe(false);
    expect((await client.request(`/api/v1/connectors/${seed.connectorId}`,'DELETE')).status).toBe(200);
    expect((await(await client.request('/api/v1/schedules')).json()).value.every((schedule:{enabled:boolean})=>!schedule.enabled)).toBe(true);
  });
  it('merges bounded private native mailbox/chat triage without entering shared customer or other-owner context',async()=>{
    const seed=await seedSlackSource(client,slack,{allowPrivate:true,conversationIds:[slack.privateId],privateTriage:true});await run(seed.source);
    const native=mailboxFixture('outlook');
    try{
      const source=await seedMailbox(server,client,'outlook',{privateTriage:true}),text=(await data()).messages[0]!.text;
      native.setMessages([native.message('synthetic-cross-source-copy',`${text}\n> Older quoted context.`)]);
      const mailboxJob=randomUUID();expect((await client.request('/api/v1/jobs','POST',{runId:mailboxJob,threadId:mailboxJob,prompt:'Read explicitly permitted native mail triage.',connectorIds:[],workflow:'mailbox-scan',mailbox:{connectionId:source.connectionId,expectedVersion:1}})).status).toBe(202);
      await expect.poll(async()=>(await(await client.request(`/api/v1/jobs/${mailboxJob}`)).json()).value.status).toBe('completed');
      const today=new Date().toISOString().slice(0,10),id=randomUUID();expect((await client.request('/api/v1/jobs','POST',{runId:id,threadId:id,prompt:'Save an explicitly private return-window review.',connectorIds:[],workflow:'daily-brief',daily:{kind:'return',timezone:'UTC',from:today,through:today}})).status).toBe(202);
      await expect.poll(async()=>(await(await client.request(`/api/v1/jobs/${id}`)).json()).value.status).toBe('completed');
      const result=(await(await client.request('/api/v1/daily-runs')).json()).value[0],triage=result.sections.find((section:{title:string})=>section.title==='Private native message triage');expect(triage.items).toHaveLength(1);expect(triage.items[0]).toContain('2 observation(s)');expect(triage.items[0]).not.toContain('Older quoted context');expect(triage.items[0]).toContain('Native mailbox');expect(triage.items[0]).toContain('Native chat');
      expect((await(await client.request('/api/v1/follow-ups')).json()).value).toEqual([]);
    }finally{native.close();}
  });
});
