import {test,expect} from './fixtures';
import {TestClient,testServer} from '../support/server';
import {slackChatFixture,seedSlackSource,teamsChatFixture,seedTeamsSource} from '../support/chat';

test('native Slack request review and private-source sharing require distinct real controls',async({page,backend})=>{
  const native=await slackChatFixture();
  try{
    const owner=new TestClient(backend.origin);await owner.login();await seedSlackSource(owner,native);
    await page.goto(backend.origin);await page.getByLabel('Email',{exact:true}).fill('owner@example.test');await page.getByLabel('Password',{exact:true}).fill(backend.ownerPassword);await page.getByRole('button',{name:'Sign in',exact:true}).click();
    await page.getByRole('button',{name:'Source discovery',exact:true}).click();await page.getByRole('button',{name:'Scan native chat requests',exact:true}).click();
    await expect(page.getByRole('button',{name:'Review native request into customer follow-up',exact:true})).toBeVisible();await page.getByRole('button',{name:'Review native request into customer follow-up',exact:true}).click();await expect(page.getByRole('button',{name:'Review native request into customer follow-up',exact:true})).toHaveCount(0);
    expect((await(await owner.request('/api/v1/follow-ups')).json()).value[0]).toMatchObject({channel:'slack',status:'pending'});
    await page.getByRole('button',{name:'Edit native chat policy',exact:true}).click();let dialog=page.getByRole('dialog',{name:'Native chat read policy',exact:true});
    await dialog.getByRole('textbox',{name:'Explicit native conversation IDs, one per line',exact:true}).fill(native.privateId);
    await dialog.getByRole('checkbox',{name:'Allow private/direct source discovery (Teams chats always require this)',exact:true}).check();
    await dialog.getByRole('checkbox',{name:'I separately authorize reading my own native private/direct conversations into the owner-private source cache',exact:true}).check();
    await dialog.getByRole('checkbox',{name:/I authorize this fixed bounded native identity/}).check();await dialog.getByRole('button',{name:'Save explicit native chat policy',exact:true}).click();await expect(dialog).not.toBeVisible();
    await page.getByRole('button',{name:'Scan native chat requests',exact:true}).click();const share=page.getByRole('button',{name:'Review native request into customer follow-up',exact:true});await expect(share).toBeDisabled();
    await page.getByRole('checkbox',{name:"I explicitly approve using this selected private/direct source in this customer's shared follow-up",exact:true}).check();await share.click();await expect(share).toHaveCount(0);
    expect((await(await owner.request('/api/v1/follow-ups')).json()).value).toHaveLength(2);expect((await(await owner.request('/api/v1/state')).json()).value.workspace.engagements).toEqual([]);
    await page.getByRole('button',{name:'Remove private chat cache/source',exact:true}).click();dialog=page.getByRole('dialog',{name:'Remove native chat source and private cache?',exact:true});await dialog.getByRole('button',{name:'Remove native chat source and raw cache',exact:true}).click();await expect(dialog).not.toBeVisible();
    expect((await(await owner.request('/api/v1/chat-sources')).json()).value.connections).toEqual([]);expect((await(await owner.request('/api/v1/follow-ups')).json()).value).toHaveLength(2);
  }finally{await page.goto('about:blank');await native.close();}
});

test('native Teams source shows real owner/member-derived private reminder review',async({page})=>{
  const backend=await testServer({OFE_MICROSOFT_CLIENT_ID:'synthetic-browser-chat-client',OFE_MICROSOFT_CLIENT_SECRET:'synthetic-browser-chat-secret'}),native=teamsChatFixture();
  try{
    const owner=new TestClient(backend.origin);await owner.login();await seedTeamsSource(backend,owner,native);native.setGroup(true);native.setMessages([native.message('synthetic-browser-internal','<p><at id="0">Self</at> Please review the synthetic internal design checklist.</p>',native.peer)]);
    await page.goto(backend.origin);await page.getByLabel('Email',{exact:true}).fill('owner@example.test');await page.getByLabel('Password',{exact:true}).fill(backend.ownerPassword);await page.getByRole('button',{name:'Sign in',exact:true}).click();await page.getByRole('button',{name:'Source discovery',exact:true}).click();
    await page.getByRole('button',{name:'Scan native chat requests',exact:true}).click();await expect(page.getByText('teams / private / internal-request / pending',{exact:true})).toBeVisible();await expect(page.getByRole('button',{name:'Review native request into customer follow-up',exact:true})).toHaveCount(0);
    await page.getByRole('button',{name:'Review native request into private reminder',exact:true}).click();await expect(page.getByRole('button',{name:'Review native request into private reminder',exact:true})).toHaveCount(0);expect((await(await owner.request('/api/v1/reminders?closed=true')).json()).value[0].description).toContain('peer@business.example.test');
  }finally{await page.goto('about:blank');await backend.close();native.close();}
});
