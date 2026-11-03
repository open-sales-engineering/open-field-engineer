import {test,expect} from './fixtures';
import type {Page} from '@playwright/test';

async function signIn(page:Page,password:string){
  await page.getByLabel('Email',{exact:true}).fill('owner@example.test');
  await page.getByLabel('Password',{exact:true}).fill(password);
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Overview',exact:true})).toBeVisible();
}

function contrast(foreground:string,background:string){
  const luminance=(color:string)=>{
    const values=color.match(/[0-9.]+/g);
    if(!values||values.length<3)throw new Error('Expected an RGB color from the browser.');
    return values.slice(0,3).reduce((sum,value,index)=>{
      const channel=Number(value)/255;
      const linear=channel<=0.04045?channel/12.92:((channel+0.055)/1.055)**2.4;
      return sum+linear*(index===0?0.2126:index===1?0.7152:0.0722);
    },0);
  };
  const a=luminance(foreground);const b=luminance(background);
  return(Math.max(a,b)+0.05)/(Math.min(a,b)+0.05);
}

test('applies saved appearance before the React entry loads',async({page,backend})=>{
  await page.emulateMedia({colorScheme:'light'});
  await page.addInitScript(()=>localStorage.setItem('ofe.appearance','dark'));
  await page.route((url)=>/\/assets\/index-[^/]+\.js$/.test(url.pathname),(route)=>route.abort());
  await page.goto(backend.origin,{waitUntil:'domcontentloaded'});
  await expect(page.locator('html')).toHaveAttribute('data-theme','dark');
  await expect(page.locator('body')).toHaveCSS('background-color','rgb(16, 27, 37)');
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content','#101b25');
  await expect(page.locator('#root')).toBeEmpty();
});

test('reconciles system changes that happen while the app bundle is loading',async({page,backend})=>{
  const bundle=Promise.withResolvers<void>();
  await page.emulateMedia({colorScheme:'dark'});
  await page.route((url)=>/\/assets\/index-[^/]+\.js$/.test(url.pathname),async(route)=>{
    await bundle.promise;
    await route.continue();
  });
  try{
    await page.goto(backend.origin,{waitUntil:'commit'});
    await expect(page.locator('html')).toHaveAttribute('data-theme','dark');
    await page.emulateMedia({colorScheme:'light'});
    bundle.resolve();
    await expect(page.getByRole('combobox',{name:'Appearance',exact:true})).toHaveValue('system');
    await expect(page.locator('html')).toHaveAttribute('data-theme','light');
  }finally{bundle.resolve();}
});

test('follows the system and persists explicit appearance across login, reloads and tabs',async({page,backend})=>{
  await page.emulateMedia({colorScheme:'dark'});
  await page.goto(backend.origin);
  const picker=page.getByRole('combobox',{name:'Appearance',exact:true});
  await expect(picker).toHaveValue('system');
  await expect(page.locator('html')).toHaveAttribute('data-theme','dark');
  await page.emulateMedia({colorScheme:'light'});
  await expect(page.locator('html')).toHaveAttribute('data-theme','light');
  await picker.selectOption('dark');
  await expect(page.locator('html')).toHaveAttribute('data-theme','dark');
  expect(await page.evaluate(()=>localStorage.getItem('ofe.appearance'))).toBe('dark');
  await page.reload();
  await expect(picker).toHaveValue('dark');
  await signIn(page,backend.ownerPassword);
  await expect(picker).toHaveValue('dark');
  await picker.selectOption('light');
  await page.emulateMedia({colorScheme:'dark'});
  await expect(page.locator('html')).toHaveAttribute('data-theme','light');
  await page.reload();
  await expect(picker).toHaveValue('light');
  const other=await page.context().newPage();
  try{
    await other.goto(backend.origin);
    await other.getByRole('combobox',{name:'Appearance',exact:true}).selectOption('dark');
    await expect(picker).toHaveValue('dark');
    await expect(page.locator('html')).toHaveAttribute('data-theme','dark');
  }finally{await other.close();}
  await picker.selectOption('system');
  await expect(page.locator('html')).toHaveAttribute('data-theme','dark');
  await page.emulateMedia({colorScheme:'light'});
  await expect(page.locator('html')).toHaveAttribute('data-theme','light');
});

test('groups exactly the requested pages and supports keyboard collapse without losing other links',async({page,backend})=>{
  await page.goto(backend.origin);
  await signIn(page,backend.ownerPassword);
  const nav=page.getByRole('navigation',{name:'Main navigation'});
  for(const [section,names]of[
    ['Customers',['Accounts','Pipeline','Engagements']],
    ['Product',['Product feedback','Release Radar']],
    ['My work',['Reminders','Work Week','Career','Note Vault']],
  ]as const){
    const links=nav.getByRole('list',{name:section,exact:true});
    expect(await links.getByRole('button').allTextContents()).toEqual([...names]);
  }
  const customers=nav.locator('details[data-section="customers"]');
  const product=nav.locator('details[data-section="product"]');
  const work=nav.locator('details[data-section="my-work"]');
  await customers.locator('summary').focus();
  await page.keyboard.press('Space');
  await expect(customers).not.toHaveAttribute('open');
  await expect(nav.getByRole('button',{name:'Accounts',exact:true})).toBeHidden();
  await page.keyboard.press('Tab');
  await expect(product.locator('summary')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(product).not.toHaveAttribute('open');
  await page.keyboard.press('Tab');
  await expect(work.locator('summary')).toBeFocused();
  await page.keyboard.press('Space');
  await expect(work).not.toHaveAttribute('open');
  for(const name of['Overview','Follow-ups','RFI / RFP','Memory','Events & analytics','Next steps','Drafts','Research assistant','Server tasks','Settings']){
    await expect(nav.getByRole('button',{name,exact:true})).toBeVisible();
  }
  await customers.locator('summary').press('Enter');
  await nav.getByRole('button',{name:'Accounts',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Accounts',exact:true})).toBeFocused();
  await expect(work).not.toHaveAttribute('open');
  await product.locator('summary').press('Space');
  const feedback=page.waitForResponse((response)=>response.url().endsWith('/api/v1/feedback'));
  await nav.getByRole('button',{name:'Product feedback',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Product feedback',exact:true})).toBeVisible();
  expect((await feedback).ok()).toBe(true);
});

test('themes dialog, form, error and action surfaces with readable dark-mode contrast',async({page,backend})=>{
  const errors:string[]=[];page.on('pageerror',(error)=>errors.push(error.message));
  await page.goto(backend.origin);
  await page.getByRole('combobox',{name:'Appearance',exact:true}).selectOption('dark');
  await signIn(page,backend.ownerPassword);
  await page.getByRole('button',{name:'Accounts',exact:true}).click();
  await page.getByRole('button',{name:'Add account',exact:true}).first().click();
  const dialog=page.getByRole('dialog',{name:'Add account',exact:true});
  await expect(dialog).toHaveCSS('background-color','rgb(32, 51, 65)');
  await expect(dialog.getByLabel('Account name')).toHaveCSS('background-color','rgb(24, 40, 53)');
  await page.route('**/api/v1/workspace/mutations',(route)=>route.fulfill({status:400,contentType:'application/json',body:JSON.stringify({ok:false,error:{code:'OFE_SYNTHETIC',message:'Synthetic validation failure.'}})}));
  await dialog.getByLabel('Account name').fill('Synthetic appearance fixture');
  await dialog.getByRole('button',{name:'Save changes'}).click();
  const alert=dialog.getByRole('alert');
  await expect(alert).toContainText('Synthetic validation failure.');
  const alertColors=await alert.evaluate((element)=>({foreground:getComputedStyle(element).color,background:getComputedStyle(element).backgroundColor}));
  expect(contrast(alertColors.foreground,alertColors.background)).toBeGreaterThanOrEqual(4.5);
  const actionColors=await dialog.getByRole('button',{name:'Save changes'}).evaluate((element)=>({foreground:getComputedStyle(element).color,background:getComputedStyle(element).backgroundColor}));
  expect(contrast(actionColors.foreground,actionColors.background)).toBeGreaterThanOrEqual(4.5);
  await dialog.getByRole('button',{name:'Cancel',exact:true}).click();
  await page.getByRole('button',{name:'Overview',exact:true}).click();
  await page.getByRole('navigation',{name:'Main navigation'}).locator('details[data-section="customers"] summary').click();
  await page.getByRole('navigation',{name:'Main navigation'}).locator('details[data-section="product"] summary').click();
  await page.getByRole('navigation',{name:'Main navigation'}).locator('details[data-section="my-work"] summary').click();
  await page.mouse.move(1000,120);
  await page.getByRole('combobox',{name:'Appearance',exact:true}).selectOption('light');
  await page.screenshot({path:'test-results/appearance-light.png',fullPage:true,animations:'disabled'});
  await page.getByRole('combobox',{name:'Appearance',exact:true}).selectOption('dark');
  await page.mouse.move(1000,120);
  await page.screenshot({path:'test-results/appearance-dark.png',fullPage:true,animations:'disabled'});
  expect(errors).toEqual([]);
});

test('reports storage failure while allowing a temporary appearance change',async({page,backend})=>{
  await page.emulateMedia({colorScheme:'light'});
  await page.addInitScript(()=>{
    Storage.prototype.setItem=()=>{throw new DOMException('Synthetic storage restriction','QuotaExceededError');};
  });
  await page.goto(backend.origin);
  await page.getByRole('combobox',{name:'Appearance',exact:true}).selectOption('dark');
  await expect(page.locator('html')).toHaveAttribute('data-theme','dark');
  await expect(page.getByRole('alert')).toContainText('could not be saved');
});

test('keeps appearance and section controls available on narrow screens',async({page,backend})=>{
  await page.setViewportSize({width:390,height:844});
  await page.goto(backend.origin);
  await signIn(page,backend.ownerPassword);
  await page.getByRole('combobox',{name:'Appearance',exact:true}).selectOption('dark');
  const nav=page.getByRole('navigation',{name:'Main navigation'});
  for(const section of['customers','product','my-work']){
    const group=nav.locator(`details[data-section="${section}"]`);
    await group.locator('summary').click();
    await expect(group).not.toHaveAttribute('open');
  }
  await expect(page.getByRole('combobox',{name:'Appearance',exact:true})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
