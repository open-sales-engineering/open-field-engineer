import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {testServer,TestClient,testRepository} from '../support/server';
import {githubWorkFixture,seedGitHubWork} from '../support/github-work';

describe('repository-pinned native responsibilities and feedback checks',()=>{
  let server:Awaited<ReturnType<typeof testServer>>,fixture:Awaited<ReturnType<typeof githubWorkFixture>>,client:TestClient,seed:Awaited<ReturnType<typeof seedGitHubWork>>;
  beforeAll(async()=>{server=await testServer();fixture=await githubWorkFixture();client=new TestClient(server.origin);await client.login();seed=await seedGitHubWork(client,fixture);},30_000);
  afterAll(async()=>{await fixture.close();await server.close();});
  async function run(source=seed.source){
    const id=randomUUID(),admitted=await client.request('/api/v1/jobs','POST',{runId:id,threadId:id,prompt:'Acquire native responsibilities only within the configured repository.',connectorIds:[],workflow:'github-work',githubWork:{sourceId:source.id,expectedVersion:source.version}});
    if(admitted.status!==202)return{admission:admitted.status,...(await admitted.json()).error};
    await expect.poll(async()=>(await(await client.request(`/api/v1/jobs/${id}`)).json()).value.status,{timeout:10_000}).toMatch(/completed|failed|cancelled/);
    return(await(await client.request(`/api/v1/jobs/${id}`)).json()).value;
  }
  async function items(){return(await(await client.request('/api/v1/github-work/items')).json()).value;}
  it('requires explicit fixed-read consent without granting generic model operations',async()=>{
    const missing=await client.request('/api/v1/github-work/sources','POST',{connectorId:seed.connectorId,expectedVersion:seed.source.version,settings:seed.source.settings});expect(missing.status).toBe(400);
    const state=(await(await client.request('/api/v1/state')).json()).value;expect(state.connectors.find((row:{id:string})=>row.id===seed.connectorId).allowedTools).toEqual(['get_issue']);
    expect((await run()).status).toBe('completed');
    const rows=await items();expect(rows.find((row:{number:number})=>row.number===1).reasons).toEqual(['assigned']);
    expect(rows.find((row:{number:number})=>row.number===2)).toMatchObject({kind:'pull',reasons:['authored'],ci:'failure',score:90});
    expect(rows.find((row:{number:number})=>row.number===4).reasons).toEqual(['review-requested']);expect(rows.find((row:{number:number})=>row.number===3).score).toBe(0);
    expect((await(await client.request('/api/v1/reminders?closed=true')).json()).value).toHaveLength(3);
    for(const request of fixture.api.requests){expect(request.method).toBe('GET');expect(request.authorization).toBe('Bearer synthetic-github-work-token');const path=new URL(request.path,fixture.api.url);if(path.pathname==='/search/issues')expect(path.searchParams.get('q')).toContain(`repo:${fixture.repository} is:open`);}
    const count=fixture.api.requests.length,id=randomUUID();expect((await client.request('/api/v1/jobs','POST',{runId:id,threadId:id,prompt:'An ordinary generic API read still requires exact approval.',connectorIds:[seed.connectorId],workflow:'mcp-tool',integration:{connectorId:seed.connectorId,toolName:'get_issue',arguments:{issue_number:1}}})).status).toBe(202);
    await expect.poll(async()=>(await(await client.request(`/api/v1/jobs/${id}`)).json()).value.status).toBe('waiting_approval');expect(fixture.api.requests).toHaveLength(count);await client.request(`/api/v1/jobs/${id}/cancellations`,'POST');
  });
  it('keeps ignored/snoozed decisions and deletion tombstones across automatic discovery',async()=>{
    let rows=await items();const assigned=rows.find((row:{number:number})=>row.number===1),review=rows.find((row:{number:number})=>row.number===4);
    expect((await client.request(`/api/v1/github-work/items/${assigned.id}/decisions`,'POST',{expectedVersion:assigned.version,action:'ignore'})).status).toBe(200);
    expect((await client.request(`/api/v1/github-work/items/${review.id}/decisions`,'POST',{expectedVersion:review.version,action:'snooze',days:1})).status).toBe(200);
    const reminders=(await(await client.request('/api/v1/reminders?closed=true')).json()).value,own=reminders.find((row:{sourceRef:string})=>row.sourceRef.endsWith('/pull/2'));
    expect((await client.request(`/api/v1/reminders/${own.id}`,'DELETE',{expectedVersion:own.version})).status).toBe(200);
    expect((await run()).status).toBe('completed');rows=await items();expect(rows.find((row:{number:number})=>row.number===1).ignored).toBe(true);expect(rows.find((row:{number:number})=>row.number===4).snoozedUntil).toBeTruthy();
    expect((await(await client.request('/api/v1/reminders?closed=true')).json()).value.some((row:{sourceRef:string})=>row.sourceRef.endsWith('/pull/2'))).toBe(false);
    const schedule=await client.request('/api/v1/schedules','POST',{name:'Native responsibility schedule',intervalMinutes:15,enabled:true,startDelayMinutes:0,request:{runId:randomUUID(),threadId:randomUUID(),prompt:'Native automatic source scan.',connectorIds:[],workflow:'github-work',githubWork:{sourceId:seed.source.id,expectedVersion:seed.source.version}}});expect(schedule.status).toBe(201);
  });
  it('scores current cached native work in daily priorities without reviving snoozes or ignores',async()=>{
    const id=randomUUID();expect((await client.request('/api/v1/jobs','POST',{runId:id,threadId:id,prompt:'Score saved daily priorities.',connectorIds:[],workflow:'daily-brief',daily:{kind:'morning',timezone:'UTC'}})).status).toBe(202);
    await expect.poll(async()=>(await(await client.request(`/api/v1/jobs/${id}`)).json()).value.status).toBe('completed');
    const daily=(await(await client.request('/api/v1/daily-runs')).json()).value[0],native=daily.priorities.filter((row:{kind:string})=>row.kind==='github');expect(native).toHaveLength(1);expect(native[0].title).toBe('Synthetic own PR needs CI repair');
  });
  it('reports paging and fails conflicting repository/commit/identity evidence without replacing prior cache',async()=>{
    fixture.setIncomplete(true);const partial=await run();expect(partial.status).toBe('completed');expect(partial.result.partial).toBe(true);expect(partial.result.warnings.length).toBeGreaterThan(0);fixture.setIncomplete(false);
    const before=JSON.stringify(await items());fixture.setWrongRepo(true);expect((await run()).error.code).toBe('OFE_ISSUE_SCOPE');fixture.setWrongRepo(false);expect(JSON.stringify(await items())).toBe(before);
    fixture.setWrongSha(true);expect((await run()).error.code).toBe('OFE_GITHUB_CI_SCOPE');fixture.setWrongSha(false);expect(JSON.stringify(await items())).toBe(before);
    fixture.setActor({id:303,login:'synthetic-different-self'});expect((await run()).error.code).toBe('OFE_GITHUB_IDENTITY');fixture.setActor(fixture.self);
    fixture.setUnavailable(true);expect((await run()).error.code).toBe('OFE_API_HTTP');fixture.setUnavailable(false);
  });
  it('matches exact native issue references and resolves shared feedback only after fresh explicit review',async()=>{
    const accountId=randomUUID(),callId=randomUUID(),feedbackId=randomUUID(),quote='The synthetic customer needs a configurable retention policy.';
    await client.request('/api/v1/workspace/mutations','POST',{type:'save-account',id:accountId,name:'Synthetic issue-check customer',industry:'',website:'',notes:''});
    await client.request('/api/v1/workspace/mutations','POST',{type:'save-engagement',id:callId,accountId,title:'Synthetic feedback call',kind:'evaluation',date:'2026-01-05',notes:''});
    const transcript=(await(await client.request(`/api/v1/calls/${callId}/transcripts`,'POST',{content:quote,sourceType:'manual'})).json()).value[0],repository=await testRepository(server,client),issueUrl=fixture.issues.get(9)!.html_url;
    await repository.transaction(client=>client.query('INSERT INTO customer_feedback(workspace_id,id,account_id,call_id,transcript_id,body,source_quote,source_fingerprint,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',[repository.principal.workspaceId,feedbackId,accountId,callId,transcript.id,{type:'feature-request',title:'Synthetic retention policy feedback',detail:'Original explicitly quoted customer request.',status:'linked',issueUrl},quote,randomUUID(),repository.principal.user.id]));
    const saved=await client.request('/api/v1/github-work/sources','POST',{id:seed.source.id,connectorId:seed.connectorId,expectedVersion:seed.source.version,nativeReadsConfirmed:true,settings:{...seed.source.settings,feedbackChecks:true}});expect(saved.status).toBe(201);seed.source=(await saved.json()).value[0];
    expect((await run()).status).toBe('completed');
    const checks=(await(await client.request('/api/v1/github-work/feedback-checks')).json()).value,check=checks[0];expect(check).toMatchObject({feedbackId,nativeState:'closed',status:'pending'});expect(check.releases).toHaveLength(1);expect(check.releases[0].quote).toContain(issueUrl);
    expect((await(await client.request('/api/v1/feedback')).json()).value[0].status).toBe('linked');
    fixture.issues.set(9,fixture.issue(9,'Synthetic reopened issue'));
    expect((await client.request(`/api/v1/github-work/feedback-checks/${check.id}/reviews`,'POST',{expectedVersion:check.version,action:'resolve',confirm:true})).status).toBe(409);
    fixture.issues.set(9,fixture.issue(9,'Synthetic closed feedback issue',{closed:true}));
    expect((await client.request(`/api/v1/github-work/feedback-checks/${check.id}/reviews`,'POST',{expectedVersion:check.version,action:'resolve',confirm:true})).status).toBe(200);
    expect((await(await client.request('/api/v1/feedback')).json()).value[0]).toMatchObject({status:'resolved',resolutionEvidence:{issueUrl,basis:'user-reviewed-native-issue-closure'}});
    expect(fixture.api.requests.every(request=>request.method==='GET')).toBe(true);
    const resolved=(await(await client.request('/api/v1/feedback')).json()).value[0];
    expect((await client.request(`/api/v1/feedback/${feedbackId}`,'PATCH',{expectedVersion:resolved.version,status:'reviewed'})).status).toBe(200);
    expect((await(await client.request('/api/v1/feedback')).json()).value[0].resolutionEvidence).toBeUndefined();
  });
  it('distinguishes proved closure from missing search results and stops cancelled acquisition',async()=>{
    fixture.issues.set(4,fixture.issue(4,'Synthetic requested PR review',{pull:true,closed:true}));fixture.setSearchOmissions([4]);expect((await run()).status).toBe('completed');fixture.setSearchOmissions([]);
    expect((await items()).find((row:{number:number})=>row.number===4)).toMatchObject({state:'closed',score:0});
    expect((await(await client.request('/api/v1/reminders?closed=true')).json()).value.find((row:{sourceRef:string})=>row.sourceRef.endsWith('/pull/4')).status).toBe('dismissed');
    const before=JSON.stringify(await items()),count=fixture.api.requests.length,id=randomUUID();fixture.api.setDelay(300);
    expect((await client.request('/api/v1/jobs','POST',{runId:id,threadId:id,prompt:'Cancel this native acquisition.',connectorIds:[],workflow:'github-work',githubWork:{sourceId:seed.source.id,expectedVersion:seed.source.version}})).status).toBe(202);
    await expect.poll(()=>fixture.api.requests.length).toBeGreaterThan(count);await client.request(`/api/v1/jobs/${id}/cancellations`,'POST');
    await expect.poll(async()=>(await(await client.request(`/api/v1/jobs/${id}`)).json()).value.status).toBe('cancelled');fixture.api.setDelay(0);expect(JSON.stringify(await items())).toBe(before);
  });
  it('keeps private sources, queues, checks and mutation authority owner-bound',async()=>{
    const invite=(await(await client.request('/api/v1/invitations','POST',{email:'github-native-peer@example.test',role:'member'})).json()).value,peer=new TestClient(server.origin);await peer.acceptInvitation(new URL(invite.url).searchParams.get('invite')!,'Synthetic native-work peer');
    for(const path of['sources','items','feedback-checks'])expect((await(await peer.request(`/api/v1/github-work/${path}`)).json()).value).toEqual([]);
    expect((await peer.request('/api/v1/jobs','POST',{runId:randomUUID(),threadId:randomUUID(),prompt:'Attempt another owner source.',connectorIds:[],workflow:'github-work',githubWork:{sourceId:seed.source.id,expectedVersion:seed.source.version}})).status).toBe(404);
  });
  it('rotates bounded verification of missing previously open items instead of starving older cache',async()=>{
    const repository=await testRepository(server,client),base=(await items()).find((row:{number:number})=>row.number===1);
    await repository.transaction(async client=>{
      for(let number=20;number<=30;number++){
        const native=fixture.issue(number,`Synthetic older assigned issue ${number}`,{assigned:true});fixture.issues.set(number,native);
        const id=`00000000-0000-4000-8000-${String(number).padStart(12,'0')}`;
        await client.query('INSERT INTO native_github_work(workspace_id,user_id,id,source_id,number,body) VALUES($1,$2,$3,$4,$5,$6)',[repository.principal.workspaceId,repository.principal.user.id,id,seed.source.id,number,{...base,id,number,title:native.title,url:native.html_url,checkedAt:'2020-01-01T00:00:00.000Z',sourceVersion:seed.source.version,reasons:['assigned'],state:'open'}]);
      }
    });
    const oldReads=()=>fixture.api.requests.filter(request=>new URL(request.path,fixture.api.url).pathname.endsWith('/issues/30')).length;
    expect((await run()).status).toBe('completed');expect(oldReads()).toBe(0);
    expect((await run()).status).toBe('completed');expect(oldReads()).toBe(1);
  });
  it('invalidates old credentials/configuration and pauses schedules when policy changes',async()=>{
    const before=fixture.api.requests.length;
    expect((await client.request(`/api/v1/connectors/${seed.connectorId}`,'PUT',{config:{...seed.config,label:'Synthetic renamed connection'}})).status).toBe(200);
    const stale=await run();expect(stale.admission).toBe(409);expect(stale.code).toBe('OFE_GITHUB_STALE');expect(fixture.api.requests).toHaveLength(before);
    const renewed=await client.request('/api/v1/github-work/sources','POST',{id:seed.source.id,connectorId:seed.connectorId,expectedVersion:seed.source.version,nativeReadsConfirmed:true,settings:seed.source.settings});expect(renewed.status).toBe(201);
    expect((await(await client.request('/api/v1/schedules')).json()).value.every((row:{name:string;enabled:boolean})=>row.name!=='Native responsibility schedule'||!row.enabled)).toBe(true);
  });
  it('rejects a deleted/recreated source target even when its numeric version is reused',async()=>{
    const separate=await seedGitHubWork(client,fixture,{reminders:false}),count=fixture.api.requests.length,id=randomUUID();fixture.api.setDelay(600);
    expect((await client.request('/api/v1/jobs','POST',{runId:id,threadId:id,prompt:'Keep the original immutable native target.',connectorIds:[],workflow:'github-work',githubWork:{sourceId:separate.source.id,expectedVersion:1}})).status).toBe(202);
    await expect.poll(()=>fixture.api.requests.length).toBeGreaterThan(count);
    expect((await client.request(`/api/v1/github-work/sources/${separate.source.id}`,'DELETE',{expectedVersion:1})).status).toBe(200);
    const repository=await testRepository(server,client),config=(await repository.getConnector(separate.connectorId))!;
    await repository.saveConfig('connector',{...config,repository:'other-synthetic-owner/different-repository'});
    expect((await client.request('/api/v1/github-work/sources','POST',{id:separate.source.id,connectorId:separate.connectorId,expectedVersion:0,nativeReadsConfirmed:true,settings:separate.source.settings})).status).toBe(201);
    await expect.poll(async()=>(await(await client.request(`/api/v1/jobs/${id}`)).json()).value.status).toBe('failed');fixture.api.setDelay(0);
    expect((await(await client.request(`/api/v1/jobs/${id}`)).json()).value.error.code).toBe('OFE_GITHUB_STALE');expect((await items()).some((row:{sourceId:string})=>row.sourceId===separate.source.id)).toBe(false);
  });
});
