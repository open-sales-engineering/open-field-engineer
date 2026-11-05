import {test,expect} from './fixtures';
import {TestClient} from '../support/server';
import {randomUUID} from 'node:crypto';

test('daily priority explanations and saved history are real recorded workflows',async({page,backend})=>{
  const owner=new TestClient(backend.origin);await owner.login();const accountId=randomUUID();
  await owner.request('/api/v1/workspace/mutations','POST',{type:'save-account',id:accountId,name:'Synthetic daily account',industry:'',website:'',notes:''});
  await owner.request('/api/v1/workspace/mutations','POST',{type:'save-engagement',accountId,title:'Synthetic due preparation',kind:'demo',status:'scheduled',date:'2026-11-03',notes:''});
  await page.goto(backend.origin);await page.getByLabel('Email',{exact:true}).fill('owner@example.test');await page.getByLabel('Password',{exact:true}).fill(backend.ownerPassword);await page.getByRole('button',{name:'Sign in',exact:true}).click();await page.getByRole('button',{name:'Daily briefs',exact:true}).click();await page.getByLabel('Review date').fill('2026-11-03');await page.getByLabel('Review timezone').fill('UTC');await page.getByRole('button',{name:'Save recorded daily review'}).click();
  await expect(page.getByRole('heading',{name:'Synthetic due preparation'})).toBeVisible();await expect(page.getByText(/Recorded scheduled call on 2026-11-03 has no linked preparation document/)).toBeVisible();
  await page.getByLabel('Override score for Synthetic due preparation').fill('25');await page.getByLabel('Saved daily history').focus();await page.getByRole('button',{name:'Save recorded daily review'}).click();await expect(page.getByText('prep / Score 25',{exact:true})).toBeVisible();
});
