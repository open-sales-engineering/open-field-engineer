import {test,expect} from './fixtures';
import {randomUUID} from 'node:crypto';
import {TestClient,testRepository} from '../support/server';

test('reminders, RFI sources, private memory and field-event reporting persist across client reloads',async({page,backend})=>{
  const errors:string[]=[];page.on('pageerror',(error)=>errors.push(error.message));
  await page.goto(backend.origin);
  await page.getByLabel('Email',{exact:true}).fill('owner@example.test');
  await page.getByLabel('Password',{exact:true}).fill(backend.ownerPassword);
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Overview',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Accounts',exact:true}).click();
  await page.getByRole('button',{name:'Add account',exact:true}).first().click();
  let dialog=page.getByRole('dialog',{name:'Add account',exact:true});
  await dialog.getByLabel('Account name').fill('Synthetic workflow customer');
  await dialog.getByLabel('Goals and context').fill('Synthetic requirements and technical workshop planning.');
  await dialog.getByRole('button',{name:'Save changes'}).click();await expect(dialog).not.toBeVisible();

  await page.getByRole('button',{name:'Reminders',exact:true}).click();
  await page.getByRole('button',{name:'Add private reminder'}).click();
  dialog=page.getByRole('dialog',{name:'Add reminder',exact:true});
  await dialog.getByLabel('Title',{exact:true}).fill('Synthetic private next action');
  await dialog.getByLabel('Description').fill('Prepare the synthetic workshop.');
  await dialog.getByRole('combobox',{name:'Priority',exact:true}).selectOption('high');
  await dialog.getByRole('button',{name:'Save reminder'}).click();await expect(dialog).not.toBeVisible();
  await expect(page.getByRole('heading',{name:'Synthetic private next action'})).toBeVisible();
  await page.getByRole('button',{name:'Snooze 1 day'}).click();
  await expect(page.getByText(/Snoozed until/)).toBeVisible();

  await page.getByRole('button',{name:'RFI / RFP',exact:true}).click();
  await page.getByRole('button',{name:'Add RFI workspace'}).click();
  dialog=page.getByRole('dialog',{name:'Add RFI workspace'});
  await dialog.getByLabel('Workspace title').fill('Synthetic evaluation RFI');
  await dialog.getByRole('combobox',{name:'Customer',exact:true}).selectOption({label:'Synthetic workflow customer'});
  await dialog.getByLabel('Description').fill('Synthetic data-portability requirements.');
  await dialog.getByRole('button',{name:'Save RFI record'}).click();await expect(dialog).not.toBeVisible();
  await page.getByLabel('Document',{exact:true}).setInputFiles({name:'synthetic-questions.csv',mimeType:'text/csv',buffer:Buffer.from('Question,Category\nDoes the synthetic product support JSON export?,Data portability\n')});
  await page.getByRole('button',{name:'Import file',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Does the synthetic product support JSON export?'})).toBeVisible();
  await page.getByRole('button',{name:'Add text evidence'}).click();
  dialog=page.getByRole('dialog',{name:'Add RFI evidence'});
  await dialog.getByLabel('Evidence title').fill('Synthetic product reference');
  await dialog.getByLabel('Source text').fill('The synthetic product exports portable JSON records.');
  await dialog.getByRole('button',{name:'Save RFI record'}).click();await expect(dialog).not.toBeVisible();
  await page.getByRole('button',{name:'Edit answer',exact:true}).click();
  dialog=page.getByRole('dialog',{name:'Edit RFI question / answer'});
  await dialog.getByLabel('Saved answer').fill('Human-reviewed synthetic JSON export answer.');
  await dialog.getByRole('combobox',{name:'Review status',exact:true}).selectOption('reviewed');
  await dialog.getByRole('button',{name:'Save RFI record'}).click();await expect(dialog).not.toBeVisible();
  await expect(page.getByText('Human-reviewed synthetic JSON export answer.',{exact:true})).toBeVisible();

  await page.getByRole('button',{name:'Memory',exact:true}).click();
  await expect(page.getByText(/Human-reviewed synthetic JSON export answer/)).toBeVisible();
  await page.getByRole('button',{name:'Add explicit memory'}).click();
  dialog=page.getByRole('dialog',{name:'Save explicit memory'});
  await dialog.getByRole('combobox',{name:'Kind',exact:true}).selectOption('preference');
  await dialog.getByLabel('Memory content').fill('Prefer concise synthetic technical updates.');
  await dialog.getByRole('button',{name:'Save memory'}).click();await expect(dialog).not.toBeVisible();

  await page.getByRole('button',{name:'Events & analytics',exact:true}).click();
  await page.getByRole('button',{name:'Add field event'}).click();
  dialog=page.getByRole('dialog',{name:'Add field event'});
  await dialog.getByLabel('Event title').fill('Synthetic technical workshop');
  await dialog.getByRole('combobox',{name:'Event kind',exact:true}).selectOption('workshop');
  await dialog.getByLabel('Attendees',{exact:true}).fill('5');
  await dialog.getByLabel('Starts',{exact:true}).fill('2026-03-24');
  await dialog.getByLabel('Ends',{exact:true}).fill('2026-03-24');
  await dialog.getByRole('checkbox',{name:'Synthetic workflow customer'}).check();
  await dialog.getByLabel('Recorded outcomes').fill('Synthetic evaluation questions captured.');
  await dialog.getByRole('button',{name:'Save field event'}).click();await expect(dialog).not.toBeVisible();
  await page.getByRole('button',{name:'Recorded-work analytics'}).click();
  await page.getByRole('button',{name:'Calculate recorded-work metrics'}).click();
  await expect(page.getByRole('heading',{name:'Pipeline by currency'})).toBeVisible();
  await expect(page.getByText('Currencies are never combined.',{exact:false})).toBeVisible();

  await page.getByRole('button',{name:'Release Radar',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Release Radar',exact:true})).toBeVisible();
  const owner=new TestClient(backend.origin);await owner.login();const repo=await testRepository(backend,owner);
  const customer=(await repo.snapshot()).accounts.find((row)=>row.name==='Synthetic workflow customer');
  if(!customer)throw new Error('Synthetic reporting customer not found.');
  for(const [currency,amount,stage]of[['EUR',24900,'evaluation'],['USD',12000,'won']]as const){
    expect((await owner.request('/api/v1/workspace/mutations','POST',{type:'save-opportunity',accountId:customer.id,name:`Synthetic ${currency} opportunity`,currency,amount,stage,closeDate:'2026-04-15',nextStep:'Review synthetic evaluation evidence.'})).status).toBe(200);
  }
  for(const date of['2026-03-24','2026-04-02']){
    expect((await owner.request('/api/v1/workspace/mutations','POST',{type:'save-engagement',accountId:customer.id,title:'Synthetic technical discovery',kind:'discovery',date,durationMinutes:45,notes:'Synthetic workshop preparation.'})).status).toBe(200);
  }
  const calendarId=randomUUID();
  await repo.saveConfig('connector',{id:calendarId,label:'Synthetic cached calendar',kind:'calendar-google',url:'https://www.googleapis.com',keyMode:'none',authMode:'oauth',allowedTools:[],enabled:true});
  await repo.transaction(async(connection)=>{
    await connection.query("INSERT INTO calendar_connections(workspace_id,user_id,id,provider,label) VALUES($1,$2,$3,'google','Synthetic cached calendar')",[owner.workspaceId,repo.principal.user.id,calendarId]);
    await connection.query("INSERT INTO calendar_actions(workspace_id,user_id,id,connection_id,status,body,expires_at) VALUES($1,$2,$3,$4,'completed',$5,now()+interval '10 minutes')",[owner.workspaceId,repo.principal.user.id,randomUUID(),calendarId,{connectionId:calendarId,title:'Synthetic historical focus block',description:'Synthetic fixture only.',start:'2031-03-24T10:00:00Z',end:'2031-03-24T10:45:00Z',timezone:'Europe/Rome',conflicts:[]}]);
  });
  await page.getByRole('button',{name:'Work Week',exact:true}).click();
  await expect(page.getByText('Your private Google / Outlook work week',{exact:true})).toBeVisible();
  await expect(page.getByText('Synthetic historical focus block',{exact:true})).toBeVisible();
  await page.getByLabel('IANA timezone').fill('Invalid/Timezone');
  await expect(page.getByRole('heading',{name:'Work Week',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Settings',exact:true}).click();
  await page.getByRole('button',{name:'Check server connection'}).click();
  await expect(page.getByText('Server and database are responding.',{exact:true})).toBeVisible();
  await page.reload();
  await page.getByRole('button',{name:'Memory',exact:true}).click();
  await expect(page.getByText('Prefer concise synthetic technical updates.',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Events & analytics',exact:true}).click();
  await page.getByRole('button',{name:'Recorded-work analytics'}).click();
  await page.getByRole('button',{name:'Calculate recorded-work metrics'}).click();
  await expect(page.getByRole('heading',{name:'Pipeline by currency'})).toBeVisible();
  const metrics=page.getByRole('region',{name:'Recorded-work summary'});
  const cards=metrics.locator('.metric');
  await expect(cards).toHaveCount(4);
  const positions=await cards.evaluateAll((elements)=>elements.map((element)=>({top:element.getBoundingClientRect().top,left:element.getBoundingClientRect().left})));
  expect(new Set(positions.map((position)=>Math.round(position.top))).size).toBe(1);
  expect(positions[1]!.left).toBeGreaterThan(positions[0]!.left);
  await expect(page.getByRole('table',{name:'Recorded opportunity amounts, kept in their original currency'}).getByRole('row')).toHaveCount(3);
  await page.screenshot({path:'test-results/workflow-expansion.png',fullPage:true});
  expect(errors).toEqual([]);
});
