import {test,expect} from './fixtures';
import {TestClient} from '../support/server';
import {commercialFixture,seedCommercialHistory} from '../support/commercial-history';

test('a live native baseline and later return comparison retain actual times and source currencies',async({page,backend})=>{
  const native=await commercialFixture();
  try{
    const owner=new TestClient(backend.origin);await owner.login();const seed=await seedCommercialHistory(backend,owner,native),today=new Date().toISOString().slice(0,10);
    await page.goto(backend.origin);await page.getByLabel('Email',{exact:true}).fill('owner@example.test');await page.getByLabel('Password',{exact:true}).fill(backend.ownerPassword);await page.getByRole('button',{name:'Sign in',exact:true}).click();
    await page.getByRole('button',{name:'Daily briefs',exact:true}).click();
    await page.getByRole('button',{name:'Capture actual live native baseline',exact:true}).click();
    await expect.poll(async()=>(await(await owner.request('/api/v1/commercial-history')).json()).value.observations.length,{timeout:10_000}).toBe(1);
    const baseline=(await(await owner.request('/api/v1/commercial-history')).json()).value.observations[0];
    await expect(page.getByText('Live native baseline captured at its actual observation time. No historic date or missing currency was fabricated.',{exact:true})).toBeVisible();
    native.setAmount(2100);await page.getByRole('combobox',{name:'Brief kind',exact:true}).selectOption('return');
    await page.getByLabel('Window from',{exact:true}).fill(today);await page.getByLabel('Window through',{exact:true}).fill(today);
    await page.getByRole('checkbox',{name:/Acquire current native values from Synthetic observed native opportunity portfolio/}).check();
    await page.getByRole('combobox',{name:/^Earlier observed baseline for Synthetic observed native opportunity portfolio/}).selectOption(baseline.id);
    await page.getByRole('button',{name:'Save recorded daily review',exact:true}).click();
    await expect(page.getByRole('heading',{name:'Ranked live native account changes',exact:true})).toBeVisible();
    await expect(page.getByText('1. Synthetic observed commercial customer: 600 EUR observed linked opportunity value (1500 to 2100)',{exact:true})).toBeVisible();
    const run=(await(await owner.request('/api/v1/daily-runs')).json()).value[0];expect(run.changes[0].currency).toBe('EUR');expect(run.commercialObservationIds).toHaveLength(1);
    expect((await(await owner.request('/api/v1/state')).json()).value.workspace.accounts.find((account:{id:string})=>account.id===seed.accountId).commercial).toBeUndefined();
  }finally{await page.goto('about:blank');await native.close();}
});
