import {test,expect} from './fixtures';
import {testServer,TestClient} from '../support/server';
import {invitationFixture,seedInvitation} from '../support/calendar-responses';

test('native invitation confirmation and week-analysis acknowledgement are distinct real workflows',async({page})=>{
  const backend=await testServer({OFE_GOOGLE_CLIENT_ID:'synthetic-rsvp-browser',OFE_GOOGLE_CLIENT_SECRET:'synthetic-rsvp-browser-secret'}),fixture=invitationFixture('google');
  try{
    const owner=new TestClient(backend.origin);await owner.login();const {event}=await seedInvitation(backend,owner,'google');
    await page.goto(backend.origin);await page.getByLabel('Email',{exact:true}).fill('owner@example.test');await page.getByLabel('Password',{exact:true}).fill(backend.ownerPassword);await page.getByRole('button',{name:'Sign in',exact:true}).click();
    await page.getByRole('button',{name:'Work Week',exact:true}).click();await page.getByLabel('Week starts',{exact:true}).fill('2031-03-24');await page.getByLabel('IANA timezone',{exact:true}).fill('UTC');await page.getByRole('button',{name:'Load cached week',exact:true}).click();
    await page.getByRole('combobox',{name:'Native invitation in this week',exact:true}).selectOption(event.id);await page.getByRole('button',{name:'Preview this native invitation response',exact:true}).click();
    const confirmation=page.getByRole('dialog',{name:'Confirm this native invitation response?',exact:true});await expect(confirmation).toContainText('organizer@customer.example.test');expect(fixture.writes).toEqual([]);
    await confirmation.getByRole('button',{name:'Send only this confirmed invitation response',exact:true}).click();await expect(confirmation).not.toBeVisible();await expect(page.getByText('Native self response and guest preservation observed',{exact:false})).toBeVisible();expect(fixture.writes).toHaveLength(1);
    await page.getByRole('button',{name:'Analyze selected native week',exact:true}).click();await expect(page.getByRole('button',{name:'Acknowledge this week analysis',exact:true})).toBeVisible();
    await page.getByRole('button',{name:'Acknowledge this week analysis',exact:true}).click();await expect(page.getByText(/Acknowledged \/ version/)).toBeVisible();
  }finally{await backend.close();fixture.close();}
});
