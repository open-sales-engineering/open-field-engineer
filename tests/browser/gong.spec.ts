import {test,expect} from './fixtures';
import {TestClient} from '../support/server';
import {gongFixture,seedGong} from '../support/gong';

test('native exact-call recovery keeps pending source review separate from shared transcript import',async({page,backend})=>{
  const native=await gongFixture();
  try{
    const owner=new TestClient(backend.origin);await owner.login();const seed=await seedGong(backend,owner,native);
    await page.goto(backend.origin);await page.getByLabel('Email',{exact:true}).fill('owner@example.test');await page.getByLabel('Password',{exact:true}).fill(backend.ownerPassword);await page.getByRole('button',{name:'Sign in',exact:true}).click();
    await page.getByRole('button',{name:'Engagements',exact:true}).click();await page.getByRole('button',{name:'Transcripts, prep and extraction',exact:true}).click();const call=page.getByRole('dialog',{name:'Call workspace: Synthetic saved recorded call',exact:true});
    await call.getByText('Native commercial/participant-qualified transcript recovery',{exact:true}).click();await call.getByRole('combobox',{name:'Native recorded-call source',exact:true}).selectOption(seed.source.id);await call.getByRole('button',{name:'Recover this exact native meeting transcript',exact:true}).click();
    await expect(call.getByRole('button',{name:'Review shared native transcript import',exact:true})).toBeVisible();expect((await(await owner.request(`/api/v1/calls/${seed.callId}/transcripts`)).json()).value).toEqual([]);
    await call.getByRole('button',{name:'Review shared native transcript import',exact:true}).click();const confirm=page.getByRole('dialog',{name:'Confirm this shared native transcript import',exact:true});await confirm.getByRole('button',{name:'Import only this proved native transcript',exact:true}).click();await expect(confirm).not.toBeVisible();
    await expect(call.getByRole('combobox',{name:'Saved transcript',exact:true})).toContainText('gong');expect((await(await owner.request(`/api/v1/calls/${seed.callId}/transcripts`)).json()).value).toHaveLength(1);
    expect(native.api.requests.filter(request=>request.path==='/v2/calls/transcript')).toHaveLength(1);
  }finally{await page.goto('about:blank');await native.close();}
});
