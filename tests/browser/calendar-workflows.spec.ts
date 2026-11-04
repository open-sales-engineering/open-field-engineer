import {test,expect} from './fixtures';
import {TestClient,testRepository} from '../support/server';
import {randomUUID} from 'node:crypto';

test('week overlap lanes and keyboard-accessible local corrections persist without provider writes',async({page,backend})=>{
  const owner=new TestClient(backend.origin);await owner.login();const repo=await testRepository(backend,owner);const connectionId=randomUUID();
  await repo.saveConfig('connector',{id:connectionId,label:'Synthetic cached week',kind:'calendar-google',url:'https://www.googleapis.com',keyMode:'none',authMode:'oauth',enabled:true,allowedTools:[]});
  await repo.transaction(async client=>{
    await client.query("INSERT INTO calendar_connections(workspace_id,user_id,id,provider,label) VALUES($1,$2,$3,'google','Synthetic cached week')",[owner.workspaceId,repo.principal.user.id,connectionId]);
    for(const[start,end,title]of[['10:00','11:00','Synthetic calendar first'],['10:30','11:30','Synthetic calendar second']]){
      const body={sourceId:title,title,start:`2026-11-03T${start}:00Z`,end:`2026-11-03T${end}:00Z`,busy:true,allDay:false,status:'confirmed'};
      await client.query('INSERT INTO calendar_events(workspace_id,user_id,id,connection_id,source_id,body) VALUES($1,$2,$3,$4,$5,$6)',[owner.workspaceId,repo.principal.user.id,randomUUID(),connectionId,title,body]);
    }
  });
  await page.goto(backend.origin);await page.getByLabel('Email',{exact:true}).fill('owner@example.test');await page.getByLabel('Password',{exact:true}).fill(backend.ownerPassword);await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await page.getByRole('button',{name:'Work Week',exact:true}).click();await page.getByLabel('Week starts').fill('2026-11-02');await page.getByLabel('IANA timezone').fill('UTC');await page.getByRole('button',{name:'Load cached week'}).click();
  const first=page.getByRole('button',{name:/Synthetic calendar first, .*local calendar edit/}),second=page.getByRole('button',{name:/Synthetic calendar second, .*local calendar edit/});
  await expect(first).toBeVisible();await expect(second).toBeVisible();
  const positions=await Promise.all([first.boundingBox(),second.boundingBox()]);expect(positions[1]!.x).toBeGreaterThan(positions[0]!.x);
  await first.click();const dialog=page.getByRole('dialog',{name:'Edit local calendar placement'});
  await dialog.getByLabel('Title',{exact:true}).fill('Synthetic corrected calendar');await dialog.getByRole('button',{name:'Save local correction'}).click();await expect(dialog).not.toBeVisible();
  await expect(page.getByRole('button',{name:/Synthetic corrected calendar, .*local calendar edit/})).toBeVisible();
  const rows=await repo.transaction(client=>client.query('SELECT body FROM calendar_events WHERE workspace_id=$1 AND source_id=$2',[owner.workspaceId,'Synthetic calendar first']));
  expect(rows.rows[0]?.body.title).toBe('Synthetic calendar first');
  const card=page.locator('article').filter({has:page.getByText('Synthetic corrected calendar',{exact:true})});await card.getByRole('button',{name:'Hide locally'}).click();
  await expect(page.getByRole('button',{name:/Synthetic corrected calendar, .*local calendar edit/})).toHaveCount(0);
  await page.getByRole('checkbox',{name:'Include locally hidden events'}).check();await page.getByRole('button',{name:'Load cached week'}).click();
  await expect(page.getByRole('button',{name:'Restore locally'})).toBeVisible();
  await page.getByRole('button',{name:'Restore locally'}).click();await expect(page.getByRole('button',{name:/Synthetic corrected calendar, .*local calendar edit/})).toBeVisible();
});
