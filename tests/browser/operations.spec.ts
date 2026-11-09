import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {test,expect} from './fixtures';
import {TestClient} from '../support/server';

test('operations downloads scoped rotating metadata and checks interrupted recovery without retrying actions',async({page,backend})=>{
  const owner=new TestClient(backend.origin);await owner.login();const failed=await owner.request(`/api/v1/calls/${randomUUID()}`),requestId=failed.headers.get('x-request-id')!;
  await page.goto(backend.origin);await page.getByLabel('Email',{exact:true}).fill('owner@example.test');await page.getByLabel('Password',{exact:true}).fill(backend.ownerPassword);await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await page.getByRole('button',{name:'Settings',exact:true}).click();await page.getByRole('button',{name:'Check server connection',exact:true}).click();await expect(page.getByText('Server and database are responding.',{exact:true})).toBeVisible();await expect(page.getByText(/ready \/ \d+ last-observed files \/ 1048576 bytes per live file \/ 30 days retention \/ UTC/)).toBeVisible();
  await page.getByLabel('Operational log request ID',{exact:true}).fill(requestId);const download=page.waitForEvent('download');await page.getByRole('button',{name:'Download rotating operational logs',exact:true}).click();const file=await download,path=await file.path();expect(path).not.toBeNull();const body=JSON.parse(await readFile(path!,'utf8'));expect(body.server.events).toHaveLength(1);expect(body.server.events[0].requestId).toBe(requestId);expect(JSON.stringify(body)).not.toContain('customer records');
  const recover=page.getByRole('button',{name:'Check interrupted-task recovery without retries',exact:true});await expect(recover).toBeDisabled();await page.getByRole('checkbox',{name:/Confirm an integrity\/writability and expired-task check only/}).check();await recover.click();await expect(page.getByText('0 expired owned tasks reconciled. No queued task or uncertain external action was retried.',{exact:true})).toBeVisible();
  await page.setViewportSize({width:390,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
