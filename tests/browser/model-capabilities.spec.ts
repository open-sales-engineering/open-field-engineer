import {randomUUID} from 'node:crypto';
import {test,expect} from './fixtures';
import {TestClient} from '../support/server';

test('composer discovers live reasoning support only after explicit synthetic consent and preserves saved defaults',async({page,backend,remote})=>{
  const owner=new TestClient(backend.origin);await owner.login();const providerId=randomUUID(),otherProvider=randomUUID();remote.setReasoningBehavior('supported');
  await owner.request(`/api/v1/providers/${providerId}`,'PUT',{config:{id:providerId,label:'Synthetic observed model',kind:'compatible',baseUrl:`${remote.url}/v1`,model:'fixture-model',keyMode:'none',reasoningEffort:'medium',maxOutputTokens:4096}});
  await owner.request(`/api/v1/providers/${otherProvider}`,'PUT',{config:{id:otherProvider,label:'Synthetic other model',kind:'compatible',baseUrl:`${remote.url}/v1`,model:'fixture-model',keyMode:'none'}});
  await page.goto(backend.origin);await page.getByLabel('Email',{exact:true}).fill('owner@example.test');await page.getByLabel('Password',{exact:true}).fill(backend.ownerPassword);await page.getByRole('button',{name:'Sign in',exact:true}).click();await page.getByRole('button',{name:'Chat',exact:true}).click();await page.getByRole('combobox',{name:'Model provider',exact:true}).selectOption(providerId);
  const reasoning=page.getByRole('combobox',{name:'Per-turn reasoning',exact:true});await expect(reasoning).toBeEnabled();await expect(reasoning.locator('option')).toHaveCount(1);expect(remote.modelRequests).toEqual([]);
  await page.getByText('Live model capabilities',{exact:true}).click();await page.getByRole('button',{name:'Refresh native model metadata (no inference)',exact:true}).click();
  await expect(page.getByText(/Unknown is not supported or unsupported/)).toBeVisible();expect(remote.modelRequests).toEqual([]);
  const probe=page.getByRole('button',{name:'Run confirmed synthetic probe',exact:true});await expect(probe).toBeDisabled();await page.getByRole('checkbox',{name:/I approve these two fixed synthetic requests/}).check();await probe.click();
  await expect(reasoning.locator('option')).toHaveCount(2);await reasoning.selectOption('native:low');
  await page.getByRole('textbox',{name:'Assistant request',exact:true}).fill('Summarize synthetic recorded context only.');await page.getByRole('button',{name:'Run assistant',exact:true}).click();await expect(page.getByRole('button',{name:'Copy message 2',exact:true})).toBeVisible();
  expect(remote.modelRequests).toHaveLength(3);const current=(await(await owner.request('/api/v1/state')).json()).value;expect(current.providers.find((provider:{id:string})=>provider.id===providerId).reasoningEffort).toBe('medium');expect(current.jobs.find((job:{request:{modelCapability?:unknown}})=>job.request.modelCapability).request.modelOptions.reasoningEffort).toBe('low');
  await expect(page.getByText('Conversation saved.',{exact:true})).toBeVisible();await page.getByRole('combobox',{name:'Model provider',exact:true}).selectOption(otherProvider);await expect(reasoning).toHaveValue('');await expect(reasoning.locator('option')).toHaveCount(1);expect(remote.modelRequests).toHaveLength(3);
});
