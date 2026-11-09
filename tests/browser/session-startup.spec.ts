import {test,expect} from './fixtures';
import {testFrontend} from '../support/frontend';

test('development Strict Mode reaches sign-in and returns there if the opening session expires',async({page,backend})=>{
  test.setTimeout(60_000);
  const frontend=await testFrontend(backend.origin);
  try{
    const origin=frontend.origin;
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
    await frontend.close();
  }
});
