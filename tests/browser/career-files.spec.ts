import {test,expect} from './fixtures';
import {TestClient} from '../support/server';
import {randomUUID} from 'node:crypto';

test('private Career ledger/history controls expose committed records without shared Vault data',async({page,backend})=>{
  const owner=new TestClient(backend.origin);await owner.login();await owner.request('/api/v1/career/records','POST',{kind:'brag',data:{title:'Synthetic private ledger entry',description:'Committed synthetic evidence.',date:'2026-03-16',sourceType:'manual',sourceId:randomUUID(),evidenceUrl:'',evidenceLabel:'Synthetic source'}});
  await page.goto(backend.origin);await page.getByLabel('Email',{exact:true}).fill('owner@example.test');await page.getByLabel('Password',{exact:true}).fill(backend.ownerPassword);await page.getByRole('button',{name:'Sign in',exact:true}).click();await page.getByRole('button',{name:'Career',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Private Markdown ledger and weekly artifacts'})).toBeVisible();await expect(page.getByText('impact-ledger.md',{exact:true})).toBeVisible();await page.getByRole('button',{name:'Load private file history'}).click();const history=page.locator('details').filter({has:page.getByText(/^impact-ledger.md \/ records \//)});await history.locator('summary').click();await expect(history.getByText(/Full-version hash:/)).toBeVisible();
});
