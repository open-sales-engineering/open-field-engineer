import {test,expect} from './fixtures';
import {testServer} from '../support/server';
import {testFrontend} from '../support/frontend';

test('initial development login requires a password change and remembers graduated-feature adoption',async({page})=>{
  test.setTimeout(60_000);
  const backend=await testServer({NODE_ENV:'development',OFE_BOOTSTRAP_EMAIL:'admin@example.test',OFE_BOOTSTRAP_PASSWORD:'admin'});
  let frontend:Awaited<ReturnType<typeof testFrontend>>|undefined;
  try{
    frontend=await testFrontend(backend.origin);
    await page.goto(frontend.origin);
    await page.getByLabel('Email or admin',{exact:true}).fill('admin');
    await page.getByLabel('Password',{exact:true}).fill('admin');
    await page.getByRole('button',{name:'Sign in',exact:true}).click();
    const required=page.getByRole('heading',{name:'Change your initial password',exact:true});
    await expect(required).toBeVisible();
    await expect(required).toBeFocused();
    await expect(page.getByRole('heading',{name:'Overview',exact:true})).toHaveCount(0);
    await page.reload();await expect(required).toBeVisible();
    await page.getByLabel('Current password',{exact:true}).fill('admin');
    await page.getByLabel('New password',{exact:true}).fill('Synthetic-development-password-42!');
    await page.getByLabel('Confirm new password',{exact:true}).fill('Synthetic-development-password-42!');
    await page.getByRole('button',{name:'Change password and continue',exact:true}).click();
    await expect(page.getByRole('heading',{name:'Overview',exact:true})).toBeVisible();
    await page.getByRole('button',{name:'Settings',exact:true}).click();
    const enabled=page.getByRole('switch',{name:'Enable all features by default',exact:true});
    await expect(enabled).not.toBeChecked();await enabled.focus();await page.keyboard.press('Space');await expect(enabled).toBeChecked();
    await page.getByRole('button',{name:'Save personal preferences',exact:true}).click();
    await expect(page.getByRole('status').filter({hasText:'Personal navigation and shortcuts saved.'})).toBeVisible();
    await page.reload();
    await page.getByRole('button',{name:'Settings',exact:true}).click();
    await expect(enabled).toBeChecked();
    await expect(page.getByText('No experimental features are currently offered. Existing features are graduated and remain available.',{exact:true})).toBeVisible();
    await page.getByRole('button',{name:'Sign out',exact:true}).click();
    await page.getByLabel('Email or admin',{exact:true}).fill('admin');
    await page.getByLabel('Password',{exact:true}).fill('Synthetic-development-password-42!');
    await page.getByRole('button',{name:'Sign in',exact:true}).click();
    await expect(page.getByRole('heading',{name:'Settings',exact:true})).toBeVisible();
    expect(new URL(page.url()).searchParams.get('view')).toBe('settings');
    await expect(enabled).toBeChecked();
    await expect(required).toHaveCount(0);
    await page.getByRole('button',{name:'Sign out',exact:true}).click();
    await expect(page.getByRole('heading',{name:'Sign in to your workspace',exact:true})).toBeVisible();
  }finally{try{await frontend?.close();}finally{await backend.close();}}
});
