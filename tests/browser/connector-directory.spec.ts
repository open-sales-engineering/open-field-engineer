import {randomUUID} from 'node:crypto';
import {test,expect} from './fixtures';
import {TestClient} from '../support/server';

test('connects a directory service with automatic registration and tracks work through workspace-defined stages',async({page,backend})=>{
  const owner=new TestClient(backend.origin);await owner.login();
  const accountId=randomUUID();
  await owner.request('/api/v1/workspace/mutations','POST',{type:'save-account',id:accountId,name:'Synthetic directory customer',industry:'',website:'',notes:''});
  expect((await owner.request('/api/v1/catalog/records','POST',{kind:'stage',data:{name:'Synthetic security review',outcome:'open'}})).status).toBe(201);
  expect((await owner.request('/api/v1/catalog/records','POST',{kind:'engagement-type',data:{name:'Synthetic architecture workshop'}})).status).toBe(201);

  await page.goto(backend.origin);
  await page.getByLabel('Email',{exact:true}).fill('owner@example.test');
  await page.getByLabel('Password',{exact:true}).fill(backend.ownerPassword);
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Overview',exact:true})).toBeVisible();

  await page.getByRole('button',{name:'Settings',exact:true}).click();
  const directory=page.locator('#settings-mcp');
  for(const name of['GitHub','Salesforce','HubSpot','Atlassian','Vanta','Expensify','Notion','Linear','Ramp'])await expect(directory.getByRole('button',{name:`Connect ${name}`,exact:true})).toBeVisible();
  await directory.getByRole('combobox',{name:'Tier',exact:true}).selectOption('3');
  await expect(directory.getByRole('button',{name:/^Connect /})).toHaveCount(2);
  await directory.getByRole('combobox',{name:'Tier',exact:true}).selectOption('0');
  await directory.getByLabel('Search connectors').fill('linear');
  await expect(directory.getByRole('button',{name:/^Connect /})).toHaveCount(1);
  await directory.getByRole('button',{name:'Connect Linear',exact:true}).click();
  let dialog=page.getByRole('dialog',{name:'Connect Linear',exact:true});
  await expect(dialog.getByLabel('MCP endpoint URL')).toHaveValue('https://mcp.linear.app/mcp');
  await expect(dialog.getByRole('combobox',{name:'Authentication',exact:true})).toHaveValue('oauth');
  await expect(dialog.getByRole('combobox',{name:'OAuth client',exact:true})).toHaveValue('dynamic');
  await expect(dialog.getByLabel('Registered OAuth client ID')).toHaveCount(0);
  await expect(dialog.getByRole('combobox',{name:'Region or environment',exact:true})).toBeVisible();
  await dialog.getByRole('button',{name:'Save connector'}).click();
  await expect(dialog).not.toBeVisible();
  await expect(directory.getByText('1 added',{exact:true})).toBeVisible();
  await expect(page.locator('article.configuration-card').filter({hasText:'Linear'})).toHaveCount(1);

  await directory.getByLabel('Search connectors').fill('salesforce');
  await directory.getByRole('button',{name:'Connect Salesforce',exact:true}).click();
  dialog=page.getByRole('dialog',{name:'Connect Salesforce',exact:true});
  await expect(dialog.getByRole('combobox',{name:'OAuth client',exact:true})).toHaveValue('registered');
  await expect(dialog.getByLabel('Registered OAuth client ID')).toBeVisible();
  await expect(dialog.getByLabel('Authorization server issuer')).toHaveValue(/^https:\/\//);
  await dialog.getByRole('button',{name:'Close dialog',exact:true}).click();
  await directory.getByLabel('Search connectors').fill('no such synthetic service');
  await expect(directory.getByText(/No connector matches/)).toBeVisible();

  await page.getByRole('button',{name:'Pipeline',exact:true}).click();
  await page.getByRole('button',{name:'Add opportunity',exact:true}).first().click();
  dialog=page.getByRole('dialog',{name:'Add opportunity',exact:true});
  const stage=dialog.getByRole('combobox',{name:'Stage',exact:true});
  await expect(stage.getByRole('option')).toHaveText(['Synthetic security review']);
  await dialog.getByRole('combobox',{name:'Account',exact:true}).selectOption(accountId);
  await dialog.getByLabel('Opportunity name').fill('Synthetic directory opportunity');
  await dialog.getByRole('button',{name:'Save changes'}).click();
  await expect(dialog).not.toBeVisible();
  const column=page.getByRole('region',{name:'Synthetic security review opportunities',exact:true});
  await expect(column.getByRole('heading',{name:'Synthetic directory opportunity',exact:true})).toBeVisible();
  await expect(page.getByRole('region',{name:'Discovery opportunities',exact:true})).toHaveCount(0);

  await page.getByRole('button',{name:'Engagements',exact:true}).click();
  await page.getByRole('button',{name:'Add engagement',exact:true}).first().click();
  dialog=page.getByRole('dialog',{name:'Add engagement notes',exact:true});
  await expect(dialog.getByRole('combobox',{name:'Engagement type',exact:true}).getByRole('option')).toHaveText(['Synthetic architecture workshop']);
});
