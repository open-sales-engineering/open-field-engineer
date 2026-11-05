import {test,expect} from './fixtures';
import {testServer,TestClient} from '../support/server';
import {invitationFixture,seedInvitation} from '../support/calendar-responses';

test('native private evidence requires review and never becomes automatic impact/attendance proof',async({page})=>{
  const backend=await testServer({OFE_GOOGLE_CLIENT_ID:'synthetic-private-evidence-browser',OFE_GOOGLE_CLIENT_SECRET:'synthetic-private-evidence-secret'}),fixture=invitationFixture('google');
  try{
    const owner=new TestClient(backend.origin);await owner.login();await seedInvitation(backend,owner,'google');
    await page.goto(backend.origin);await page.getByLabel('Email',{exact:true}).fill('owner@example.test');await page.getByLabel('Password',{exact:true}).fill(backend.ownerPassword);await page.getByRole('button',{name:'Sign in',exact:true}).click();
    await page.getByRole('button',{name:'Career',exact:true}).click();await page.getByRole('button',{name:'Evidence',exact:true}).click();
    await page.getByLabel('Private evidence from',{exact:true}).fill('2031-03-24');await page.getByLabel('Private evidence through',{exact:true}).fill('2031-03-30');await page.getByLabel('Private evidence timezone',{exact:true}).fill('UTC');
    await page.getByRole('checkbox',{name:'Read my connected native calendar records',exact:true}).check();await page.getByRole('checkbox',{name:'I explicitly select these sources for owner-private Career evidence, not customer work',exact:true}).check();await page.getByRole('button',{name:'Gather private dated evidence proposals',exact:true}).click();
    await page.getByText(/^Private evidence 2031-03-24 to 2031-03-30/).click();await expect(page.getByText('Observed calendar/invitation metadata only, not proof of attendance, ownership, completed work or impact.',{exact:true})).toBeVisible();
    expect((await(await owner.request('/api/v1/career')).json()).value.records).toEqual([]);
    await page.getByRole('button',{name:'Review into private evidence library',exact:true}).click();
    await expect(page.getByRole('heading',{name:'Reviewed private source provenance and limitations',exact:true})).toBeVisible();await expect(page.getByText('evidence-ledger.md',{exact:true})).toBeVisible();
    const state=(await(await owner.request('/api/v1/career')).json()).value;expect(state.records.filter((row:{kind:string})=>row.kind==='source')).toHaveLength(1);expect(state.records.filter((row:{kind:string})=>row.kind==='brag')).toEqual([]);expect(fixture.writes).toEqual([]);
    await page.getByRole('button',{name:'Weekly',exact:true}).click();await page.getByLabel('Completed week (Monday)',{exact:true}).fill('');await expect(page.getByRole('heading',{name:'Private native/source evidence gathering',exact:true})).toBeVisible();
  }finally{await page.goto('about:blank');await backend.close();fixture.close();}
});
