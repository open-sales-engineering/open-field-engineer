import {test,expect} from './fixtures';
import type {Page} from '@playwright/test';

async function signIn(page:Page,password:string){
  await page.getByLabel('Email',{exact:true}).fill('owner@example.test');
  await page.getByLabel('Password',{exact:true}).fill(password);
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Overview',exact:true})).toBeVisible();
}
async function settings(page:Page){
  const trigger=page.getByRole('button',{name:'Open navigation',exact:true});if(await trigger.isVisible())await trigger.click();
  await page.getByRole('button',{name:'Settings',exact:true}).click();
  await expect(page.getByRole('switch',{name:'Dark mode',exact:true})).toBeVisible();
}
function contrast(foreground:string,background:string){
  const luminance=(color:string)=>{
    const values=color.match(/[0-9.]+/g);if(!values||values.length<3)throw new Error('Expected an RGB color.');
    return values.slice(0,3).reduce((sum,value,index)=>{
      const channel=Number(value)/255;const linear=channel<=0.04045?channel/12.92:((channel+0.055)/1.055)**2.4;
      return sum+linear*(index===0?0.2126:index===1?0.7152:0.0722);
    },0);
  };
  const a=luminance(foreground);const b=luminance(background);
  return(Math.max(a,b)+0.05)/(Math.min(a,b)+0.05);
}

test('applies saved appearance before React loads and reconciles OS changes during startup',async({page,backend})=>{
  const bundle=Promise.withResolvers<void>();
  await page.emulateMedia({colorScheme:'dark'});
  await page.route((url)=>/\/assets\/index-[^/]+\.js$/.test(url.pathname),async(route)=>{await bundle.promise;await route.continue();});
  try{
    await page.goto(backend.origin,{waitUntil:'commit'});
    await expect(page.locator('html')).toHaveAttribute('data-theme','dark');
    await expect(page.locator('#root')).toBeEmpty();
    await page.emulateMedia({colorScheme:'light'});bundle.resolve();
    await expect(page.getByRole('heading',{name:'Sign in to your workspace'})).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-theme','light');
  }finally{bundle.resolve();}
});
test('retains explicit dark mode before the React entry runs',async({page,backend})=>{
  await page.emulateMedia({colorScheme:'light'});
  await page.addInitScript(()=>localStorage.setItem('ofe.appearance','dark'));
  await page.route((url)=>/\/assets\/index-[^/]+\.js$/.test(url.pathname),(route)=>route.abort());
  await page.goto(backend.origin,{waitUntil:'domcontentloaded'});
  await expect(page.locator('html')).toHaveAttribute('data-theme','dark');
  await expect(page.locator('body')).toHaveCSS('background-color','rgb(16, 27, 37)');
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content','#101b25');
});
test('exposes a Settings-only toggle with saved, system and cross-tab behavior',async({page,backend})=>{
  await page.emulateMedia({colorScheme:'dark'});await page.goto(backend.origin);
  await expect(page.locator('html')).toHaveAttribute('data-theme','dark');
  await expect(page.getByRole('combobox',{name:'Appearance',exact:true})).toHaveCount(0);
  await expect(page.getByRole('switch',{name:'Dark mode',exact:true})).toHaveCount(0);
  await signIn(page,backend.ownerPassword);
  await expect(page.locator('.sidebar').getByRole('switch')).toHaveCount(0);
  await settings(page);const toggle=page.getByRole('switch',{name:'Dark mode',exact:true});
  await expect(toggle).toBeChecked();
  await toggle.focus();await page.keyboard.press('Space');
  await expect(page.locator('html')).toHaveAttribute('data-theme','light');
  expect(await page.evaluate(()=>localStorage.getItem('ofe.appearance'))).toBe('light');
  await page.reload();await settings(page);await expect(toggle).not.toBeChecked();
  const other=await page.context().newPage();
  try{
    await other.goto(backend.origin);await settings(other);
    await other.getByRole('switch',{name:'Dark mode',exact:true}).check();
    await expect(toggle).toBeChecked();await expect(page.locator('html')).toHaveAttribute('data-theme','dark');
  }finally{await other.close();}
  await page.getByRole('button',{name:'Use system appearance'}).click();
  await page.emulateMedia({colorScheme:'light'});
  await expect(toggle).not.toBeChecked();await expect(page.locator('html')).toHaveAttribute('data-theme','light');
  const size=await toggle.boundingBox();expect(size?.width).toBe(46);expect(size?.height).toBe(26);
});
test('groups every requested page, uses the sunflower and supports native keyboard disclosure',async({page,backend})=>{
  await page.goto(backend.origin);
  await expect(page.locator('img.app-logo')).toHaveAttribute('src','/sunflower.svg');
  const favicon=await page.locator('link[rel="icon"]').getAttribute('href');
  expect(new URL(favicon??'',backend.origin).pathname).toBe('/sunflower.svg');
  await signIn(page,backend.ownerPassword);
  await expect(page.locator('.brand-mark')).toHaveCount(0);
  expect(await page.locator('img.app-logo').evaluate((image)=>image instanceof HTMLImageElement&&image.complete&&image.naturalWidth>0)).toBe(true);
  const nav=page.getByRole('navigation',{name:'Main navigation'});
  await expect(nav.locator('.nav-primary > :nth-child(1)')).toHaveText('Overview');
  await expect(nav.locator('.nav-primary > :nth-child(2)')).toHaveText('Chat');
  for(const [section,names]of[
    ['Customers',['Accounts','Pipeline','Engagements','Next steps','Follow-ups','Drafts','Demos','Tickets','RFI / RFP']],
    ['Product',['Product feedback','Release Radar']],
    ['My work',['Reminders','Daily briefs','Work Week','Career','Memory']],
    ['Events',['Events & analytics','CFP suggestions']],
    ['Knowledge',['Note Vault','Source discovery']],
  ]as const)expect(await nav.getByRole('list',{name:section,exact:true}).getByRole('button').evaluateAll(buttons=>buttons.map(button=>button.getAttribute('aria-label')))).toEqual([...names]);
  await expect(nav.getByRole('button',{name:'Career',exact:true})).toHaveAccessibleDescription('Private to you');
  await expect(nav.locator('.nav-footer').getByRole('button',{name:'Settings',exact:true})).toBeVisible();
  const customers=nav.locator('details[data-section="customers"]');
  const product=nav.locator('details[data-section="product"]');
  await customers.locator('summary').focus();await page.keyboard.press('Space');
  await expect(customers).not.toHaveAttribute('open');
  await expect(nav.getByRole('button',{name:'Accounts',exact:true})).toBeHidden();
  await page.keyboard.press('Tab');await expect(product.locator('summary')).toBeFocused();
  for(const section of['product','my-work','events','meta']){
    const group=nav.locator(`details[data-section="${section}"]`);
    await group.locator('summary').press('Enter');await expect(group).not.toHaveAttribute('open');
  }
  for(const name of['Overview','Chat','Server tasks'])await expect(nav.getByRole('button',{name,exact:true})).toBeVisible();
  await nav.getByRole('button',{name:'Chat',exact:true}).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading',{name:'Chat',exact:true})).toBeFocused();
  await expect(page.getByRole('textbox',{name:'Assistant request',exact:true})).toBeVisible();
  await customers.locator('summary').press('Enter');
  await nav.getByRole('button',{name:'Accounts',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Accounts',exact:true})).toBeFocused();
  await expect(nav.locator('details[data-section="events"]')).not.toHaveAttribute('open');
  await page.goto(`${backend.origin}/?view=assistant`);
  await expect(page.getByRole('heading',{name:'Chat',exact:true})).toBeVisible();
  await expect(page.getByRole('navigation',{name:'Main navigation'}).getByRole('button',{name:'Chat',exact:true})).toHaveAttribute('aria-current','page');
  for(const group of await page.getByRole('navigation',{name:'Main navigation'}).locator('details').all())await group.locator('summary').click();
  await page.mouse.move(1000,120);
  await page.screenshot({path:'test-results/chat-navigation.png',animations:'disabled'});
});
test('keeps dark dialog/error contrast and captures the sunflower Settings UI',async({page,backend})=>{
  const errors:string[]=[];page.on('pageerror',(error)=>errors.push(error.message));
  await page.addInitScript(()=>localStorage.setItem('ofe.appearance','dark'));
  await page.goto(backend.origin);await signIn(page,backend.ownerPassword);
  await page.getByRole('button',{name:'Accounts',exact:true}).click();
  await page.getByRole('button',{name:'Add account',exact:true}).first().click();
  const dialog=page.getByRole('dialog',{name:'Add account',exact:true});
  await expect(dialog).toHaveCSS('background-color','rgb(32, 51, 65)');
  await page.route('**/api/v1/workspace/mutations',(route)=>route.fulfill({status:400,contentType:'application/json',body:JSON.stringify({ok:false,error:{code:'OFE_SYNTHETIC',message:'Synthetic validation failure.'}})}));
  await dialog.getByLabel('Account name').fill('Synthetic appearance fixture');
  await dialog.getByRole('button',{name:'Save changes'}).click();
  const alert=dialog.getByRole('alert');await expect(alert).toContainText('Synthetic validation failure.');
  const colors=await alert.evaluate((element)=>({foreground:getComputedStyle(element).color,background:getComputedStyle(element).backgroundColor}));
  expect(contrast(colors.foreground,colors.background)).toBeGreaterThanOrEqual(4.5);
  await dialog.getByRole('button',{name:'Cancel',exact:true}).click();
  await settings(page);
  await expect(page.getByRole('button',{name:'Save AI customization'})).toBeVisible();
  for(const section of['customers','product','my-work','events'])await page.locator(`details[data-section="${section}"] summary`).click();
  const toggle=page.getByRole('switch',{name:'Dark mode',exact:true});
  await toggle.uncheck();await page.mouse.move(1000,120);
  await page.screenshot({path:'test-results/appearance-light.png',animations:'disabled'});
  await toggle.check();await page.mouse.move(1000,120);
  await page.screenshot({path:'test-results/appearance-dark.png',animations:'disabled'});
  expect(errors).toEqual([]);
});
test('reports appearance storage failure without blocking other profile storage',async({page,backend})=>{
  await page.emulateMedia({colorScheme:'light'});
  await page.addInitScript(()=>{
    const save=Storage.prototype.setItem;
    Storage.prototype.setItem=function(key,value){
      if(key==='ofe.appearance')throw new DOMException('Synthetic storage restriction','QuotaExceededError');
      save.call(this,key,value);
    };
  });
  await page.goto(backend.origin);await signIn(page,backend.ownerPassword);await settings(page);
  await page.getByRole('switch',{name:'Dark mode',exact:true}).check();
  await expect(page.locator('html')).toHaveAttribute('data-theme','dark');
  await expect(page.getByRole('alert')).toContainText('could not be saved');
});
test('keeps the Settings toggle available on narrow screens',async({page,backend})=>{
  await page.setViewportSize({width:390,height:844});await page.goto(backend.origin);
  await signIn(page,backend.ownerPassword);await settings(page);
  await page.getByRole('switch',{name:'Dark mode',exact:true}).check();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('keeps the workbench text and input boundaries readable in both themes',async({page,backend})=>{
  await page.emulateMedia({colorScheme:'light'});await page.goto(backend.origin);await signIn(page,backend.ownerPassword);
  for(const colorScheme of['light','dark']as const){
    await page.emulateMedia({colorScheme});
    await expect(page.locator('html')).toHaveAttribute('data-theme',colorScheme);
    await page.getByRole('button',{name:'Accounts',exact:true}).click();
    const navigationColors=await page.getByRole('button',{name:'Settings',exact:true}).evaluate(button=>({
      foreground:getComputedStyle(button).color,background:getComputedStyle(button.closest('.sidebar')!).backgroundColor,
    }));
    expect(contrast(navigationColors.foreground,navigationColors.background)).toBeGreaterThanOrEqual(4.5);
    await page.getByRole('button',{name:'Add account',exact:true}).click();
    const dialog=page.getByRole('dialog',{name:'Add account',exact:true});
    const inputColors=await dialog.getByLabel('Account name',{exact:true}).evaluate(input=>{
      const style=getComputedStyle(input);return{foreground:style.color,background:style.backgroundColor,border:style.borderTopColor};
    });
    expect(contrast(inputColors.foreground,inputColors.background)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(inputColors.border,inputColors.background)).toBeGreaterThanOrEqual(3);
    await dialog.getByRole('button',{name:'Cancel',exact:true}).click();
  }
});
