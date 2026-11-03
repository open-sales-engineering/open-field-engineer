import {test,expect,_electron} from '@playwright/test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {testServer} from '../support/server';

test('thin Electron shell connects to the same authenticated server as the browser',async()=>{
  const backend=await testServer();
  const folder=await mkdtemp(join(tmpdir(),'ofe-thin-client-'));
  const packaged=process.env.OFE_TEST_PACKAGED_CLIENT;
  let app:Awaited<ReturnType<typeof _electron.launch>>|undefined;
  try{
    app=await _electron.launch({
      // An explicit development path skips Playwright's startup loader and can race its inspector.
      ...(packaged?{executablePath:packaged}:{}),
      args:[...(process.platform==='linux'&&process.env.CI?['--no-sandbox']:[]),...(packaged?[]:[resolve('apps/desktop')])],
      env:{PATH:process.env.PATH??'',HOME:process.env.HOME??'',DISPLAY:process.env.DISPLAY??'',OFE_SERVER_URL:backend.origin,OFE_CLIENT_PROFILE_DIR:folder},
    });
    const page=await app.firstWindow();
    await page.getByLabel('Email',{exact:true}).fill('owner@example.test');
    await page.getByLabel('Password',{exact:true}).fill(backend.ownerPassword);
    await page.getByRole('button',{name:'Sign in',exact:true}).click();
    await expect(page.getByRole('heading',{name:'Overview',exact:true})).toBeVisible();
    expect(await page.evaluate(()=>typeof Reflect.get(window,'fieldEngineer'))).toBe('undefined');
    expect(await page.evaluate(()=>typeof window.require)).toBe('undefined');
    await page.getByRole('button',{name:'Career',exact:true}).click();
    await expect(page.getByText('Private career workspace',{exact:true})).toBeVisible();
  }finally{await app?.close();await backend.close();await rm(folder,{recursive:true,force:true});}
});
