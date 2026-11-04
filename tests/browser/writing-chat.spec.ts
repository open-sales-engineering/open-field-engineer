import {test,expect} from './fixtures';
import {TestClient,testRepository} from '../support/server';
import {randomUUID} from 'node:crypto';

test('follow-up refinement and private Career chat use review-bound sources',async({page,backend,remote})=>{
  const owner=new TestClient(backend.origin);await owner.login();const accountId=randomUUID(),providerId=randomUUID(),followupId=randomUUID();
  await owner.request('/api/v1/workspace/mutations','POST',{type:'save-account',id:accountId,name:'Synthetic writing account',industry:'',website:'',notes:''});
  await owner.request(`/api/v1/providers/${providerId}`,'PUT',{config:{id:providerId,label:'Synthetic writing model',kind:'compatible',baseUrl:`${remote.url}/v1`,model:'fixture-model',keyMode:'none'}});
  const repo=await testRepository(backend,owner);await repo.transaction(client=>client.query('INSERT INTO customer_followups(workspace_id,id,account_id,body,source_quote,source_fingerprint,created_by) VALUES($1,$2,$3,$4,$5,$6,$7)',[owner.workspaceId,followupId,accountId,{title:'Synthetic follow-up',body:'Original synthetic answer.',status:'pending',channel:'email',tasks:[]},'Please share a concise synthetic evaluation checklist.',randomUUID(),repo.principal.user.id]));
  remote.setModelReply('A concise synthetic refined answer.');
  await page.goto(backend.origin);await page.getByLabel('Email',{exact:true}).fill('owner@example.test');await page.getByLabel('Password',{exact:true}).fill(backend.ownerPassword);await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await page.getByRole('button',{name:'Follow-ups',exact:true}).click();await page.getByLabel('Writing model').selectOption(providerId);await page.getByLabel('Saved follow-up to refine').selectOption(followupId);
  let dialog=page.getByRole('dialog',{name:'Refine the current follow-up answer'});await dialog.getByLabel('Refinement instruction').fill('Keep the response concise.');await dialog.getByRole('button',{name:'Generate refinement proposal'}).click();await expect(dialog).not.toBeVisible();
  await page.getByRole('button',{name:'Review writing proposal'}).click();dialog=page.getByRole('dialog',{name:'Review writing proposal'});await dialog.getByRole('button',{name:'Apply reviewed writing'}).click();await expect(dialog).not.toBeVisible();
  await page.getByLabel('Search follow-ups').fill('refined answer');await expect(page.getByRole('heading',{name:'Synthetic follow-up'})).toBeVisible();
  await page.getByRole('button',{name:'Chat',exact:true}).click();await page.getByRole('combobox',{name:'Model provider',exact:true}).selectOption(providerId);await page.getByLabel('Assistant request').fill('Help with my career reflection.');await expect(page.getByText(/Private Career intent recognized/)).toBeVisible();await page.getByRole('button',{name:'Run assistant'}).click();
  await expect(page.getByRole('button',{name:'Copy message 2'})).toBeVisible();await expect(page.getByRole('button',{name:/Private Career/})).toBeVisible();
  await page.getByRole('button',{name:'App help / bug report'}).click();dialog=page.getByRole('dialog',{name:'Application help and safe bug report'});await dialog.getByLabel('Product-help query').fill('provider');await dialog.getByRole('button',{name:'Search committed app docs'}).click();await expect(dialog.getByRole('heading',{name:'Safe bug-report card'})).toBeVisible();
});
