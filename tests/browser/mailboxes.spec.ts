import {test,expect} from './fixtures';
import {testServer,TestClient} from '../support/server';
import {mailboxFixture,seedMailbox} from '../support/mailbox';

test('native inbox review and exact unsent-draft confirmation work in the real client',async({page})=>{
  const backend=await testServer({OFE_MICROSOFT_CLIENT_ID:'synthetic-mail-browser-client',OFE_MICROSOFT_CLIENT_SECRET:'synthetic-mail-browser-secret'}),fixture=mailboxFixture('outlook');
  try{
    const owner=new TestClient(backend.origin);await owner.login();const ids=await seedMailbox(backend,owner,'outlook');
    fixture.setMessages([fixture.message('synthetic-browser-message','Please share the synthetic evaluation plan and confirm its checklist.')]);
    await page.goto(backend.origin);await page.getByLabel('Email',{exact:true}).fill('owner@example.test');await page.getByLabel('Password',{exact:true}).fill(backend.ownerPassword);await page.getByRole('button',{name:'Sign in',exact:true}).click();
    await page.getByRole('button',{name:'Source discovery',exact:true}).click();await page.getByRole('button',{name:'Scan native inbox',exact:true}).click();
    await expect(page.getByRole('heading',{name:'Synthetic original customer request',exact:true})).toBeVisible();
    await page.getByRole('button',{name:'Review into a customer follow-up',exact:true}).click();await page.getByRole('button',{name:'Follow-ups',exact:true}).click();
    await page.getByRole('button',{name:'Review / update',exact:true}).click();const review=page.getByRole('dialog',{name:'Review transcript follow-up',exact:true});
    await review.getByLabel('Reviewed draft').fill('Here is the explicitly reviewed synthetic evaluation plan.');await review.getByRole('button',{name:'Save reviewed follow-up',exact:true}).click();await expect(review).not.toBeVisible();
    await page.getByText('Reviewed native mailbox drafts / never send mail',{exact:true}).click();
    const followup=(await(await owner.request('/api/v1/follow-ups')).json()).value[0];
    await page.getByRole('combobox',{name:'Reviewed email follow-up',exact:true}).selectOption(followup.id);await page.getByRole('combobox',{name:'Own writable native mailbox',exact:true}).selectOption(ids.connectionId);
    await page.getByLabel('Explicit customer To recipients (comma separated)').fill('requester@customer.example.test');
    await page.getByRole('button',{name:'Preview exact native mailbox draft',exact:true}).click();expect(fixture.drafts.size).toBe(0);
    await page.getByRole('button',{name:'Review exact mailbox draft confirmation',exact:true}).click();const confirmation=page.getByRole('dialog',{name:'Create this mailbox draft without sending?',exact:true});
    await expect(confirmation).toContainText('requester@customer.example.test');await expect(confirmation).toContainText('Here is the explicitly reviewed synthetic evaluation plan.');
    await confirmation.getByRole('button',{name:'Create only this reviewed mailbox draft',exact:true}).click();await expect(confirmation).not.toBeVisible();await expect(page.getByText(/Verified native draft ID:/)).toBeVisible();
    expect(fixture.drafts.size).toBe(1);expect((await(await owner.request('/api/v1/follow-ups')).json()).value[0].status).toBe('pending');
  }finally{await backend.close();fixture.close();}
});
