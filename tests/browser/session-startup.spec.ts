import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {createServer,type ViteDevServer} from 'vite';
import react from '@vitejs/plugin-react';
import {test,expect} from './fixtures';

test('development Strict Mode reaches sign-in and returns there if the opening session expires',async({page,backend})=>{
  test.setTimeout(60_000);
  const folder=await mkdtemp(join(tmpdir(),'ofe-session-startup-'));
  let frontend:ViteDevServer|undefined;
  try{
    frontend=await createServer({
      configFile:false,root:resolve('apps/web'),cacheDir:join(folder,'vite'),plugins:[react()],
      define:{'process.env.NODE_ENV':JSON.stringify('development')},
      server:{host:'127.0.0.1',port:0,strictPort:true,hmr:false,watch:null,proxy:{'/api':{target:backend.origin,headers:{Origin:backend.origin}}}},
    });
    await frontend.listen();
    const address=frontend.httpServer?.address();
    if(!address||typeof address==='string')throw new Error('The isolated development frontend did not bind.');
    const origin=`http://127.0.0.1:${address.port}`;
    let probes=0;
    const styleViolations:string[]=[];
    page.on('console',message=>{if(message.type()==='error'&&/style/i.test(message.text())&&/Content Security Policy/i.test(message.text()))styleViolations.push(message.text());});
    page.on('request',request=>{if(new URL(request.url()).pathname==='/api/v1/auth/session')probes++;});
    const signIn=page.getByRole('heading',{name:'Sign in to your workspace',exact:true});
    const startupError=page.getByRole('heading',{name:'Could not open the workspace',exact:true});
    for(let attempt=0;attempt<3;attempt++){
      await page.goto(origin);
      await expect(signIn).toBeVisible();
      await expect(startupError).toHaveCount(0);
      await expect(page.locator('body')).toHaveCSS('margin','0px');
      await expect(page.locator('body')).toHaveCSS('font-family',/sans-serif/);
      await expect(page.locator('.login-screen')).toHaveCSS('display','grid');
    }
    expect(probes).toBeGreaterThanOrEqual(6);
    await page.getByLabel('Email',{exact:true}).fill('owner@example.test');
    await page.getByLabel('Password',{exact:true}).fill(backend.ownerPassword);
    await page.getByRole('button',{name:'Sign in',exact:true}).click();
    await expect(page.getByRole('heading',{name:'Overview',exact:true})).toBeVisible();
    await page.route('**/api/v1/state',route=>route.fulfill({status:401,json:{ok:false,error:{code:'OFE_AUTH_REQUIRED',message:'Synthetic expired session.'}}}));
    await page.reload();
    await expect(signIn).toBeVisible();
    await expect(startupError).toHaveCount(0);
    await page.setViewportSize({width:390,height:844});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    expect(styleViolations).toEqual([]);
  }finally{
    await frontend?.close();
    await rm(folder,{recursive:true,force:true});
  }
});
