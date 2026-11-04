import {randomUUID} from 'node:crypto';
import {test,expect} from './fixtures';
import {TestClient} from '../support/server';
import {slackChatFixture,seedSlackSource} from '../support/chat';

test('a confirmed private return plan actually scans native work and refreshes the selected public release feed',async({page,backend,api})=>{
  const native=await slackChatFixture();
  try{
    const owner=new TestClient(backend.origin);await owner.login();await seedSlackSource(owner,native,{privateTriage:true});const today=new Date().toISOString().slice(0,10),releaseId=randomUUID();
    api.setReply({version:'https://jsonfeed.org/version/1.1',items:[{id:'synthetic-browser-live-release',title:'Synthetic browser live release',url:'https://releases.example.test/browser-live',content_text:'Observed synthetic public announcement.',date_published:`${today}T08:00:00Z`}]});
    expect((await owner.request('/api/v1/releases/sources','POST',{id:releaseId,name:'Synthetic browser live feed',url:api.url,format:'json-feed',enabled:true})).status).toBe(201);
    await page.goto(backend.origin);await page.getByLabel('Email',{exact:true}).fill('owner@example.test');await page.getByLabel('Password',{exact:true}).fill(backend.ownerPassword);await page.getByRole('button',{name:'Sign in',exact:true}).click();
    await page.getByRole('button',{name:'Daily briefs',exact:true}).click();await page.getByRole('combobox',{name:'Brief kind',exact:true}).selectOption('return');
    await page.getByLabel('Window from',{exact:true}).fill(today);await page.getByLabel('Window through',{exact:true}).fill(today);await page.getByLabel('Review timezone',{exact:true}).fill('UTC');
    await page.getByText('Acquire live sources for this private return review',{exact:true}).click();
    await page.getByRole('checkbox',{name:/Synthetic native Slack requests \/ native chat/}).check();await page.getByRole('checkbox',{name:/Synthetic browser live feed \/ policy 1/}).check();
    await page.getByRole('button',{name:'Save recorded daily review',exact:true}).click();await expect(page.getByRole('alert')).toContainText('Confirm the exact selected live sources');expect(native.api.requests).toEqual([]);expect(api.requests).toEqual([]);
    await page.getByRole('checkbox',{name:/I confirm these exact 2 source selections/}).check();await page.getByRole('button',{name:'Save recorded daily review',exact:true}).click();
    await expect(page.getByRole('heading',{name:'Live native return-source acquisition',exact:true})).toBeVisible();await expect(page.getByText('Synthetic browser live release / ga',{exact:true})).toBeVisible();
    const daily=(await(await owner.request('/api/v1/daily-runs')).json()).value[0];expect(daily.sourceBatchId).toBeTruthy();expect(daily.sections.find((section:{title:string})=>section.title==='Private native message triage').items.length).toBeGreaterThan(0);
    expect(native.api.requests.length).toBeGreaterThan(0);expect(api.requests).toHaveLength(1);
  }finally{await page.goto('about:blank');await native.close();}
});
