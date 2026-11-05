import {test,expect} from './fixtures';
import {TestClient} from '../support/server';
import {gongFixture,seedGong} from '../support/gong';

test('daily wrap-up distinguishes actual native attendance and saves human-reviewed original notes',async({page,backend})=>{
  const native=await gongFixture();
  try{
    const owner=new TestClient(backend.origin);await owner.login();const seed=await seedGong(backend,owner,native);
    await page.goto(backend.origin);await page.getByLabel('Email',{exact:true}).fill('owner@example.test');await page.getByLabel('Password',{exact:true}).fill(backend.ownerPassword);await page.getByRole('button',{name:'Sign in',exact:true}).click();
    await page.getByRole('button',{name:'Daily briefs',exact:true}).click();await page.getByRole('combobox',{name:'Brief kind',exact:true}).selectOption('wrap-up');
    await page.getByLabel('Review date',{exact:true}).fill(native.date);await page.getByLabel('Review timezone',{exact:true}).fill('UTC');await page.getByRole('combobox',{name:'Native attended-meeting source',exact:true}).selectOption(seed.source.id);
    await page.getByRole('button',{name:'Save recorded daily review',exact:true}).click();await expect(page.getByText('Actual self/customer attendance proved by the native recording.',{exact:true})).toBeVisible();
    await page.getByRole('button',{name:'Backfill explicitly reviewed notes',exact:true}).click();const dialog=page.getByRole('dialog',{name:'Backfill recorded call notes',exact:true});
    await dialog.getByRole('textbox',{name:'Human-reviewed call note content',exact:true}).fill('# Human-reviewed synthetic notes\n\nThe customer reviewed actual technical goals and open questions.');
    await dialog.getByRole('button',{name:'Save and link reviewed call notes',exact:true}).click();await expect(dialog).not.toBeVisible();
    const docs=(await(await owner.request('/api/v1/documents')).json()).value;expect(docs).toHaveLength(1);expect(docs[0].content).toContain('Human-reviewed synthetic notes');expect(docs[0].projection).toBe('ready');expect(native.api.requests.filter(request=>request.path==='/v2/calls/transcript')).toEqual([]);
  }finally{await page.goto('about:blank');await native.close();}
});
