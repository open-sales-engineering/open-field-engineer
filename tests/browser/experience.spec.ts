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

test('a support engineer and a customer success manager get their own labels and destinations',async({page,backend})=>{
  await page.goto(backend.origin);await page.getByLabel('Email',{exact:true}).fill('owner@example.test');await page.getByLabel('Password',{exact:true}).fill(backend.ownerPassword);await page.getByRole('button',{name:'Sign in',exact:true}).click();
  const nav=page.getByRole('navigation',{name:'Main navigation'});
  await expect(nav.getByRole('button',{name:'Pipeline',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Continue guided setup'}).click();const dialog=page.getByRole('dialog',{name:'Guided workspace setup'});
  await expect(dialog.getByRole('radio',{name:'Field engineer',exact:true})).toBeChecked();
  await dialog.getByRole('radio',{name:'Support engineer',exact:true}).check();await dialog.getByRole('button',{name:'Next setup step'}).click();
  await dialog.getByRole('button',{name:'Skip remaining setup'}).click();await expect(dialog).not.toBeVisible();
  await expect(page.getByText('Support engineering workbench',{exact:true})).toBeVisible();
  for(const name of['Customers','Interactions','Action items','Support tickets','Product feedback'])await expect(nav.getByRole('button',{name,exact:true})).toBeVisible();
  for(const name of['Pipeline','Demos','RFI / RFP','CFP suggestions','Events & analytics','Accounts'])await expect(nav.getByRole('button',{name,exact:true})).toHaveCount(0);
  await expect(page.getByText('Recent interactions',{exact:true})).toBeVisible();await expect(page.getByText('Open opportunities',{exact:true})).toHaveCount(0);
  await expect(page.getByRole('heading',{name:'Resolve, explain and follow through',exact:true})).toBeVisible();

  await nav.getByRole('button',{name:'Customers',exact:true}).click();await expect(page.getByRole('heading',{name:'Add your first customer',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Add customer',exact:true}).click();const editor=page.getByRole('dialog',{name:'Add customer'});
  await editor.getByLabel('Customer name').fill('Synthetic support customer');await editor.getByRole('button',{name:'Save changes'}).click();await expect(editor).not.toBeVisible();
  await expect(page.getByRole('combobox',{name:'Working customer'})).toHaveValue(/.+/);await expect(page.getByRole('button',{name:'Draft a follow-up'})).toBeVisible();
  const related=page.locator('.account-related');await expect(related.getByRole('button',{name:/Interactions/})).toBeVisible();await expect(related.getByRole('button',{name:/Opportunities/})).toHaveCount(0);
  await page.getByRole('button',{name:'More customer actions'}).click();await expect(page.getByRole('button',{name:'Enrich from CRM'})).toBeVisible();await expect(page.getByRole('button',{name:'Manage demos'})).toHaveCount(0);await page.keyboard.press('Escape');

  await nav.getByRole('button',{name:'Settings',exact:true}).click();
  const preferences=page.locator('#settings-personal');await expect(preferences.getByRole('radio',{name:'Support engineer',exact:true})).toBeChecked();
  await preferences.getByText('Rename, reorder, hide and regroup destinations',{exact:true}).click();
  const hidePipeline=preferences.getByRole('checkbox',{name:/^Hide Pipeline/});await expect(hidePipeline).toBeChecked();await hidePipeline.uncheck();
  await preferences.getByRole('radio',{name:'Customer success',exact:true}).check();await preferences.getByRole('button',{name:'Save personal preferences'}).click();
  await expect(page.getByText('Customer success workbench',{exact:true})).toBeVisible();
  for(const name of['Customers','Renewals','Touchpoints','Action items','Tickets'])await expect(nav.getByRole('button',{name,exact:true})).toBeVisible();
  for(const name of['Demos','RFI / RFP','CFP suggestions'])await expect(nav.getByRole('button',{name,exact:true})).toHaveCount(0);
  await page.reload();await expect(nav.getByRole('button',{name:'Renewals',exact:true})).toBeVisible();

  const owner=new TestClient(backend.origin);await owner.login();
  const state=(await(await owner.request('/api/v1/state')).json()).value;
  expect(state.experience.settings.persona).toBe('customer-success');expect(state.experience.settings.navigation.items.pipeline.hidden).toBe(false);
  expect(state.workspace.accounts.map((row:{name:string})=>row.name)).toEqual(['Synthetic support customer']);
});
