import {afterEach,beforeEach,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import type {RunRequest} from '@ofe/contracts';
import {jobSummarySchema} from '@ofe/contracts/runtime';
import {testServer,TestClient,testRepository} from '../support/server';
import {nativeFixture,seedNativeConnections} from '../support/native';

describe('native CRM identities/team actions and customer issue publication',()=>{
  let server:Awaited<ReturnType<typeof testServer>>,native:Awaited<ReturnType<typeof nativeFixture>>,client:TestClient,ids:Awaited<ReturnType<typeof seedNativeConnections>>;
  beforeEach(async()=>{server=await testServer();native=await nativeFixture();client=new TestClient(server.origin);await client.login();ids=await seedNativeConnections(client,native);});
  afterEach(async()=>{await server.close();await native.close();});
  async function run(input:Partial<RunRequest>,approve=true){
    const id=randomUUID();const response=await client.request('/api/v1/jobs','POST',{runId:id,threadId:randomUUID(),accountId:ids.accountId,prompt:'Synthetic source-bound native operation.',connectorIds:[],...input});
    expect(response.status,JSON.stringify(await response.clone().json())).toBe(202);
    await expect.poll(async()=>{
      const job=jobSummarySchema.parse((await(await client.request(`/api/v1/jobs/${id}`)).json()).value);
      if(job.status==='waiting_approval'&&job.approval)await client.request(`/api/v1/jobs/${id}/decisions`,'POST',{callId:job.approval.callId,approved:approve});
      return job.status;
    },{timeout:15_000}).toMatch(/completed|failed|cancelled/);
    return jobSummarySchema.parse((await(await client.request(`/api/v1/jobs/${id}`)).json()).value);
  }
  async function source(purpose:NonNullable<RunRequest['native']>['purpose'],options:Partial<NonNullable<RunRequest['native']>>={}){
    return run({workflow:'native-source',native:{purpose,connectorId:purpose.startsWith('crm-')?ids.salesforceId:ids.githubId,teamAction:'inspect',...options}});
  }
  async function pin(){
    const job=await source('crm-lookup');expect(job.status).toBe('completed');const id=job.result?.native;
    expect(id).toHaveProperty('proposalId');const proposal=(await(await client.request(`/api/v1/crm/proposals?accountId=${ids.accountId}`)).json()).value[0];
    expect((await client.request(`/api/v1/crm/proposals/${proposal.id}/reviews`,'POST',{action:'apply',candidateId:native.account})).status).toBe(200);
  }
  async function actions(){return(await(await client.request(`/api/v1/native-actions?accountId=${ids.accountId}`)).json()).value;}
  async function feedback(){
    const callId=randomUUID(),id=randomUUID();await client.request('/api/v1/workspace/mutations','POST',{type:'save-engagement',id:callId,accountId:ids.accountId,title:'Synthetic issue evidence call',kind:'discovery',date:'2026-03-16',notes:''});
    const quote='The synthetic export workflow should preserve the selected retention setting.';
    const transcript=(await(await client.request(`/api/v1/calls/${callId}/transcripts`,'POST',{content:quote,sourceType:'manual'})).json()).value[0];
    const repo=await testRepository(server,client);await repo.transaction(client=>client.query('INSERT INTO customer_feedback(workspace_id,id,account_id,call_id,transcript_id,body,source_quote,source_fingerprint,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',[repo.principal.workspaceId,id,ids.accountId,callId,transcript.id,{type:'bug',title:'Synthetic retention export defect',detail:'Synthetic reviewed feedback with exact evidence.',status:'reviewed'},quote,randomUUID(),repo.principal.user.id]));
    return{id,expectedFeedbackVersion:1};
  }
  it('builds exact native account/opportunity queries and rejects cross-account amount proof',async()=>{
    await pin();const commercial=await source('crm-commercial');expect(commercial.status).toBe('completed');
    let account=(await(await client.request('/api/v1/state')).json()).value.workspace.accounts[0];expect(account.commercial.totals).toEqual({EUR:1500});
    expect(native.api.requests.filter(request=>request.path.includes('/query?')).every(request=>!new URL(request.path,native.api.url).searchParams.get('q')?.includes('AnnualRevenue'))).toBe(true);
    native.setWrongParent(true);expect((await source('crm-commercial')).error?.code).toBe('OFE_CRM_PARENT');
    account=(await(await client.request('/api/v1/state')).json()).value.workspace.accounts[0];expect(account.commercial.totals).toEqual({EUR:1500});
  });
  it('assigns/removes only the native credential owner using observed role choices and durable one-use previews',async()=>{
    await pin();const prepared=await source('crm-team',{teamAction:'assign',role:'Synthetic partner'});expect(prepared.status).toBe('completed');expect(native.members).toHaveLength(0);
    let action=(await actions())[0];expect(action.preview.body).toMatchObject({AccountId:native.account,UserId:native.user,TeamMemberRole:'Synthetic partner'});
    const confirmed=await run({workflow:'native-action',nativeAction:{id:action.id,expectedVersion:action.version,confirmed:true,reconcile:false}});expect(confirmed.status).toBe('completed');expect(native.members).toHaveLength(1);
    expect((await client.request('/api/v1/jobs','POST',{runId:randomUUID(),threadId:randomUUID(),accountId:ids.accountId,prompt:'Do not replay.',connectorIds:[],workflow:'native-action',nativeAction:{id:action.id,expectedVersion:action.version,confirmed:true}})).status).toBe(409);
    expect((await source('crm-team',{teamAction:'unassign'})).status).toBe('completed');action=(await actions())[0];
    expect((await run({workflow:'native-action',nativeAction:{id:action.id,expectedVersion:action.version,confirmed:true,reconcile:false}})).status).toBe('completed');expect(native.members).toEqual([]);
    const repo=await testRepository(server,client);const audit=await repo.transaction(client=>client.query("SELECT action,metadata FROM audit_events WHERE workspace_id=$1 AND action LIKE 'native.crm-team-%' ORDER BY created_at",[repo.principal.workspaceId]));
    expect(audit.rows.map(row=>row.action)).toEqual(['native.crm-team-assign.confirmed','native.crm-team-unassign.confirmed']);
  },15_000);
  it('does not send an action on denial and blocks stale credential/source previews',async()=>{
    await pin();await source('crm-team',{teamAction:'assign',role:'Synthetic partner'});const action=(await actions())[0];
    const denied=await run({workflow:'native-action',nativeAction:{id:action.id,expectedVersion:action.version,confirmed:true,reconcile:false}},false);expect(denied.status).toBe('cancelled');expect(native.members).toHaveLength(0);
    const repo=await testRepository(server,client);await repo.saveSecret(ids.salesforceId,'api-key','synthetic-rotated-token');
    expect((await client.request('/api/v1/jobs','POST',{runId:randomUUID(),threadId:randomUUID(),accountId:ids.accountId,prompt:'Reject stale credential proof.',connectorIds:[],workflow:'native-action',nativeAction:{id:action.id,expectedVersion:action.version,confirmed:true}})).status).toBe(409);
    expect(native.members).toHaveLength(0);
  });
  it('records an uncertain native effect and reconciles observed state without repeating its write',async()=>{
    await pin();await source('crm-team',{teamAction:'assign',role:'Synthetic partner'});let action=(await actions())[0];native.setUncertain(true);
    expect((await run({workflow:'native-action',nativeAction:{id:action.id,expectedVersion:action.version,confirmed:true,reconcile:false}})).status).toBe('failed');expect(native.members).toHaveLength(1);
    action=(await actions())[0];expect(action.status).toBe('unknown');const writes=native.api.requests.filter(request=>request.method==='POST').length;
    await client.request('/api/v1/workspace/mutations','POST',{type:'save-account',id:ids.accountId,name:'Synthetic customer edited after uncertain dispatch',industry:'',website:'',notes:'Newer source context must remain intact.'});
    native.setUncertain(false);expect((await run({workflow:'native-action',nativeAction:{id:action.id,expectedVersion:action.version,confirmed:true,reconcile:true}})).status).toBe('completed');
    expect((await actions())[0].status).toBe('completed');expect(native.api.requests.filter(request=>request.method==='POST')).toHaveLength(writes);
    expect((await(await client.request('/api/v1/state')).json()).value.workspace.accounts[0].notes).toBe('Newer source context must remain intact.');
  });
  it('verifies a canonical customer plan, publishes only bound call notes and prevents duplicate comments',async()=>{
    expect((await source('plan-verify',{issueUrl:'https://github.com/synthetic-owner/workspace-notes/issues/7',expectedPlanVersion:0})).status).toBe('completed');
    const callId=randomUUID();await client.request('/api/v1/workspace/mutations','POST',{type:'save-engagement',id:callId,accountId:ids.accountId,title:'Synthetic reviewed call',kind:'discovery',date:'2026-03-16',notes:''});
    const doc=(await(await client.request('/api/v1/documents','POST',{accountId:ids.accountId,title:'Synthetic committed call notes',path:`call-notes/${callId}.md`,kind:'call-notes',content:'# Synthetic reviewed notes\n\nA recorded evaluation plan was discussed.'})).json()).value;
    const call=(await(await client.request('/api/v1/state')).json()).value.workspace.engagements[0];
    await client.request(`/api/v1/documents/${doc.id}/call-links`,'POST',{expectedVersion:doc.version,callId,expectedCallUpdatedAt:call.updatedAt,kind:'notes'});
    expect((await source('plan-note',{callId,expectedPlanVersion:1})).status).toBe('completed');const action=(await actions())[0];
    expect(native.comments).toHaveLength(0);expect((await run({workflow:'native-action',nativeAction:{id:action.id,expectedVersion:action.version,confirmed:true,reconcile:false}})).status).toBe('completed');
    expect(native.comments[0]?.body).toContain('open-field-engineer-action:');expect(native.comments[0]?.body).toContain('A recorded evaluation plan');
    expect((await source('plan-note',{callId,expectedPlanVersion:1})).error?.code).toBe('OFE_NATIVE_DUPLICATE');
  });
  it('finds and explicitly links only repository/type-verified feedback issue evidence',async()=>{
    const evidence=await feedback();native.setIssues([native.issue(91,'Synthetic retention export defect','Observed synthetic issue','Bug')]);
    const found=await source('feedback-search',{feedbackId:evidence.id,expectedFeedbackVersion:1,issueType:'Bug'});expect(found.status).toBe('completed');
    expect(new URL(native.api.requests.find(request=>request.path.startsWith('/search/issues'))!.path,native.api.url).searchParams.get('q')).toContain('repo:synthetic-owner/workspace-notes is:issue');
    expect((await client.request(`/api/v1/feedback/${evidence.id}/native-issue-links`,'POST',{jobId:found.id,issueNumber:999,expectedVersion:1})).status).toBe(409);
    expect((await client.request(`/api/v1/feedback/${evidence.id}/native-issue-links`,'POST',{jobId:found.id,issueNumber:91,expectedVersion:1})).status).toBe(200);
    expect((await(await client.request('/api/v1/feedback')).json()).value[0]).toMatchObject({status:'linked',issueUrl:'https://github.com/synthetic-owner/workspace-notes/issues/91'});
  });
  it('creates a classified native issue only after exact confirmation and reconciles uncertain creation',async()=>{
    const evidence=await feedback();const preview=await source('feedback-issue',{feedbackId:evidence.id,expectedFeedbackVersion:1,issueType:'Bug'});expect(preview.status).toBe('completed');
    let action=(await actions())[0];expect(native.issues).toHaveLength(0);native.setUncertain(true);
    expect((await run({workflow:'native-action',nativeAction:{id:action.id,expectedVersion:action.version,confirmed:true,reconcile:false}})).status).toBe('failed');expect(native.issues).toHaveLength(1);
    action=(await actions())[0];native.setUncertain(false);
    const reconciled=await run({workflow:'native-action',nativeAction:{id:action.id,expectedVersion:action.version,confirmed:true,reconcile:true}});expect(reconciled.status).toBe('completed');expect(native.issues).toHaveLength(1);
    expect((await(await client.request('/api/v1/feedback')).json()).value[0].issueUrl).toContain('/issues/101');
    const invitation=(await(await client.request('/api/v1/invitations','POST',{email:'native-peer@example.test',role:'admin'})).json()).value;const peer=new TestClient(server.origin);await peer.acceptInvitation(new URL(invitation.url).searchParams.get('invite')!,'Synthetic native peer');
    expect((await(await peer.request('/api/v1/native-actions')).json()).value).toEqual([]);
    expect((await peer.request('/api/v1/jobs','POST',{runId:randomUUID(),threadId:randomUUID(),accountId:ids.accountId,prompt:'Must not use another owner action.',connectorIds:[],workflow:'native-action',nativeAction:{id:action.id,expectedVersion:action.version,confirmed:true,reconcile:true}})).status).toBe(409);
  });
});
