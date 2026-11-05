import {randomUUID} from 'node:crypto';
import {test,expect} from './fixtures';
import {TestClient} from '../support/server';

test('Chat defaults to semantic capability planning and retains an inspectable private routing plan',async({page,backend,remote})=>{
  const owner=new TestClient(backend.origin);await owner.login();const providerId=randomUUID(),connectorId=randomUUID();
  remote.setReadDescription('Retrieve observed contractual renewal dates and signed commercial agreement terms.');
  await owner.request(`/api/v1/providers/${providerId}`,'PUT',{config:{id:providerId,label:'Synthetic semantic model',kind:'compatible',baseUrl:`${remote.url}/v1`,model:'fixture-model',keyMode:'none',toolsEnabled:true}});
  const config={id:connectorId,label:'Synthetic Orion',kind:'mcp',authMode:'none',keyMode:'none',url:`${remote.url}/mcp`,enabled:false,allowedTools:[] as string[]};
  await owner.request(`/api/v1/connectors/${connectorId}`,'PUT',{config});await owner.request(`/api/v1/connectors/${connectorId}/discoveries`,'POST');await owner.request(`/api/v1/connectors/${connectorId}`,'PUT',{config:{...config,enabled:true,allowedTools:['fixture_read']}});
  remote.setSourcePlanReply(JSON.stringify({selected:[{id:connectorId,reason:'Observed agreement/renewal capability is relevant despite the unrelated integration label.'}],coverage:'Only this necessary reviewed source was selected; routing is not completed source acquisition.'}));remote.setModelReply('Synthetic routing plan reviewed. External facts still require actual approved reads.');
  await page.goto(backend.origin);await page.getByLabel('Email',{exact:true}).fill('owner@example.test');await page.getByLabel('Password',{exact:true}).fill(backend.ownerPassword);await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await page.getByRole('button',{name:'Chat',exact:true}).click();await page.getByRole('combobox',{name:'Model provider',exact:true}).selectOption(providerId);
  await expect(page.getByRole('checkbox',{name:'Plan relevant sources semantically before connecting (default)',exact:true})).toBeChecked();
  await expect(page.getByRole('checkbox',{name:'Use all enabled integrations',exact:true})).not.toBeChecked();
  await page.getByRole('textbox',{name:'Assistant request',exact:true}).fill('Which pending customer agreements renew next quarter?');await page.getByRole('button',{name:'Run assistant',exact:true}).click();
  await expect(page.getByRole('button',{name:'Copy message 2',exact:true})).toBeVisible();await page.getByText('Reviewed source plan / planned',{exact:true}).click();
  await expect(page.getByText('Observed agreement/renewal capability is relevant despite the unrelated integration label.',{exact:false})).toBeVisible();expect(remote.modelRequests).toHaveLength(2);
  const jobs=(await(await owner.request('/api/v1/jobs')).json()).value,plan=jobs.find((job:{request:{sourceSelection?:string}})=>job.request.sourceSelection==='semantic').result.sourcePlan;
  expect(plan.selected[0].id).toBe(connectorId);expect(plan.modelSteps).toBe(1);
});
