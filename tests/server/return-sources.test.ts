import {afterEach,beforeEach,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {testServer,TestClient,testRepository} from '../support/server';
import {slackChatFixture,seedSlackSource} from '../support/chat';
import {mailboxFixture,seedMailbox} from '../support/mailbox';
import {githubWorkFixture,seedGitHubWork} from '../support/github-work';
import {apiFixture} from '../support/api';
import {JobService} from '../../apps/server/src/jobs';
import {returnSourceOptionsSchema,nativeWorkSourceSchema} from '@ofe/contracts/domain';

describe('live private multi-source return coordination and durable parent cancellation',()=>{
  let server:Awaited<ReturnType<typeof testServer>>,client:TestClient,slack:Awaited<ReturnType<typeof slackChatFixture>>,mail:ReturnType<typeof mailboxFixture>,github:Awaited<ReturnType<typeof githubWorkFixture>>,feed:Awaited<ReturnType<typeof apiFixture>>;
  beforeEach(async()=>{server=await testServer({OFE_GOOGLE_CLIENT_ID:'synthetic-return-client',OFE_GOOGLE_CLIENT_SECRET:'synthetic-return-secret'});client=new TestClient(server.origin);await client.login();slack=await slackChatFixture();mail=mailboxFixture('google');github=await githubWorkFixture();feed=await apiFixture();});
  afterEach(async()=>{await server.close();mail.close();await Promise.all([slack.close(),github.close(),feed.close()]);});
  async function seed(all=false){
    const chat=await seedSlackSource(client,slack,{privateTriage:true});
    if(all){mail.setMessages([mail.message('synthetic-live-return-mail','Please review the synthetic live return evidence and owner checklist.')]);await seedMailbox(server,client,'google',{privateTriage:true});await seedGitHubWork(client,github);}
    const today=new Date().toISOString().slice(0,10),releaseId=randomUUID();
    feed.setReply({version:'https://jsonfeed.org/version/1.1',items:[{id:'synthetic-live-release',title:'Synthetic live public release',url:'https://releases.example.test/synthetic-live',content_text:'Observed synthetic public release note.',date_published:`${today}T08:00:00Z`}]});
    expect((await client.request('/api/v1/releases/sources','POST',{id:releaseId,name:'Synthetic live return feed',url:feed.url,format:'json-feed',enabled:true})).status).toBe(201);
    const options=returnSourceOptionsSchema.parse((await(await client.request('/api/v1/daily-source-options')).json()).value),release=options.releases.find(source=>source.id===releaseId);
    if(!release)throw new Error('Synthetic live feed was not returned by the real source catalog.');
    const workSources=options.workSources.map(option=>nativeWorkSourceSchema.parse(option.source)).toSorted((a,b)=>Number(a.kind==='mailbox')-Number(b.kind==='mailbox'));
    return{chat,today,workSources,releases:[{id:releaseId,version:release.version}]};
  }
  async function submit(sources:Awaited<ReturnType<typeof seed>>,continueOnError=false,extra:Record<string,unknown>={}){
    const id=randomUUID(),created=await client.request('/api/v1/jobs','POST',{runId:id,threadId:id,prompt:'Build an actual live return review with exact source grants and per-source coverage.',connectorIds:[],workflow:'daily-brief',daily:{kind:'return',timezone:'UTC',from:sources.today,through:sources.today,weekdaysOnly:false,dueHour:0,leave:[],returnSources:{workSources:sources.workSources,releases:sources.releases,continueOnError,confirmed:true}},...extra});
    return{id,created};
  }
  async function finish(id:string){await expect.poll(async()=>(await(await client.request(`/api/v1/jobs/${id}`)).json()).value.status,{timeout:20_000}).toMatch(/completed|failed|cancelled/);return(await(await client.request(`/api/v1/jobs/${id}`)).json()).value;}
  async function batch(id:string){return(await(await client.request('/api/v1/source-admissions')).json()).value.find((batch:{id:string})=>batch.id===id);}
  it('drains three real native source tasks under the parent capacity limit, refreshes the actual feed, and saves scoped private triage',async()=>{
    const sources=await seed(true),{id,created}=await submit(sources);expect(created.status,JSON.stringify(await created.clone().json())).toBe(202);
    const job=await finish(id);expect(job.status,JSON.stringify(job.error)).toBe('completed');const result=(await(await client.request('/api/v1/daily-runs')).json()).value[0],sourceBatch=await batch(id);
    expect(result.sourceBatchId).toBe(id);expect(sourceBatch.parentJobId).toBe(id);expect(sourceBatch.entries).toHaveLength(3);expect(sourceBatch.entries.every((entry:{status:string})=>entry.status==='completed')).toBe(true);
    expect(result.sections.find((section:{title:string})=>section.title==='Selected live product releases').items).toContain('Synthetic live public release / ga');
    expect(result.sections.find((section:{title:string})=>section.title==='Private native message triage').items.length).toBeGreaterThan(0);
    expect(slack.api.requests.length).toBeGreaterThan(0);expect(mail.requests.length).toBeGreaterThan(0);expect(github.api.requests.length).toBeGreaterThan(0);expect(feed.requests).toHaveLength(1);
    expect((await(await client.request('/api/v1/follow-ups')).json()).value).toEqual([]);expect((await(await client.request('/api/v1/state')).json()).value.workspace.engagements).toEqual([]);
    const repository=await testRepository(server,client),entry=(await repository.transaction(db=>db.query('SELECT body FROM source_admission_entries WHERE workspace_id=$1 AND user_id=$2 AND batch_id=$3 LIMIT 1',[client.workspaceId,repository.principal.user.id,id]))).rows[0];
    expect((await client.request('/api/v1/jobs','POST',{...entry.body.request,runId:randomUUID(),threadId:randomUUID()})).status).toBe(409);
  },25_000);
  it.each([false,true])('keeps failed live feeds explicit under continueOnError=%s and never labels old cached feed data as fresh',async continueOnError=>{
    const sources=await seed(),refreshId=randomUUID();expect((await client.request('/api/v1/jobs','POST',{runId:refreshId,threadId:refreshId,prompt:'Capture a real prior public feed cache for the failed-source boundary.',connectorIds:[],workflow:'release-refresh',release:{sourceId:sources.releases[0]!.id,releaseIds:[]}})).status).toBe(202);expect((await finish(refreshId)).status).toBe('completed');
    expect((await(await client.request('/api/v1/releases')).json()).value.releases).toHaveLength(1);feed.setReply({error:'Synthetic live feed failure'},503);
    const {id,created}=await submit(sources,continueOnError);expect(created.status).toBe(202);const job=await finish(id);expect(job.status).toBe(continueOnError?'completed':'failed');
    const runs=(await(await client.request('/api/v1/daily-runs')).json()).value;expect(runs).toHaveLength(continueOnError?1:0);
    if(continueOnError){expect(runs[0].sections.find((section:{title:string})=>section.title==='Explicit live-source partial outcomes').items[0]).toContain('OFE_FEED_HTTP');expect(runs[0].sections.find((section:{title:string})=>section.title==='Selected live product releases').items).toEqual([]);}
  },20_000);
  it('cancels the parent, queued schedules and active native children atomically and blocks child replay outside its parent',async()=>{
    const sources=await seed(true);slack.api.setDelay(600);github.api.setDelay(600);
    const {id,created}=await submit(sources);expect(created.status).toBe(202);
    await expect.poll(async()=>(await batch(id))?.entries.length).toBe(3);await expect.poll(()=>slack.api.requests.length+github.api.requests.length).toBeGreaterThan(0);
    expect((await client.request(`/api/v1/jobs/${id}/cancellations`,'POST')).status).toBe(200);
    expect((await finish(id)).status).toBe('cancelled');expect((await batch(id)).status).toBe('cancelled');
    const repository=await testRepository(server,client),rows=(await repository.transaction(db=>db.query('SELECT s.is_enabled,s.pending_request,e.body FROM source_admission_entries e JOIN task_schedules s ON s.workspace_id=e.workspace_id AND s.user_id=e.user_id AND s.id=e.schedule_id WHERE e.workspace_id=$1 AND e.user_id=$2 AND e.batch_id=$3',[client.workspaceId,repository.principal.user.id,id]))).rows;
    expect(rows.every(row=>!row.is_enabled&&!row.pending_request)).toBe(true);
    expect((await client.request('/api/v1/jobs','POST',{...rows[0].body.request,runId:randomUUID(),threadId:randomUUID()})).status).toBe(409);expect((await(await client.request('/api/v1/daily-runs')).json()).value).toEqual([]);
  },20_000);
  it('reconciles an interrupted parent without resuming its queued source authority',async()=>{
    const sources=await seed(true);slack.api.setDelay(900);github.api.setDelay(900);
    const {id,created}=await submit(sources);expect(created.status).toBe(202);await expect.poll(async()=>(await batch(id))?.entries.length).toBe(3);
    const repository=await testRepository(server,client);
    await repository.transaction(db=>db.query("UPDATE jobs SET lease_expires_at=now()-interval '1 second' WHERE workspace_id=$1 AND user_id=$2 AND id=$3",[client.workspaceId,repository.principal.user.id,id]));
    await new JobService().reconcile(repository);expect((await finish(id)).status).toBe('failed');expect((await batch(id)).status).toBe('cancelled');
    expect((await(await client.request('/api/v1/daily-runs')).json()).value).toEqual([]);
  },20_000);
  it('refuses a different native authorization before acquisition instead of substituting a reconnected source',async()=>{
    const sources=await seed(),repository=await testRepository(server,client),before=slack.api.requests.length;
    await repository.transaction(db=>db.query('UPDATE chat_connections SET authorization_generation=authorization_generation+1 WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[client.workspaceId,repository.principal.user.id,sources.chat.source.id]));
    const {created}=await submit(sources);expect(created.status).toBe(409);expect(slack.api.requests).toHaveLength(before);expect(feed.requests).toEqual([]);
  });
  it('does not replace all failed sources with a successful recorded-only return brief',async()=>{
    const sources=await seed();slack.setUnavailable(true);feed.setReply({error:'Synthetic unavailable public feed'},503);
    const {id,created}=await submit(sources,true);expect(created.status).toBe(202);const job=await finish(id);expect(job.status).toBe('failed');expect(job.error.code).toBe('OFE_RETURN_SOURCE_EMPTY');expect((await(await client.request('/api/v1/daily-runs')).json()).value).toEqual([]);
  },20_000);
  it('does not mix actual unselected private cache into the explicitly selected live triage',async()=>{
    const sources=await seed(),other=await slackChatFixture();
    try{
      other.messages.set(other.publicId,[other.message(99,`<@${other.self}> Please never mix the unselected-cache synthetic sentinel.`)]);
      const extra=await seedSlackSource(client,other,{privateTriage:true}),scanId=randomUUID();
      expect((await client.request('/api/v1/jobs','POST',{runId:scanId,threadId:scanId,prompt:'Populate a real separately authorized private cache.',connectorIds:[],workflow:'chat-scan',chatSource:{connectionId:extra.source.id,sourceGeneration:extra.source.incarnation,expectedVersion:extra.source.version}})).status).toBe(202);expect((await finish(scanId)).status).toBe('completed');
      expect(JSON.stringify((await(await client.request('/api/v1/chat-sources')).json()).value.messages)).toContain('unselected-cache synthetic sentinel');
      const {id,created}=await submit(sources);expect(created.status).toBe(202);expect((await finish(id)).status).toBe('completed');
      const report=(await(await client.request('/api/v1/daily-runs')).json()).value[0];expect(JSON.stringify(report.sections)).not.toContain('unselected-cache synthetic sentinel');
    }finally{await other.close();}
  },20_000);
  it('keeps a queued mailbox pinned to the original native authorization rather than collecting a newly signed-in account',async()=>{
    const sources=await seed(true);slack.api.setDelay(600);github.api.setDelay(600);
    const {id,created}=await submit(sources);expect(created.status).toBe(202);
    await expect.poll(async()=>(await batch(id))?.entries.find((entry:{source:{kind:string}})=>entry.source.kind==='mailbox')?.status).toBe('queued');
    const queued=(await batch(id)).entries.find((entry:{source:{kind:string}})=>entry.source.kind==='mailbox'),repository=await testRepository(server,client);
    await repository.transaction(db=>db.query('UPDATE mailbox_connections SET authorization_generation=authorization_generation+1 WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[client.workspaceId,repository.principal.user.id,queued.source.id]));
    expect((await finish(id)).status).toBe('failed');expect(mail.requests).toEqual([]);expect((await(await client.request('/api/v1/daily-runs')).json()).value).toEqual([]);
  },25_000);
  it('buckets actual release publication instants in the selected review timezone, not their UTC date prefix',async()=>{
    const sources=await seed(),previousDay=new Date(Date.parse(`${sources.today}T00:00:00Z`)-86400_000).toISOString().slice(0,10),id=randomUUID();
    feed.setReply({version:'https://jsonfeed.org/version/1.1',items:[{id:'synthetic-local-date-release',title:'Synthetic previous-local-date release',url:'https://releases.example.test/local-date',content_text:'Observed synthetic release instant.',date_published:`${sources.today}T00:30:00Z`}]});
    expect((await client.request('/api/v1/jobs','POST',{runId:id,threadId:id,prompt:'Use actual native publication time for the requested local-date window.',connectorIds:[],workflow:'daily-brief',daily:{kind:'return',timezone:'America/Los_Angeles',from:previousDay,through:previousDay,returnSources:{workSources:[],releases:sources.releases,confirmed:true}}})).status).toBe(202);
    expect((await finish(id)).status).toBe('completed');const daily=(await(await client.request('/api/v1/daily-runs')).json()).value[0];expect(daily.sections.find((section:{title:string})=>section.title==='Selected live product releases').items).toContain('Synthetic previous-local-date release / ga');
  });
});
