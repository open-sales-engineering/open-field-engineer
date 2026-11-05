import {test,expect} from './fixtures';
import {TestClient} from '../support/server';

test('Vault processed-note archive and deletion preserve the server source boundary',async({page,backend})=>{
  const owner=new TestClient(backend.origin);await owner.login();await owner.request('/api/v1/documents','POST',{title:'Synthetic managed note',path:'knowledge/managed.md',kind:'knowledge',content:'Synthetic committed Markdown source.'});
  await page.goto(backend.origin);await page.getByLabel('Email',{exact:true}).fill('owner@example.test');await page.getByLabel('Password',{exact:true}).fill(backend.ownerPassword);await page.getByRole('button',{name:'Sign in',exact:true}).click();await page.getByRole('button',{name:'Note Vault',exact:true}).click();
  await page.getByRole('button',{name:'Archive processed note'}).click();await expect(page.getByRole('heading',{name:'Synthetic managed note'})).toHaveCount(0);
  await page.getByRole('checkbox',{name:'Include archived notes'}).check();await expect(page.getByRole('heading',{name:'Synthetic managed note'})).toBeVisible();
  await page.getByRole('button',{name:'Delete saved document'}).click();const dialog=page.getByRole('dialog',{name:'Delete saved vault document?'});await dialog.getByRole('button',{name:'Delete and suppress document'}).click();await expect(dialog).not.toBeVisible();
  await page.getByRole('button',{name:'Sync Markdown folder'}).click();await expect(page.getByRole('heading',{name:'Synthetic managed note'})).toHaveCount(0);
});
