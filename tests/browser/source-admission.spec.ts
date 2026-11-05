import {test,expect} from './fixtures';
import {TestClient} from '../support/server';
import {slackChatFixture,seedSlackSource} from '../support/chat';

test('multi-source admission shows durable per-source outcomes and explicit review refresh',async({page,backend})=>{
  const native=await slackChatFixture();
  try{
    const owner=new TestClient(backend.origin);await owner.login();await seedSlackSource(owner,native);
    await page.goto(backend.origin);await page.getByLabel('Email',{exact:true}).fill('owner@example.test');await page.getByLabel('Password',{exact:true}).fill(backend.ownerPassword);await page.getByRole('button',{name:'Sign in',exact:true}).click();
    await page.getByRole('button',{name:'Source discovery',exact:true}).click();await page.getByText('Multi-source reminder admission and diagnostics',{exact:true}).click();
    await page.getByRole('checkbox',{name:/chat \/ Synthetic native Slack requests \/ version 1/}).check();await page.getByRole('button',{name:'Collect selected reminder review sources',exact:true}).click();
    await expect(page.getByText(/^Source batch .*completed/)).toBeVisible();await page.getByText(/^Source batch .*completed/).click();await expect(page.getByText('chat / completed',{exact:true})).toBeVisible();
    expect((await(await owner.request('/api/v1/reminders?closed=true')).json()).value).toEqual([]);
    await page.getByRole('button',{name:'Reload collected review suggestions',exact:true}).click();await expect(page.getByRole('button',{name:'Review native request into customer follow-up',exact:true})).toBeVisible();
  }finally{await page.goto('about:blank');await native.close();}
});
