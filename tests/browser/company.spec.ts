import {test,expect} from './fixtures';
import {randomUUID} from 'node:crypto';
import type {Page} from '@playwright/test';
import {TestClient,testRepository} from '../support/server';
import {syntheticCompany} from '../support/company';

async function signIn(page:Page,origin:string,password:string,email='owner@example.test'){
  await page.goto(origin);await page.getByLabel('Email',{exact:true}).fill(email);await page.getByLabel('Password',{exact:true}).fill(password);
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await page.getByRole('button',{name:'Settings',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Company context and offerings',exact:true})).toBeVisible();
}
test('company, offerings and all three pricing models persist through ordinary UI forms',async({page,backend})=>{
  await signIn(page,backend.origin,backend.ownerPassword);
  await page.getByRole('button',{name:'Edit company context',exact:true}).click();
  await page.getByLabel('Company name',{exact:true}).fill('Synthetic Company');
  await page.getByRole('textbox',{name:'Company description',exact:true}).fill('Fictional products for synthetic testing.');
  await page.getByRole('button',{name:'Save company context',exact:true}).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button',{name:'Add offering',exact:true}).click();
  await page.getByLabel('Offering name',{exact:true}).fill('Synthetic Platform');
  await page.getByLabel('Capabilities (one per line)').fill('Synthetic export capability');
  await page.getByLabel('Documentation links (one per line)').fill('https://docs.example.test/platform');
  await page.getByRole('button',{name:'Save offering',exact:true}).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  for(const model of['license','metered','hybrid']){
    await page.getByRole('button',{name:'Add plan to Synthetic Platform',exact:true}).click();
    const dialog=page.getByRole('dialog');
    await dialog.getByLabel('Plan name',{exact:true}).fill(`Synthetic ${model}`);
    await dialog.getByRole('combobox',{name:'Plan pricing model',exact:true}).selectOption(model);
    if(model!=='metered'){
      await dialog.getByRole('combobox',{name:'Plan license basis',exact:true}).selectOption('per-unit');
      await dialog.getByLabel('Plan licensed unit',{exact:true}).fill('seat');
      await dialog.getByLabel('Plan license billing period',{exact:true}).fill('month');
      await dialog.getByRole('combobox',{name:'Plan license price status',exact:true}).selectOption('known');
      await dialog.getByLabel('Plan license amount').fill(model==='license'?'0':'19.95');
      await dialog.getByLabel('Plan license currency').fill('EUR');
    }
    if(model!=='license'){
      await dialog.getByLabel('Plan meter 1 name',{exact:true}).fill('API requests');
      await dialog.getByLabel('Plan meter 1 usage unit',{exact:true}).fill('request');
      await dialog.getByLabel('Plan meter 1 billing period',{exact:true}).fill('month');
      await dialog.getByLabel('Plan meter 1 included allowance').fill('1000');
      await dialog.getByRole('combobox',{name:'Plan meter 1 rate price status',exact:true}).selectOption(model==='hybrid'?'negotiated':'known');
      if(model==='metered'){
        await dialog.getByLabel('Plan meter 1 rate amount').fill('0.000125');
        await dialog.getByLabel('Plan meter 1 rate currency').fill('EUR');
      }
    }
    if(model==='hybrid'){
      await dialog.getByRole('button',{name:'Add included limit',exact:true}).click();
      await dialog.getByLabel('Limit 1 name',{exact:true}).fill('Projects');await dialog.getByLabel('Limit 1 quantity',{exact:true}).fill('5');
      await dialog.getByRole('button',{name:'Add optional add-on',exact:true}).click();
      await dialog.getByLabel('Add-on 1 name',{exact:true}).fill('Synthetic onboarding');
    }
    await dialog.getByRole('button',{name:'Save plan',exact:true}).click();await expect(page.getByRole('dialog')).toHaveCount(0);
  }
  await expect(page.getByRole('region',{name:'Synthetic Platform / Synthetic license',exact:true})).toContainText('EUR 0');
  await expect(page.getByRole('region',{name:'Synthetic Platform / Synthetic metered',exact:true})).toContainText('EUR 0.000125 / request');
  const hybrid=page.getByRole('region',{name:'Synthetic Platform / Synthetic hybrid',exact:true});
  await expect(hybrid).toContainText('Negotiated; amount unknown');await expect(hybrid).toContainText('Overage: Price unknown');await expect(hybrid).toContainText('Optional add-on: Synthetic onboarding');
  await page.reload();await page.getByRole('button',{name:'Settings',exact:true}).click();
  await expect(page.getByRole('region',{name:'Synthetic Platform / Synthetic hybrid',exact:true})).toContainText('Included allowance: 1000 request');
  const screenshot=test.info().outputPath('company-commercial-settings.png');
  await page.screenshot({path:screenshot,fullPage:true});
  await test.info().attach('company-commercial-settings',{path:screenshot,contentType:'image/png'});
  await page.setViewportSize({width:390,height:844});
  expect(await page.locator('#settings-company').evaluate(element=>element.scrollWidth<=element.clientWidth)).toBe(true);
});

test('keyboard topic ordering, retirement, historical edits and analytics use the same taxonomy',async({page,backend})=>{
  const owner=new TestClient(backend.origin);await owner.login();const accountId=randomUUID();
  await owner.request('/api/v1/workspace/mutations','POST',{type:'save-account',id:accountId,name:'Synthetic topic customer',industry:'',website:'',notes:''});
  await signIn(page,backend.origin,backend.ownerPassword);
  for(const name of['Synthetic first','Synthetic second']){
    await page.getByRole('button',{name:'Add call topic',exact:true}).click();await page.getByLabel('Topic name',{exact:true}).fill(name);
    await page.getByRole('button',{name:'Save call topic',exact:true}).click();await expect(page.getByRole('dialog')).toHaveCount(0);
  }
  const move=page.getByRole('button',{name:'Move Synthetic second up',exact:true});await move.focus();await page.keyboard.press('Enter');
  const topicRows=page.getByRole('region',{name:'Call topics',exact:true}).getByRole('listitem');
  await expect(topicRows.first()).toContainText('Synthetic second');
  await page.getByRole('button',{name:'Engagements',exact:true}).click();
  await page.getByRole('button',{name:'Add engagement',exact:true}).first().click();
  let dialog=page.getByRole('dialog');
  await dialog.getByRole('combobox',{name:'Account',exact:true}).selectOption(accountId);await dialog.getByLabel('Engagement title',{exact:true}).fill('Synthetic historical call');
  await dialog.getByRole('combobox',{name:'Topic',exact:true}).selectOption({label:'Synthetic first'});
  await dialog.getByRole('button',{name:'Save changes',exact:true}).click();await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button',{name:'Settings',exact:true}).click();
  await page.getByRole('button',{name:'Edit topic Synthetic first',exact:true}).click();await page.getByLabel('Topic name',{exact:true}).fill('Synthetic renamed');
  await page.getByRole('button',{name:'Save call topic',exact:true}).click();await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button',{name:'Retire topic Synthetic renamed',exact:true}).click();await expect(page.getByRole('button',{name:'Restore topic Synthetic renamed',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Engagements',exact:true}).click();
  await page.getByRole('button',{name:'Edit Synthetic historical call',exact:true}).click();dialog=page.getByRole('dialog');
  await expect(dialog.getByRole('combobox',{name:'Topic',exact:true})).toHaveValue('history');await expect(dialog.getByRole('combobox',{name:'Topic',exact:true}).getByRole('option',{name:'Keep recorded topic: Synthetic first'})).toHaveCount(1);
  await dialog.getByRole('textbox',{name:'Notes',exact:true}).fill('Updated note; recorded topic unchanged.');
  await dialog.getByRole('button',{name:'Save changes',exact:true}).click();await expect(page.getByRole('dialog')).toHaveCount(0);
  const state=(await(await owner.request('/api/v1/state')).json()).value;expect(state.workspace.engagements[0].topic).toBe('Synthetic first');
  await page.getByRole('combobox',{name:'Call topic filter',exact:true}).selectOption({label:'Synthetic renamed (retired)'});
  await expect(page.getByRole('heading',{name:'Synthetic historical call',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Events & analytics',exact:true}).click();await page.getByRole('button',{name:'Recorded-work analytics',exact:true}).click();
  await page.getByRole('combobox',{name:'Reporting call topic',exact:true}).selectOption({label:'Synthetic renamed (retired)'});
  await page.getByRole('button',{name:'Calculate recorded-work metrics',exact:true}).click();
  await expect(page.getByRole('region',{name:'Recorded-work summary'})).toContainText('1');
  await expect(page.getByRole('button',{name:'Filter topics: Synthetic renamed (retired)',exact:true})).toBeVisible();
});

test('stale configuration saves retain unsaved form input and cannot overwrite a concurrent edit',async({page,backend})=>{
  const owner=new TestClient(backend.origin);await owner.login();const configuration=syntheticCompany();
  await owner.request('/api/v1/company-configuration','PUT',{expectedVersion:0,configuration});
  await signIn(page,backend.origin,backend.ownerPassword);await page.getByRole('button',{name:'Edit company context',exact:true}).click();
  await page.getByRole('textbox',{name:'Company description',exact:true}).fill('Unsaved fictional input.');
  await owner.request('/api/v1/company-configuration','PUT',{expectedVersion:1,configuration:{...configuration,profile:{...configuration.profile,name:'Synthetic concurrent company'}}});
  await page.getByRole('button',{name:'Save company context',exact:true}).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('Company configuration changed');
  await expect(page.getByRole('textbox',{name:'Company description',exact:true})).toHaveValue('Unsaved fictional input.');
  expect((await(await owner.request('/api/v1/company-configuration')).json()).value.configuration.profile.name).toBe('Synthetic concurrent company');
  await page.getByRole('button',{name:'Cancel',exact:true}).click();await page.getByRole('button',{name:'Reload configuration',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Synthetic concurrent company',exact:true})).toBeVisible();
});

test('switching workspaces does not carry company configuration or drafts across scopes',async({page,backend})=>{
  const owner=new TestClient(backend.origin);await owner.login();const first=owner.workspaceId,second=randomUUID(),repository=await testRepository(backend,owner);
  await owner.request('/api/v1/company-configuration','PUT',{expectedVersion:0,configuration:syntheticCompany()});
  await repository.transaction(async client=>{
    await client.query('INSERT INTO workspaces(id,name) VALUES($1,$2)',[second,'Synthetic second workspace']);
    await client.query("INSERT INTO memberships(workspace_id,user_id,role) VALUES($1,$2,'owner')",[second,repository.principal.user.id]);
  });
  await signIn(page,backend.origin,backend.ownerPassword);
  await page.getByRole('combobox',{name:'Workspace',exact:true}).selectOption(second);await page.getByRole('button',{name:'Settings',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Company name not configured',exact:true})).toBeVisible();
  await expect(page.getByRole('heading',{name:'Synthetic Platform',exact:true})).toHaveCount(0);
  await page.getByRole('button',{name:'Edit company context',exact:true}).click();await page.getByLabel('Company name',{exact:true}).fill('Synthetic second company');
  await page.getByRole('button',{name:'Save company context',exact:true}).click();await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('combobox',{name:'Workspace',exact:true}).selectOption(first);await page.getByRole('button',{name:'Settings',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Synthetic Company',exact:true})).toBeVisible();
  expect((await(await owner.request('/api/v1/company-configuration')).json()).value.configuration.profile.name).toBe('Synthetic Company');
});

test('members and viewers can read commercial terms but cannot edit company settings or topics',async({browser,backend})=>{
  const owner=new TestClient(backend.origin);await owner.login();await owner.request('/api/v1/company-configuration','PUT',{expectedVersion:0,configuration:syntheticCompany()});
  for(const role of['member','viewer']){
    const email=`company-${role}@example.test`,invitation=(await(await owner.request('/api/v1/invitations','POST',{email,role})).json()).value;
    const actor=new TestClient(backend.origin);await actor.acceptInvitation(new URL(invitation.url).searchParams.get('invite')!,`Synthetic ${role}`);
    const context=await browser.newContext();
    try{
      const page=await context.newPage();await signIn(page,backend.origin,'Synthetic-invited-password-42!',email);
      await expect(page.getByRole('region',{name:'Synthetic Platform / Hybrid',exact:true})).toContainText('EUR 19.95');
      await expect(page.getByRole('button',{name:'Add offering',exact:true})).toBeDisabled();
      await expect(page.getByRole('button',{name:'Add call topic',exact:true})).toBeDisabled();
      await expect(page.getByRole('button',{name:'Edit company context',exact:true})).toBeDisabled();
    }finally{await context.close();}
  }
});
