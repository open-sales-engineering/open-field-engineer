import {randomUUID} from 'node:crypto';
import type {Page} from '@playwright/test';
import {test,expect} from './fixtures';
import {TestClient} from '../support/server';

async function signIn(page:Page,origin:string,password:string,email='owner@example.test'){
  await page.goto(origin);
  await page.getByLabel('Email',{exact:true}).fill(email);
  await page.getByLabel('Password',{exact:true}).fill(password);
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Overview',exact:true})).toBeVisible();
}

async function navigate(page:Page,name:string){
  const trigger=page.getByRole('button',{name:'Open navigation',exact:true});
  if(await trigger.isVisible())await trigger.click();
  await page.getByRole('navigation',{name:'Main navigation'}).getByRole('button',{name,exact:true}).click();
  await expect(page.getByRole('heading',{name,exact:true})).toBeFocused();
}

test('puts the first account ahead of setup, filters and file operations at desktop sizes',async({page,backend})=>{
  await signIn(page,backend.origin,backend.ownerPassword);
  await navigate(page,'Accounts');
  await expect(page.getByRole('button',{name:'Add account',exact:true})).toHaveCount(1);
  await expect(page.getByRole('button',{name:'Import customers from CSV',exact:true})).toBeVisible();
  await expect(page.getByRole('searchbox',{name:'Search accounts'})).toHaveCount(0);
  await expect(page.getByRole('combobox',{name:'Fiscal period'})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Continue guided setup'})).toHaveCount(0);
  await expect(page.getByText('Explore a full fictional workspace',{exact:true})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Export customer CSV',exact:true})).toBeHidden();
  for(const width of[1440,1024,920]){
    await page.setViewportSize({width,height:800});
    expect(await page.locator('.topbar').evaluate(element=>element.getBoundingClientRect().height)).toBeLessThanOrEqual(88);
    expect(await page.getByRole('heading',{name:'Add your first account',exact:true}).evaluate(element=>element.getBoundingClientRect().top)).toBeLessThan(260);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await expect(page.getByRole('button',{name:'Settings',exact:true})).toBeInViewport();
    await expect(page.getByRole('button',{name:'Sign out',exact:true})).toBeInViewport();
  }
  await page.setViewportSize({width:1440,height:1000});await page.mouse.move(8,8);
  await page.screenshot({path:'test-results/accounts-empty-overhaul.png',animations:'disabled'});
});

test('keeps account facts, actions and browser history in the same working context',async({page,backend})=>{
  await page.setViewportSize({width:1440,height:1000});
  const owner=new TestClient(backend.origin);await owner.login();
  const id=randomUUID();
  expect((await owner.request('/api/v1/workspace/mutations','POST',{
    type:'save-account',id,name:'Synthetic Northstar',industry:'Synthetic software',website:'',
    notes:'Confirm the synthetic evaluation plan.',status:'in-progress',annualRevenue:42000,currency:'EUR',
  })).status).toBe(200);
  await signIn(page,backend.origin,backend.ownerPassword);
  await navigate(page,'Accounts');
  await page.getByRole('button',{name:/Synthetic Northstar Synthetic software/}).click();
  await expect(page.getByRole('combobox',{name:'Working account',exact:true})).toHaveValue(id);
  await expect(page.locator('.account-facts')).toContainText('Status');
  await expect(page.locator('.account-facts')).toContainText('In progress');
  await expect(page.locator('.account-facts')).toContainText('Annual recurring revenue');
  await expect(page.getByText('Checking bounded competitor evidence...',{exact:true})).toHaveCount(0);
  await page.mouse.move(8,8);await page.screenshot({path:'test-results/accounts-populated-light-overhaul.png',animations:'disabled'});
  await expect(page.getByRole('button',{name:'Delete Synthetic Northstar',exact:true})).toBeHidden();
  const more=page.getByRole('button',{name:'More account actions',exact:true});
  await more.click();
  await expect(page.getByRole('button',{name:'Delete Synthetic Northstar',exact:true})).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(more).toBeFocused();
  await expect(page.getByRole('button',{name:'Delete Synthetic Northstar',exact:true})).toBeHidden();
  await more.click();await page.getByRole('heading',{name:'Accounts',exact:true}).click();
  await expect(page.getByRole('button',{name:'Delete Synthetic Northstar',exact:true})).toBeHidden();
  await expect(page).toHaveURL(new RegExp(`view=accounts&account=${id}`));
  await navigate(page,'Pipeline');
  await expect(page.getByText('Showing Synthetic Northstar only',{exact:true})).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading',{name:'Accounts',exact:true})).toBeFocused();
  await expect(page.getByRole('heading',{name:'Synthetic Northstar',exact:true})).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading',{name:'Accounts',exact:true})).toBeVisible();
  await expect(page.getByRole('combobox',{name:'Working account',exact:true})).toHaveValue(id);
  await page.getByRole('button',{name:'Edit Synthetic Northstar',exact:true}).click();
  const editor=page.getByRole('dialog',{name:'Edit account',exact:true});
  await expect(editor.getByLabel('Annual recurring revenue',{exact:true})).toHaveValue('42000');
  await editor.getByRole('textbox',{name:'Goals and context',exact:true}).fill('Revised synthetic evaluation plan.');
  await editor.getByRole('button',{name:'Save changes',exact:true}).click();
  await expect(editor).toHaveCount(0);await expect(page.locator('.account-facts')).toContainText('42,000');
  await navigate(page,'Career');
  await expect(page.getByRole('combobox',{name:'Working account',exact:true})).toHaveCount(0);
  await expect(page.locator('.topbar').getByText('Private to you',{exact:true})).toBeVisible();
  await navigate(page,'Settings');
  await page.getByRole('switch',{name:'Dark mode',exact:true}).check();
  await navigate(page,'Accounts');await page.mouse.move(8,8);
  await page.screenshot({path:'test-results/accounts-populated-dark-overhaul.png',animations:'disabled'});
});

test('uses a keyboard-safe mobile drawer and a focused account flow without losing scope',async({page,backend})=>{
  await page.setViewportSize({width:390,height:844});
  await signIn(page,backend.origin,backend.ownerPassword);
  await expect(page.locator('.sidebar')).toBeHidden();
  expect(await page.getByRole('heading',{name:'Overview',exact:true}).evaluate(element=>element.getBoundingClientRect().top)).toBeLessThan(100);
  const trigger=page.getByRole('button',{name:'Open navigation',exact:true});
  await trigger.click();
  const drawer=page.getByRole('dialog',{name:'Workspace navigation',exact:true});
  await expect(drawer).toBeVisible();
  await drawer.getByRole('button',{name:'Sign out',exact:true}).focus();
  await page.keyboard.press('Tab');
  await expect(drawer.getByRole('button',{name:'Close navigation',exact:true})).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();await expect(trigger).toBeFocused();
  await navigate(page,'Accounts');
  await expect(drawer).toBeHidden();
  await page.getByRole('button',{name:'Add account',exact:true}).click();
  const editor=page.getByRole('dialog',{name:'Add account',exact:true});
  await expect(editor.getByLabel('Account status',{exact:true})).toBeHidden();
  await editor.getByLabel('Account name',{exact:true}).fill('Synthetic mobile account');
  await editor.getByRole('button',{name:'Save changes',exact:true}).click();
  await expect(editor).toHaveCount(0);
  await expect(page.getByRole('heading',{name:'Synthetic mobile account',exact:true})).toBeVisible();
  await expect(page.getByRole('heading',{name:'Synthetic mobile account',exact:true})).toBeFocused();
  await page.screenshot({path:'test-results/accounts-mobile-overhaul.png',animations:'disabled'});
  const lastAction=page.getByRole('button',{name:'0 Drafts',exact:true});await lastAction.focus();
  const actionBounds=await lastAction.boundingBox(),noticeBounds=await page.locator('.notice').boundingBox();
  expect(actionBounds).not.toBeNull();expect(noticeBounds).not.toBeNull();
  expect(actionBounds!.y+actionBounds!.height).toBeLessThanOrEqual(noticeBounds!.y);
  const account=await page.getByRole('combobox',{name:'Working account',exact:true}).inputValue();
  await page.getByRole('button',{name:'All accounts',exact:true}).click();
  await expect(page.getByRole('button',{name:/Synthetic mobile account/})).toBeVisible();
  await expect(page.getByRole('button',{name:/Synthetic mobile account/})).toBeFocused();
  await expect(page.getByRole('combobox',{name:'Working account',exact:true})).toHaveValue(account);
  for(const width of[390,320]){
    await page.setViewportSize({width,height:844});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  await trigger.click();
  await drawer.getByRole('button',{name:'Sign out',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Sign in to your workspace',exact:true})).toBeVisible();
});

test('preserves the locked research account through Back and subsequent navigation',async({page,backend,remote})=>{
  const owner=new TestClient(backend.origin);await owner.login();
  const first=randomUUID(),second=randomUUID(),provider=randomUUID(),run=randomUUID();
  for(const [id,name]of[[first,'Synthetic previous account'],[second,'Synthetic research account']])expect((await owner.request('/api/v1/workspace/mutations','POST',{type:'save-account',id,name,industry:'',website:'',notes:''})).status).toBe(200);
  expect((await owner.request(`/api/v1/providers/${provider}`,'PUT',{config:{id:provider,label:'Synthetic delayed model',kind:'compatible',baseUrl:`${remote.url}/v1`,model:'fixture-model',keyMode:'none'}})).status).toBe(200);
  await signIn(page,backend.origin,backend.ownerPassword);await navigate(page,'Accounts');
  await page.getByRole('combobox',{name:'Working account',exact:true}).selectOption(first);
  await page.getByRole('combobox',{name:'Working account',exact:true}).selectOption(second);
  remote.setDelay(60_000);
  try{
    expect((await owner.request('/api/v1/jobs','POST',{runId:run,threadId:randomUUID(),workflow:'research',providerId:provider,accountId:second,connectorIds:[],sourceSelection:'none',prompt:'Summarize synthetic saved account context.'})).status).toBe(202);
    await expect.poll(()=>remote.modelRequests.length).toBeGreaterThan(0);
    await page.reload();
    const account=page.getByRole('combobox',{name:'Working account',exact:true});
    await expect(account).toBeDisabled();await expect(account).toHaveValue(second);
    await page.goBack();
    await expect(account).toHaveValue(second);
    await expect(page.getByRole('alert')).toContainText('before changing its customer scope');
    expect(new URL(page.url()).searchParams.get('account')).toBe(second);
    await navigate(page,'Pipeline');await page.goBack();
    await expect(page.getByRole('heading',{name:'Accounts',exact:true})).toBeFocused();
    await expect(account).toHaveValue(second);
  }finally{expect((await owner.request(`/api/v1/jobs/${run}/cancellations`,'POST')).status).toBe(200);}
});

test('makes the empty account workspace explicitly read-only for a viewer',async({page,backend})=>{
  const owner=new TestClient(backend.origin);await owner.login();
  const response=await owner.request('/api/v1/invitations','POST',{email:'synthetic-viewer@example.test',role:'viewer'});
  expect(response.status).toBe(201);
  const invitation=(await response.json()).value;
  const token=new URL(invitation.url).searchParams.get('invite');if(!token)throw new Error('Synthetic viewer invitation was missing.');
  const viewer=new TestClient(backend.origin);await viewer.acceptInvitation(token,'Synthetic viewer');
  await signIn(page,backend.origin,'Synthetic-invited-password-42!','synthetic-viewer@example.test');
  await navigate(page,'Accounts');
  await expect(page.getByRole('button',{name:'Add account',exact:true})).toHaveCount(0);
  await expect(page.getByText('Ask an owner, admin or member to add accounts to this workspace.',{exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Import customers from CSV',exact:true})).toBeDisabled();
  await page.getByRole('button',{name:'Import / export',exact:true}).click();
  await expect(page.getByRole('button',{name:'Export customer CSV',exact:true})).toBeEnabled();
});

test('opens feature settings at the requested section before and after the lazy view is cached',async({page,backend})=>{
  await signIn(page,backend.origin,backend.ownerPassword);
  for(let visit=0;visit<2;visit++){
    await navigate(page,'Accounts');
    await page.getByRole('button',{name:'Settings for this feature',exact:true}).click();
    const section=page.locator('#settings-catalog');
    await expect(section).toBeFocused();await expect(section).toBeInViewport();
    expect(await section.evaluate(element=>element.getBoundingClientRect().top)).toBeGreaterThanOrEqual(80);
    expect(new URL(page.url()).hash).toBe('#settings-catalog');
  }
});
