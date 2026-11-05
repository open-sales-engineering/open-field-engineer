import {test,expect} from './fixtures';
import {TestClient} from '../support/server';

test('guided setup, searchable settings, navigation labels and shortcuts persist without sample writes',async({page,backend})=>{
  await page.goto(backend.origin);await page.getByLabel('Email',{exact:true}).fill('owner@example.test');await page.getByLabel('Password',{exact:true}).fill(backend.ownerPassword);await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await page.getByRole('button',{name:'Continue guided setup'}).click();let dialog=page.getByRole('dialog',{name:'Guided workspace setup'});
  await dialog.getByRole('button',{name:'Next setup step'}).click();await dialog.getByRole('checkbox',{name:'Continue without a model for recorded-work features'}).check();await dialog.getByRole('button',{name:'Next setup step'}).click();await dialog.getByRole('button',{name:'Finish setup'}).click();await expect(dialog).not.toBeVisible();
  await page.getByRole('button',{name:'Settings',exact:true}).click();await page.getByLabel('Search settings').fill('keyboard');
  await expect(page.getByRole('link',{name:'Navigation, shortcuts and setup'})).toBeVisible();await page.getByLabel('Search settings').fill('');
  await page.getByText('Rename, reorder, hide and regroup destinations',{exact:true}).click();await page.getByLabel('Navigation label for Accounts').fill('My synthetic accounts');
  await page.getByText('Application keyboard shortcuts',{exact:true}).click();await page.getByLabel('Shortcut for assistant').fill('Alt+Shift+C');await page.getByRole('button',{name:'Save personal preferences'}).click();
  await expect(page.getByRole('button',{name:'My synthetic accounts',exact:true})).toBeVisible();await page.getByLabel('Search settings').focus();await page.keyboard.press('Alt+Shift+C');await expect(page.getByRole('heading',{name:'Settings',exact:true})).toBeVisible();
  await page.getByRole('heading',{name:'Settings',exact:true}).focus();await page.keyboard.press('Alt+Shift+C');await expect(page.getByRole('heading',{name:'Chat',exact:true})).toBeVisible();
  const owner=new TestClient(backend.origin);await owner.login();await owner.request('/api/v1/notifications','POST',{code:'OFE_SYNTHETIC_NOTICE',level:'error',message:'Synthetic actionable error.',view:'runs'});
  await page.getByRole('button',{name:'Open notification center'}).click();dialog=page.getByRole('dialog',{name:'Persistent notification center'});await expect(dialog.getByText('Synthetic actionable error.',{exact:true})).toBeVisible();
  await dialog.getByRole('button',{name:'Dismiss notification'}).click();await dialog.getByRole('checkbox',{name:'Include dismissed history'}).check();await expect(dialog.getByText('Synthetic actionable error.',{exact:true})).toBeVisible();await dialog.getByRole('button',{name:'Close dialog'}).click();
  await page.reload();await expect(page.getByRole('button',{name:'My synthetic accounts',exact:true})).toBeVisible();
  const state=(await(await owner.request('/api/v1/state')).json()).value;expect(state.workspace.accounts).toEqual([]);
});
