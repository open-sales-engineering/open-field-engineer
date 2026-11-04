import {test,expect} from './fixtures';
import {TestClient,testRepository} from '../support/server';
import {randomUUID} from 'node:crypto';

test('release table stage filters, metadata and generated value drafts persist',async({page,backend,remote})=>{
  const owner=new TestClient(backend.origin);await owner.login();const repo=await testRepository(backend,owner);const sourceId=randomUUID(),releaseId=randomUUID(),providerId=randomUUID();
  await repo.transaction(async client=>{
    await client.query("INSERT INTO release_sources(workspace_id,id,name,url,format,is_enabled,created_by) VALUES($1,$2,'Synthetic cached feed','https://example.test/feed','json-feed',false,$3)",[owner.workspaceId,sourceId,repo.principal.user.id]);
    await client.query('INSERT INTO product_releases(workspace_id,id,source_id,source_ref,body) VALUES($1,$2,$3,$4,$5)',[owner.workspaceId,releaseId,sourceId,'synthetic-ref',{title:'Synthetic value preview',url:'https://example.test/release',summary:'The synthetic release supports a recorded evaluation workflow.',stage:'public-preview'}]);
  });
  await owner.request(`/api/v1/providers/${providerId}`,'PUT',{config:{id:providerId,label:'Synthetic release value model',kind:'compatible',baseUrl:`${remote.url}/v1`,model:'fixture-model',keyMode:'none'}});
  remote.setModelReply(JSON.stringify({summaries:[{id:releaseId,text:'A concise synthetic evaluation value draft.',quote:'The synthetic release supports a recorded evaluation workflow.'}]}));
  await page.goto(backend.origin);await page.getByLabel('Email',{exact:true}).fill('owner@example.test');await page.getByLabel('Password',{exact:true}).fill(backend.ownerPassword);await page.getByRole('button',{name:'Sign in',exact:true}).click();await page.getByRole('button',{name:'Release Radar',exact:true}).click();
  await page.getByRole('combobox',{name:'Release stage'}).selectOption('ga');await expect(page.getByRole('heading',{name:'Synthetic value preview'})).toHaveCount(0);await page.getByRole('combobox',{name:'Release stage'}).selectOption('public-preview');
  await page.getByRole('button',{name:'Edit release metadata'}).click();const dialog=page.getByRole('dialog',{name:'Edit release metadata'});await dialog.getByLabel('Observed owner').fill('Synthetic release owner');await dialog.getByLabel('Recorded planned ship date').fill('2026-11-10');await dialog.getByRole('button',{name:'Save reviewed metadata'}).click();await expect(dialog).not.toBeVisible();
  await page.getByRole('checkbox',{name:'Select release Synthetic value preview'}).check();await page.getByRole('combobox',{name:'Release value model'}).selectOption(providerId);await page.getByRole('button',{name:'Draft selected value summaries'}).click();await expect(page.getByText('A concise synthetic evaluation value draft.',{exact:true})).toBeVisible();
  await page.reload();await page.getByRole('button',{name:'Release Radar',exact:true}).click();await expect(page.getByRole('cell',{name:/Synthetic release owner medium \/ 2026-11-10/})).toBeVisible();await expect(page.getByText('Generated value draft, review before sharing',{exact:true})).toBeVisible();
});
