import {test,expect} from './fixtures';

test('customer CSV mapping and reviewed application expose real CSV and workbook downloads',async({page,backend})=>{
  await page.goto(backend.origin);await page.getByLabel('Email',{exact:true}).fill('owner@example.test');await page.getByLabel('Password',{exact:true}).fill(backend.ownerPassword);await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await page.getByRole('button',{name:'Accounts',exact:true}).click();
  await page.getByRole('button',{name:'Import customers from CSV'}).click();
  const dialog=page.getByRole('dialog',{name:'Map and review customer CSV import'});
  await dialog.getByLabel('Customer CSV',{exact:true}).setInputFiles({name:'synthetic-customers.csv',mimeType:'text/csv',buffer:Buffer.from('name,industry,notes\nSynthetic CSV customer,Synthetic industry,Synthetic imported context\n')});
  await dialog.getByRole('button',{name:'Preview mapped customer rows'}).click();
  await expect(dialog.getByRole('heading',{name:'Row 2: Synthetic CSV customer'})).toBeVisible();
  await dialog.getByRole('button',{name:'Apply all reviewed row decisions'}).click();await expect(dialog).not.toBeVisible();
  await page.getByRole('button',{name:'Synthetic CSV customer Synthetic industry'}).click();
  await expect(page.getByText('Synthetic imported context',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Import / export',exact:true}).click();
  let download=page.waitForEvent('download');await page.getByRole('button',{name:'Export customer CSV'}).click();expect((await download).suggestedFilename()).toBe('customers.csv');
  await page.getByRole('button',{name:'Import / export',exact:true}).click();
  download=page.waitForEvent('download');await page.getByRole('button',{name:'Export multi-sheet workbook'}).click();expect((await download).suggestedFilename()).toBe('customer-workbook.xlsx');
  await page.reload();await page.getByRole('button',{name:'Accounts',exact:true}).click();await expect(page.getByRole('button',{name:'Synthetic CSV customer Synthetic industry'})).toBeVisible();
});
