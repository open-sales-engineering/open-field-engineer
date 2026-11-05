import {test as base,expect} from './fixtures';
import {testServer,TestClient} from '../support/server';
import {preparationFixture,seedPreparation} from '../support/preparation';

const test=base.extend({
  backend:async({browserName},use)=>{
    if(browserName!=='chromium')throw new Error('Synthetic native preparation uses the isolated Chromium fixture.');
    const backend=await testServer({OFE_GOOGLE_CLIENT_ID:'synthetic-browser-preparation-client',OFE_GOOGLE_CLIENT_SECRET:'synthetic-browser-preparation-secret'});
    try{await use(backend);}finally{await backend.close();}
  },
});
test('an explicit native preparation policy creates a real upcoming call briefing without a duplicate call',async({page,backend,remote})=>{
  const native=preparationFixture();
  try{
    const owner=new TestClient(backend.origin);await owner.login();const seed=await seedPreparation(backend,owner,native,remote.url);
    remote.setModelReply('# Synthetic proactive browser briefing\n\nReview saved goals and technical questions. No invented request or commitment.');
    await page.goto(backend.origin);await page.getByLabel('Email',{exact:true}).fill('owner@example.test');await page.getByLabel('Password',{exact:true}).fill(backend.ownerPassword);await page.getByRole('button',{name:'Sign in',exact:true}).click();
    await page.getByRole('button',{name:'Engagements',exact:true}).click();await page.getByRole('button',{name:'Configure automatic meeting preparation',exact:true}).click();
    const editor=page.getByRole('dialog',{name:'Automatic native meeting preparation policy',exact:true});
    await editor.getByRole('textbox',{name:'Preparation policy label',exact:true}).fill('Synthetic browser lead-window policy');
    await editor.getByRole('combobox',{name:'Preparation customer',exact:true}).selectOption(seed.accountId);
    await editor.getByRole('combobox',{name:'Automatic preparation model',exact:true}).selectOption(seed.providerId);
    await editor.getByRole('checkbox',{name:'Synthetic proactive calendar',exact:true}).check();
    await editor.getByRole('spinbutton',{name:'Lead window hours',exact:true}).fill('4');
    await editor.getByRole('checkbox',{name:'Enable durable automatic native calendar checks and customer briefing admissions',exact:true}).check();
    await editor.getByRole('checkbox',{name:/I authorize bounded native reads and automatic model-generated customer-shared briefings/}).check();
    await editor.getByRole('button',{name:'Save automatic preparation policy',exact:true}).click();await expect(editor).not.toBeVisible();
    await page.getByRole('button',{name:'Check upcoming reviewed meetings',exact:true}).click();
    await expect.poll(async()=>(await(await owner.request('/api/v1/preparation-policies')).json()).value.admissions[0]?.status,{timeout:15_000}).toBe('completed');
    await page.getByRole('button',{name:'Reload preparation admissions',exact:true}).click();await expect(page.getByText(/Preparation task: completed/)).toBeVisible();
    const state=(await(await owner.request('/api/v1/state')).json()).value;expect(state.workspace.engagements).toHaveLength(1);expect(state.workspace.engagements[0].prepDocumentId).toBeTruthy();
    const docs=(await(await owner.request('/api/v1/documents')).json()).value;expect(docs[0].content).toContain('Synthetic proactive browser briefing');expect(docs[0].projection).toBe('ready');expect(native.requests.every(request=>request.method==='GET')).toBe(true);
  }finally{await page.goto('about:blank');native.close();}
});
