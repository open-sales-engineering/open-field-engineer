import {test,expect,_electron,type Page} from '@playwright/test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {testServer,TestClient} from '../support/server';
import {syntheticCompany} from '../support/company';
import {launchPackagedClient} from '../support/packaged-client';

test('thin Electron shell connects to the same authenticated server as the browser',async()=>{
  const backend=await testServer();
  const folder=await mkdtemp(join(tmpdir(),'ofe-thin-client-'));
  const packaged=process.env.OFE_TEST_PACKAGED_CLIENT;
  let app:Awaited<ReturnType<typeof _electron.launch>>|undefined;
  let artifact:Awaited<ReturnType<typeof launchPackagedClient>>|undefined;
  try{
    const owner=new TestClient(backend.origin);await owner.login();
    expect((await owner.request('/api/v1/company-configuration','PUT',{expectedVersion:0,configuration:syntheticCompany()})).status).toBe(200);
    const args=process.platform==='linux'&&process.env.CI?['--no-sandbox']:[];
    const env={PATH:process.env.PATH??'',HOME:process.env.HOME??'',DISPLAY:process.env.DISPLAY??'',XAUTHORITY:process.env.XAUTHORITY??'',OFE_SERVER_URL:backend.origin,OFE_CLIENT_PROFILE_DIR:folder,OFE_CLIENT_AUTOMATION:'1'};
    let page:Page;
    if(packaged){
      artifact=await launchPackagedClient(packaged,args,env);
      page=artifact.page;
    }else{
      app=await _electron.launch({args:[...args,resolve('apps/desktop')],env});
      page=await app.firstWindow();
      expect(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().map(window=>({visible:window.isVisible(),focusable:window.isFocusable()})))).toEqual([{visible:false,focusable:false}]);
    }
    await page.getByLabel('Email',{exact:true}).fill('owner@example.test');
    await expect(page.getByLabel('Email',{exact:true})).toHaveValue('owner@example.test');
    await page.getByLabel('Password',{exact:true}).fill(backend.ownerPassword);
    await expect(page.getByLabel('Password',{exact:true})).toHaveValue(backend.ownerPassword);
    const login=page.waitForRequest(request=>new URL(request.url()).pathname==='/api/v1/auth/login');
    await page.getByRole('button',{name:'Sign in',exact:true}).click();
    expect((await login).postDataJSON()).toEqual({email:'owner@example.test',password:backend.ownerPassword});
    await expect(page.getByRole('heading',{name:'Overview',exact:true})).toBeVisible();
    await page.getByRole('button',{name:'Demo',exact:true}).click();
    await expect(page.getByText('Demo registry / manual placeholders',{exact:true})).toBeVisible();
    await page.getByRole('button',{name:'Tickets',exact:true}).click();
    await expect(page.getByRole('heading',{name:'Choose a customer for support tickets'})).toBeVisible();
    expect(await page.evaluate(()=>typeof Reflect.get(window,'fieldEngineer'))).toBe('undefined');
    expect(await page.evaluate(()=>typeof window.require)).toBe('undefined');
    await page.getByRole('button',{name:'Career',exact:true}).click();
    await expect(page.getByText('Private career workspace',{exact:true})).toBeVisible();
    await page.getByRole('button',{name:'Settings',exact:true}).click();
    await expect(page.getByRole('heading',{name:'Company context and offerings',exact:true})).toBeVisible();
    await expect(page.getByRole('region',{name:'Synthetic Platform / Hybrid',exact:true})).toContainText('EUR 0.000125 / request');
    await page.getByRole('button',{name:'Edit company context',exact:true}).click();
    await page.getByRole('textbox',{name:'Company description',exact:true}).fill('Synthetic context saved through the thin desktop.');
    await page.getByRole('button',{name:'Save company context',exact:true}).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect((await(await owner.request('/api/v1/company-configuration')).json()).value.configuration.profile.description).toBe('Synthetic context saved through the thin desktop.');
    await page.getByRole('switch',{name:'Dark mode',exact:true}).check();
    await expect(page.locator('html')).toHaveAttribute('data-theme','dark');
    const product=page.getByRole('navigation',{name:'Main navigation'}).locator('details[data-section="product"]');
    await product.locator('summary').click();
    await expect(product).not.toHaveAttribute('open');
    await expect(page.getByRole('button',{name:'Product feedback',exact:true})).toBeHidden();
    await expect(page.locator('img.app-logo')).toHaveAttribute('src','/sunflower.svg');
    const realWorkspace=owner.workspaceId;
    await page.getByRole('button',{name:'Create demo workspace',exact:true}).click();
    const demo=page.getByRole('region',{name:'Demo workspace',exact:true});
    await expect(demo).toContainText('Fictional data');
    await page.getByRole('button',{name:'Accounts',exact:true}).click();
    await expect(page.getByRole('button',{name:/ACME Inc/}).first()).toBeVisible();
    await demo.getByRole('button',{name:'Reset demo workspace',exact:true}).click();
    const reset=page.getByRole('dialog',{name:'Reset demo workspace?',exact:true});
    await reset.getByRole('checkbox',{name:'I understand demo edits will be discarded',exact:true}).check();
    await reset.getByRole('button',{name:'Reset demo data',exact:true}).click();
    await expect(page.getByRole('heading',{name:'Overview',exact:true})).toBeVisible();
    await page.getByRole('combobox',{name:'Workspace',exact:true}).selectOption(realWorkspace);
    await expect(demo).not.toContainText('Fictional data');
    expect((await(await owner.request('/api/v1/company-configuration')).json()).value.configuration.profile.description).toBe('Synthetic context saved through the thin desktop.');
  }finally{
    try{await app?.close();await artifact?.close();}
    finally{await backend.close();await rm(folder,{recursive:true,force:true});}
  }
});
