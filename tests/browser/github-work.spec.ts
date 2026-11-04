import {test,expect} from './fixtures';
import {TestClient,testRepository} from '../support/server';
import {githubWorkFixture,seedGitHubWork} from '../support/github-work';
import {randomUUID} from 'node:crypto';

test('native read consent, responsibility decisions and automatic scheduling stay explicit',async({page,backend})=>{
  const fixture=await githubWorkFixture();
  try{
    const owner=new TestClient(backend.origin);await owner.login();await seedGitHubWork(owner,fixture);
    await page.goto(backend.origin);await page.getByLabel('Email',{exact:true}).fill('owner@example.test');await page.getByLabel('Password',{exact:true}).fill(backend.ownerPassword);await page.getByRole('button',{name:'Sign in',exact:true}).click();
    await page.getByRole('button',{name:'Daily briefs',exact:true}).click();await expect(page.getByRole('button',{name:'Configure native GitHub source',exact:true}).locator('..')).toHaveCSS('gap','8px');await page.getByRole('button',{name:'Edit native read policy',exact:true}).click();
    const dialog=page.getByRole('dialog',{name:'Grant fixed native GitHub reads',exact:true});await dialog.getByRole('checkbox',{name:/I authorize bounded fixed native identity/}).check();await dialog.getByRole('button',{name:'Save explicit native read policy',exact:true}).click();await expect(dialog).not.toBeVisible();
    await page.getByRole('button',{name:'Scan native GitHub source',exact:true}).click();await expect(page.getByRole('heading',{name:'Synthetic assigned issue',exact:true})).toBeVisible();await expect(page.getByRole('heading',{name:'Synthetic own PR needs CI repair',exact:true})).toBeVisible();
    const assigned=page.locator('article').filter({has:page.getByRole('heading',{name:'Synthetic assigned issue',exact:true})});await assigned.getByRole('button',{name:'Ignore native responsibility',exact:true}).click();await expect(page.getByRole('heading',{name:'Synthetic assigned issue',exact:true})).toHaveCount(0);
    const review=page.locator('article').filter({has:page.getByRole('heading',{name:'Synthetic requested PR review',exact:true})});await review.getByRole('button',{name:'Snooze native work one day',exact:true}).click();await expect(page.getByRole('heading',{name:'Synthetic requested PR review',exact:true})).toHaveCount(0);
    await page.getByRole('checkbox',{name:'Include ignored, snoozed and cleared native work',exact:true}).check();await expect(assigned).toContainText('Ignored');await expect(review).toContainText('Snoozed until');
    await page.getByRole('button',{name:'Schedule native GitHub discovery',exact:true}).click();await expect(page.getByText(/^Native source scheduled every 30 minutes/)).toBeVisible();
    expect((await(await owner.request('/api/v1/schedules')).json()).value.some((row:{name:string;enabled:boolean})=>row.name.includes('Native GitHub responsibilities')&&row.enabled)).toBe(true);
    expect(fixture.api.requests.every(request=>request.method==='GET')).toBe(true);expect((await(await owner.request('/api/v1/github-work/sources')).json()).value[0].actor.login).toBe('synthetic-self');
  }finally{await page.goto('about:blank');await fixture.close();}
});

test('closed issue and release evidence stays a private check until explicit shared resolution',async({page,backend})=>{
  const fixture=await githubWorkFixture();
  try{
    const owner=new TestClient(backend.origin);await owner.login();const seed=await seedGitHubWork(owner,fixture,{feedbackChecks:true,reminders:false}),accountId=randomUUID(),callId=randomUUID(),feedbackId=randomUUID(),quote='The synthetic customer explicitly requested configurable data retention.';
    await owner.request('/api/v1/workspace/mutations','POST',{type:'save-account',id:accountId,name:'Synthetic browser feedback account',industry:'',website:'',notes:''});
    await owner.request('/api/v1/workspace/mutations','POST',{type:'save-engagement',id:callId,accountId,title:'Synthetic feedback source call',kind:'evaluation',date:'2026-01-05',notes:''});
    const transcript=(await(await owner.request(`/api/v1/calls/${callId}/transcripts`,'POST',{content:quote,sourceType:'manual'})).json()).value[0],repo=await testRepository(backend,owner);
    await repo.transaction(client=>client.query('INSERT INTO customer_feedback(workspace_id,id,account_id,call_id,transcript_id,body,source_quote,source_fingerprint,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',[owner.workspaceId,feedbackId,accountId,callId,transcript.id,{type:'feature-request',title:'Synthetic browser retention feedback',detail:'Original explicitly quoted request.',status:'linked',issueUrl:fixture.issues.get(9)!.html_url},quote,randomUUID(),repo.principal.user.id]));
    const runId=randomUUID();await owner.request('/api/v1/jobs','POST',{runId,threadId:runId,prompt:'Observe the explicit native feedback issue.',connectorIds:[],workflow:'github-work',githubWork:{sourceId:seed.source.id,expectedVersion:seed.source.version}});
    await expect.poll(async()=>(await(await owner.request(`/api/v1/jobs/${runId}`)).json()).value.status).toBe('completed');
    await page.goto(backend.origin);await page.getByLabel('Email',{exact:true}).fill('owner@example.test');await page.getByLabel('Password',{exact:true}).fill(backend.ownerPassword);await page.getByRole('button',{name:'Sign in',exact:true}).click();await page.getByRole('button',{name:'Product feedback',exact:true}).click();
    await expect(page.getByText('Synthetic release with explicit issue reference',{exact:true})).toBeVisible();expect((await(await owner.request('/api/v1/feedback')).json()).value[0].status).toBe('linked');
    await page.getByRole('button',{name:'Review native closure as resolution',exact:true}).click();const dialog=page.getByRole('dialog',{name:'Confirm reviewed native feedback resolution',exact:true});await dialog.getByRole('button',{name:'Confirm reviewed issue-based resolution',exact:true}).click();await expect(dialog).not.toBeVisible();
    await expect(page.getByRole('combobox',{name:'Review status',exact:true})).toHaveValue('resolved');expect((await(await owner.request('/api/v1/feedback')).json()).value[0].resolutionEvidence.basis).toBe('user-reviewed-native-issue-closure');
  }finally{await page.goto('about:blank');await fixture.close();}
});
