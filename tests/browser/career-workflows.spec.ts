import {test,expect} from './fixtures';
import {TestClient} from '../support/server';
import {randomUUID} from 'node:crypto';

test('reflection autosave preserves the original binding while moving between questions',async({page,backend})=>{
  const owner=new TestClient(backend.origin);await owner.login();
  const periodId=randomUUID(),firstId=randomUUID(),secondId=randomUUID();
  for(const input of[
    {id:periodId,kind:'period',data:{label:'Synthetic autosave period',start:'2026-01-01',end:'2026-12-31'}},
    {id:firstId,kind:'question',data:{prompt:'First synthetic reflection?',order:0}},
    {id:secondId,kind:'question',data:{prompt:'Second synthetic reflection?',order:1}},
  ])expect((await owner.request('/api/v1/career/records','POST',input)).status).toBe(201);
  await page.goto(backend.origin);await page.getByLabel('Email',{exact:true}).fill('owner@example.test');await page.getByLabel('Password',{exact:true}).fill(backend.ownerPassword);await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await page.getByRole('button',{name:'Career',exact:true}).click();
  await expect(page.getByRole('heading',{name:'First synthetic reflection?'})).toBeVisible();
  await page.getByLabel('Your saved answer').fill('First synthetic answer, saved off screen.');
  await page.getByRole('button',{name:'Next question',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Second synthetic reflection?'})).toBeVisible();
  await expect(page.getByLabel('Your saved answer')).toHaveValue('');
  const answers=async()=>(await(await owner.request('/api/v1/career')).json()).value.records.filter((row:{kind:string})=>row.kind==='answer');
  await expect.poll(async()=>(await answers()).find((row:{data:{questionId:string}})=>row.data.questionId===firstId)?.data.content).toBe('First synthetic answer, saved off screen.');
  await page.getByLabel('Your saved answer').fill('Second synthetic answer, no manual save.');
  await expect(page.getByText('Answer saved.',{exact:true})).toBeVisible();
  expect((await answers()).find((row:{data:{questionId:string}})=>row.data.questionId===firstId).data.content).toBe('First synthetic answer, saved off screen.');
  await page.getByRole('button',{name:'Previous question',exact:true}).click();
  await expect(page.getByLabel('Your saved answer')).toHaveValue('First synthetic answer, saved off screen.');
  const download=page.waitForEvent('download');await page.getByRole('button',{name:'Export saved reflection answers'}).click();
  expect((await download).suggestedFilename()).toBe('saved-reflections.md');
});
