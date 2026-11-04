import {test,expect} from './fixtures';
import {TestClient} from '../support/server';
import {randomUUID} from 'node:crypto';

test('linked chart filtering changes the same recorded reporting scope',async({page,backend})=>{
  const owner=new TestClient(backend.origin);await owner.login();
  for(const topic of['Synthetic Alpha','Synthetic Beta']){
    const accountId=randomUUID();await owner.request('/api/v1/workspace/mutations','POST',{type:'save-account',id:accountId,name:`${topic} customer`,industry:'',website:'',notes:''});
    await owner.request('/api/v1/workspace/mutations','POST',{type:'save-engagement',accountId,title:`${topic} call`,kind:'demo',topic,date:'2026-03-25',notes:''});
  }
  await page.goto(backend.origin);await page.getByLabel('Email',{exact:true}).fill('owner@example.test');await page.getByLabel('Password',{exact:true}).fill(backend.ownerPassword);await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await page.getByRole('button',{name:'Events & analytics',exact:true}).click();await page.getByRole('button',{name:'Recorded-work analytics'}).click();await page.getByRole('button',{name:'Calculate recorded-work metrics'}).click();
  const metrics=page.getByRole('region',{name:'Recorded-work summary'});
  await expect(metrics.locator('.metric').filter({hasText:'Recorded calls'}).locator('strong')).toHaveText('2');
  await page.getByRole('button',{name:'Filter topics: Synthetic Alpha'}).click();
  await expect(metrics.locator('.metric').filter({hasText:'Recorded calls'}).locator('strong')).toHaveText('1');
  await expect(page.getByText(/Active chart filters:/)).toBeVisible();await page.getByRole('button',{name:'Clear linked chart filters'}).click();
  await expect(metrics.locator('.metric').filter({hasText:'Recorded calls'}).locator('strong')).toHaveText('2');
});
