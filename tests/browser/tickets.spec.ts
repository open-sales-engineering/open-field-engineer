import {randomUUID} from 'node:crypto';
import {test,expect} from './fixtures';
import {TestClient} from '../support/server';
import type {TicketSourceProfile} from '@ofe/contracts/domain';

const records=[
  {id:71,organization_id:4242,subject:'Synthetic deployment question',status:'open',priority:'high',assignee_id:9,updated_at:'2026-11-01T10:00:00Z'},
  {id:72,organization_id:4242,subject:'Synthetic quota review',status:'pending',priority:'normal',assignee_id:10,updated_at:'2026-11-02T09:30:00Z'},
  {id:73,organization_id:4242,subject:'Synthetic onboarding resolved',status:'solved',priority:null,assignee_id:null,updated_at:'2026-11-03T08:00:00Z'},
];
async function seed(backend:{origin:string},remote:{url:string;setToolReply(value:string):void}){
  const owner=new TestClient(backend.origin);await owner.login();
  const accountId=randomUUID();const otherAccountId=randomUUID();const connectorId=randomUUID();
  for(const [id,name]of[[accountId,'Synthetic support customer'],[otherAccountId,'Other synthetic customer']])await owner.request('/api/v1/workspace/mutations','POST',{type:'save-account',id,name,industry:'',website:'',notes:''});
  const config={id:connectorId,label:'Synthetic Zendesk MCP',kind:'mcp',authMode:'none',url:`${remote.url}/mcp`,keyMode:'none',enabled:false,allowedTools:[] as string[]};
  await owner.request(`/api/v1/connectors/${connectorId}`,'PUT',{config});
  await owner.request(`/api/v1/connectors/${connectorId}/discoveries`,'POST');
  await owner.request(`/api/v1/connectors/${connectorId}`,'PUT',{config:{...config,enabled:true,allowedTools:['fixture_read','fixture_write']}});
  remote.setToolReply(JSON.stringify({tickets:records}));
  const profile:TicketSourceProfile={
    connectorId,toolName:'fixture_read',organizationId:'4242',organizationName:'Synthetic Support',zendeskUrl:'https://support.example.test',
    lookupParameter:'query',lookupMode:'search',extraArguments:{},
    mapping:{recordsPath:'tickets',idPath:'id',organizationIdPath:'organization_id',subjectPath:'subject',statusPath:'status',priorityPath:'priority',assigneePath:'assignee_id',updatedAtPath:'updated_at'},
  };
  return{owner,accountId,otherAccountId,connectorId,profile};
}

test('configures a discovered Zendesk source, approves the read and preserves searchable tickets across navigation and reload',async({page,backend,remote})=>{
  const {accountId,otherAccountId,connectorId}=await seed(backend,remote);
  const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
  await page.goto(backend.origin);
  await page.getByLabel('Email',{exact:true}).fill('owner@example.test');
  await page.getByLabel('Password',{exact:true}).fill(backend.ownerPassword);
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
  const customerMenu=page.getByRole('list',{name:'Customers',exact:true});
  await customerMenu.getByRole('button',{name:'Tickets',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Choose a customer for support tickets'})).toBeVisible();
  await page.getByRole('combobox',{name:'Working account',exact:true}).selectOption(accountId);
  await page.getByRole('combobox',{name:'Zendesk MCP connection',exact:true}).selectOption(connectorId);
  const tools=page.getByRole('combobox',{name:'Allowed ticket lookup tool',exact:true});
  await tools.selectOption('fixture_read');await expect(tools.getByRole('option',{name:'fixture_write',exact:true})).toHaveCount(0);
  await page.getByLabel('Zendesk site URL',{exact:true}).fill('https://support.example.test');
  await page.getByLabel('Zendesk organization ID',{exact:true}).fill('4242');
  await page.getByLabel('Lookup argument name',{exact:true}).fill('query');
  await page.getByRole('combobox',{name:'Lookup value format',exact:true}).selectOption('search');
  await page.getByLabel('Exact Zendesk organization name').fill('Synthetic Support');
  await page.getByRole('button',{name:'Save Zendesk mapping',exact:true}).click();
  await page.getByRole('button',{name:'Fetch Zendesk tickets',exact:true}).click();
  const approval=page.getByRole('dialog',{name:'Approve this external tool call?'});
  await expect(approval).toContainText('fixture_read');expect(remote.executions).toBe(0);
  expect(JSON.parse(await approval.locator('pre').innerText())).toEqual({query:'type:ticket organization:"Synthetic Support"'});
  await approval.getByRole('button',{name:'Approve this call',exact:true}).click();
  const table=page.getByRole('table');
  await expect(table.getByRole('cell',{name:records[0]!.subject,exact:true})).toBeVisible();
  await expect(table.getByRole('row')).toHaveCount(4);expect(remote.modelRequests).toEqual([]);
  await page.getByRole('combobox',{name:'Ticket status',exact:true}).selectOption('pending');
  await expect(table.getByRole('row')).toHaveCount(2);
  await expect(table).toContainText('Synthetic quota review');
  await page.getByRole('combobox',{name:'Ticket status',exact:true}).selectOption('');
  await page.getByLabel('Search fetched tickets',{exact:true}).fill('onboarding');
  await expect(table.getByRole('row')).toHaveCount(2);await expect(table).toContainText('solved');
  await page.getByLabel('Search fetched tickets',{exact:true}).fill('');
  await page.getByRole('button',{name:'Chat',exact:true}).click();
  await customerMenu.getByRole('button',{name:'Tickets',exact:true}).click();
  await expect(table).toContainText('Synthetic deployment question');
  await page.goto(`${backend.origin}/?view=tickets&account=${accountId}`);
  await expect(table.getByRole('row')).toHaveCount(4);expect(remote.executions).toBe(1);
  for(const section of['product','my-work','events','meta'])await page.locator(`details[data-section="${section}"] summary`).click();
  await page.mouse.move(1100,120);
  await page.screenshot({path:'test-results/zendesk-tickets-light.png',fullPage:true,animations:'disabled'});
  await page.locator('details[data-section="meta"] summary').click();
  await page.getByRole('button',{name:'Settings',exact:true}).click();
  await page.getByRole('switch',{name:'Dark mode',exact:true}).check();
  await customerMenu.getByRole('button',{name:'Tickets',exact:true}).click();
  await expect(table).toContainText('Synthetic deployment question');
  await page.locator('details[data-section="meta"] summary').click();
  await page.mouse.move(1100,120);
  await page.screenshot({path:'test-results/zendesk-tickets-dark.png',fullPage:true,animations:'disabled'});
  await page.setViewportSize({width:390,height:844});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.getByRole('combobox',{name:'Working account',exact:true}).selectOption(otherAccountId);
  await expect(page.getByText('Synthetic deployment question',{exact:true})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Fetch Zendesk tickets',exact:true})).toBeDisabled();
  expect(errors).toEqual([]);
});

test('denial and wrong-organization evidence never replace the last good customer snapshot',async({page,backend,remote})=>{
  const {owner,accountId,profile}=await seed(backend,remote);
  await owner.request(`/api/v1/accounts/${accountId}/ticket-source`,'PUT',{expectedVersion:0,profile});
  await page.goto(`${backend.origin}/?view=tickets&account=${accountId}`);
  await page.getByLabel('Email',{exact:true}).fill('owner@example.test');
  await page.getByLabel('Password',{exact:true}).fill(backend.ownerPassword);
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
  const fetch=page.getByRole('button',{name:'Fetch Zendesk tickets',exact:true});
  const approval=page.getByRole('dialog',{name:'Approve this external tool call?'});
  await fetch.click();await approval.getByRole('button',{name:'Deny and stop',exact:true}).click();
  await expect(fetch).toBeEnabled();expect(remote.executions).toBe(0);
  await expect(page.getByRole('table')).toHaveCount(0);
  await fetch.click();await approval.getByRole('button',{name:'Approve this call',exact:true}).click();
  await expect(page.getByRole('table')).toContainText('Synthetic deployment question');
  await expect(fetch).toBeEnabled();
  remote.setToolReply(JSON.stringify({tickets:[{...records[0],organization_id:9999,subject:'Unrelated organization marker'}]}));
  await fetch.click();await approval.getByRole('button',{name:'Approve this call',exact:true}).click();
  await expect(page.getByRole('alert')).toContainText('without the selected Zendesk organization ID');
  await expect(page.getByRole('table')).toContainText('Synthetic deployment question');
  await expect(page.getByText('Unrelated organization marker',{exact:true})).toHaveCount(0);
});
