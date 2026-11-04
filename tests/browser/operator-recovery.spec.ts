import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {execFileSync} from 'node:child_process';
import {test,expect} from '@playwright/test';
import {z} from 'zod';
import {operatorFixture} from '../support/operator';
import {startOperatorConsole} from '../../apps/server/src/operator/console';
import {galleryCapture,type UiCapture} from '../support/ui-gallery';

test('privileged operator UI drives real encrypted full snapshots and non-overwriting quarantined recovery through synthetic Linux/Compose adapters',async({page})=>{
  const fixture=await operatorFixture(),consoleServer=await startOperatorConsole(fixture.service,new URL('../../apps/server/dist/operator-assets/',import.meta.url),{port:0}),passphrase='Synthetic independent operator archive passphrase 42!',capture=process.env.OFE_CAPTURE_OPERATOR_GALLERY==='1',items:UiCapture[]=[];
  let base:Record<string,unknown>|undefined;const errors:string[]=[],external:string[]=[];
  page.on('pageerror',error=>errors.push(error.message));await page.context().route('**/*',async route=>{const url=new URL(route.request().url());if(['127.0.0.1','localhost','[::1]'].includes(url.hostname))await route.continue();else{external.push(url.origin);await route.abort('blockedbyclient');}});
  const approve=async(password=false,fenced=false)=>{
    await expect(page.locator('#plan')).toBeVisible();
    const confirmation=await page.locator('#plan-details dd').nth(1).innerText();
    if(password)await page.getByLabel('Independent backup passphrase',{exact:true}).fill(passphrase);
    if(fenced)await page.getByRole('checkbox',{name:/I have fenced the original server/}).check();
    await page.getByLabel('Type the exact confirmation shown above',{exact:true}).fill(confirmation);
    await page.getByRole('button',{name:'Execute this exact reviewed action',exact:true}).click();
    await expect(page.locator('#plan')).toBeHidden();await expect(page.locator('#progress')).toHaveText('Current operator state is ready for review.');
    await expect(page.getByLabel('Independent backup passphrase',{exact:true})).toHaveValue('');
  };
  try{
    if(capture){
      expect(z.object({codeCommit:z.string()}).parse(JSON.parse(await readFile(resolve('docs/ui-evidence/capture-context.json'),'utf8'))).codeCommit).toBe(execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim());
      const gallery=z.object({captures:z.array(z.object({id:z.string(),title:z.string(),page:z.string(),file:z.string(),kind:z.enum(['view','dialog','panel'])}))}).passthrough().parse(JSON.parse(await readFile(resolve('docs/ui-evidence/screenshots.json'),'utf8')));base=gallery;items.push(...gallery.captures);
    }
    await page.goto(consoleServer.origin);
    await page.getByLabel('One-time terminal token',{exact:true}).fill(consoleServer.token);await page.getByRole('button',{name:'Sign in to local operator console',exact:true}).click();await expect(page.locator('#workspace')).toBeVisible();await expect(page.getByLabel('One-time terminal token',{exact:true})).toHaveValue('');
    await page.getByRole('button',{name:'Review new protected installation',exact:true}).click();await approve();
    await page.getByRole('button',{name:'Review protected service start',exact:true}).click();await approve();
    const original=await fixture.active(),directory=fixture.generation(original.generationId),secret=await readFile(join(directory,'secrets/runtime.json'),'utf8');await mkdir(join(directory,'business/private'),{mode:0o700});await writeFile(join(directory,'business/private/recovery.md'),'Synthetic full-state private recovery ledger',{mode:0o600});
    await page.getByRole('button',{name:'Review whole-state encrypted backup',exact:true}).click();await approve(true);
    await expect(page.locator('#status')).toContainText('Protected services are stopped');
    await expect(page.locator('#backup option')).toHaveCount(2);
    if(capture)await galleryCapture(page,items,'operator-encrypted-storage','Real separate operator authentication, signed receipt/key custody and full encrypted archive catalog with synthetic Linux/Compose proof adapters','operator',page.locator('#workspace'));
    const id=(await fixture.service.status()).backups[0]!.id;await page.getByLabel('Exact encrypted archive',{exact:true}).selectOption(id);
    const waiting=page.waitForEvent('download');await page.getByRole('link',{name:'Download selected encrypted archive',exact:true}).click();const downloaded=await waiting,path=await downloaded.path();if(!path)throw new Error('The exact encrypted operator download was not captured.');
    expect(downloaded.suggestedFilename()).toBe(`${id}.ofebkp`);expect(await readFile(path)).toEqual(await readFile(join(fixture.archives,`${id}.ofebkp`)));
    await page.getByRole('button',{name:'Review isolated whole-state restore',exact:true}).click();await expect(page.locator('#plan')).toBeVisible();await expect(page.locator('#plan-details')).toContainText(id);
    if(capture)await galleryCapture(page,items,'operator-restore-preview','Actual encrypted archive digest and original installation-bound restore review, before any passphrase or exact source-fencing approval','operator',page.locator('#plan'));
    await approve(true,true);const restored=await fixture.active();expect(restored.generationId).not.toBe(original.generationId);expect(restored.needsReview).toBe(true);
    expect(await readFile(join(fixture.generation(restored.generationId),'secrets/runtime.json'),'utf8')).toBe(secret);
    expect(await readFile(join(fixture.generation(restored.generationId),'business/private/recovery.md'),'utf8')).toBe('Synthetic full-state private recovery ledger');
    expect(await readFile(join(directory,'business/private/recovery.md'),'utf8')).toBe('Synthetic full-state private recovery ledger');
    await expect(page.getByRole('button',{name:'Review protected service start',exact:true})).toBeDisabled();await expect(page.locator('#status')).toContainText('Quarantined');
    if(capture)await galleryCapture(page,items,'operator-quarantined-recovery','Real authenticated AES-GCM full-state restore into a keep-both encrypted generation, stopped and pending separate reviewed activation; Linux/Compose adapters remain synthetic','operator',page.locator('#workspace'));
    expect(await page.content()).not.toContain(passphrase);expect(await page.content()).not.toContain(secret);
    await page.getByRole('button',{name:'Review quarantined recovery activation',exact:true}).click();await approve(false,true);await expect(page.locator('#status')).toContainText('Protected services are stopped');
    await page.setViewportSize({width:390,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(390);
    expect(errors).toEqual([]);expect(external).toEqual([]);
    if(capture){
      await writeFile(resolve('docs/ui-evidence/screenshots.json'),JSON.stringify({...base,capturedAt:new Date().toISOString(),captures:items},null,2)+'\n');const validation=z.record(z.string(),z.unknown()).parse(JSON.parse(await readFile(resolve('docs/ui-evidence/capture-validation.json'),'utf8')));
      await writeFile(resolve('docs/ui-evidence/capture-validation.json'),JSON.stringify({...validation,captures:items.length,operatorDestinations:1,operatorCaptures:3,operatorUncaughtPageErrors:errors.length,operatorLiveExternalRequests:external.length,operatorFixtureTransport:'actual-encrypted-files-and-UI/synthetic-Linux-Compose'},null,2)+'\n');
    }
  }finally{await consoleServer.close();await fixture.close();}
});
