import {test,expect} from './fixtures';
import {TestClient} from '../support/server';
import {randomUUID} from 'node:crypto';

test('Work Week reads an explicitly selected alternate source with the real exact approval',async({page,backend,remote})=>{
  const owner=new TestClient(backend.origin);await owner.login();const connectorId=randomUUID(),profileId=randomUUID(),config={id:connectorId,label:'Synthetic browser alternate calendar',kind:'mcp',authMode:'none',keyMode:'none',url:`${remote.url}/mcp`,enabled:false,allowedTools:[] as string[]};
  await owner.request(`/api/v1/connectors/${connectorId}`,'PUT',{config});await owner.request(`/api/v1/connectors/${connectorId}/discoveries`,'POST');await owner.request(`/api/v1/connectors/${connectorId}`,'PUT',{config:{...config,enabled:true,allowedTools:['fixture_read']}});
  await owner.request('/api/v1/discovery/profiles','POST',{id:profileId,expectedVersion:0,name:'Synthetic browser self-participant week',purpose:'meeting',connectorId,toolName:'fixture_read',mapping:{records:'records',id:'id',title:'title',occurredAt:'start',end:'end',participants:'participants'},bindings:{query:'start',end:'end'},extraArguments:{}});
  remote.setToolReply(JSON.stringify({records:[{id:'synthetic-browser-alternate-event',title:'Synthetic alternate API/MCP meeting',start:'2031-03-24T10:00:00Z',end:'2031-03-24T10:45:00Z',participants:['owner@example.test','requester@customer.example.test']}]}));
  await page.goto(backend.origin);await page.getByLabel('Email',{exact:true}).fill('owner@example.test');await page.getByLabel('Password',{exact:true}).fill(backend.ownerPassword);await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await page.getByRole('button',{name:'Work Week',exact:true}).click();await page.getByLabel('Week starts',{exact:true}).fill('2031-03-24');await page.getByLabel('IANA timezone',{exact:true}).fill('UTC');
  await page.getByRole('combobox',{name:'Reviewed alternate calendar profile',exact:true}).selectOption(profileId);await page.getByRole('button',{name:'Read this alternate week with exact approval',exact:true}).click();
  const approval=page.getByRole('dialog',{name:'Approve this external tool call?',exact:true});await expect(approval).toContainText('2031-03-24');expect(remote.executions).toBe(0);
  await approval.getByRole('button',{name:'Approve this call',exact:true}).click();await expect(page.getByText('Synthetic alternate API/MCP meeting',{exact:true})).toBeVisible();expect(remote.executions).toBe(1);
  await page.getByLabel('Week starts',{exact:true}).fill('2031-03-31');await expect(page.getByText('Synthetic alternate API/MCP meeting',{exact:true})).toHaveCount(0);
});
