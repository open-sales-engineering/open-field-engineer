import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {mkdtemp,rm,writeFile,readFile,lstat,mkdir,chmod} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {ApplicationInstallation} from '../../packages/platform/src/application-installation';
import {readApplicationVersion} from '../../packages/platform/src/application-archive';
import {fixtureApplicationArchive,fixtureInstalledApplication} from '../support/application-archive';
import type {UpdatePolicy} from '@ofe/contracts/domain';

const policy:UpdatePolicy={
  format:'open-field-engineer-tuf',schemaVersion:1,metadataUrl:'https://updates.example.test/metadata',targetsUrl:'https://updates.example.test/targets',
  targetPath:'native/darwin-arm64.zip',bootstrapSha256:'0'.repeat(64),platform:'darwin',arch:'arm64',channel:'preview',
  appId:'org.opensalesengineering.fieldengineer',signer:{kind:'tuf'},delivery:'archive',unsignedDevelopment:true,
};
describe('owned application replacement, startup acknowledgement and recovery',()=>{
  let base:string,installed:Awaited<ReturnType<typeof fixtureInstalledApplication>>,fixture:Awaited<ReturnType<typeof fixtureApplicationArchive>>,installation:ApplicationInstallation;
  const verify=vi.fn().mockResolvedValue(undefined),unused=vi.fn().mockResolvedValue(undefined);
  beforeEach(async()=>{
    base=await mkdtemp(join(tmpdir(),'ofe-application-installation-'));installed=await fixtureInstalledApplication(base);fixture=await fixtureApplicationArchive(base);
    verify.mockClear();unused.mockClear();installation=new ApplicationInstallation({directory:join(base,'updates'),application:installed.root,platform:'darwin',version:'0.2.0',verify,ensureUnused:unused});
  });
  afterEach(async()=>{await rm(base,{recursive:true,force:true});});
  const prepare=async()=>installation.prepare(fixture.file,{version:fixture.version,sha256:createHash('sha256').update(fixture.bytes).digest('hex'),bytes:fixture.bytes.length,archive:fixture.layout,policy});
  it('prepares in private cache, transactionally replaces only the app and accepts only a healthy exact-version acknowledgement',async()=>{
    const prepared=await prepare();expect(prepared.state).toBe('prepared');expect(await readApplicationVersion(installed.root,'darwin')).toBe('0.2.0');
    expect(await lstat(prepared.candidate).then(()=>true,()=>false)).toBe(false);
    await installation.stage(prepared.id);expect(await readApplicationVersion(installed.root,'darwin')).toBe('0.2.0');
    await installation.apply(prepared.id);expect(await readApplicationVersion(installed.root,'darwin')).toBe('0.3.0');expect(await readApplicationVersion(prepared.backup,'darwin')).toBe('0.2.0');
    const restarted=new ApplicationInstallation({directory:join(base,'updates'),application:installed.root,platform:'darwin',version:'0.3.0',verify,ensureUnused:unused});
    await restarted.acknowledge(prepared.id);expect((await installation.accept(prepared.id)).state).toBe('accepted');
    expect(await readApplicationVersion(prepared.backup,'darwin')).toBe('0.2.0');expect(verify).toHaveBeenCalled();expect(unused).toHaveBeenCalled();
  });
  it('restores the unchanged healthy backup after failed startup without resetting update trust or touching profile data',async()=>{
    const profile=join(base,'private-profile.json');await writeFile(profile,'Synthetic retained encrypted-profile fixture');
    const prepared=await prepare();await installation.stage(prepared.id);await installation.apply(prepared.id);
    expect((await installation.rollback(prepared.id)).state).toBe('rolled-back');expect(await readApplicationVersion(installed.root,'darwin')).toBe('0.2.0');
    expect(await readFile(profile,'utf8')).toBe('Synthetic retained encrypted-profile fixture');
    await expect(installation.apply(prepared.id)).rejects.toMatchObject({code:'OFE_UPDATE_STALE'});
  });
  it('preserves a concurrently changed installed application before any replacement',async()=>{
    const prepared=await prepare(),path=join(installed.root,installed.layout.executable);await writeFile(path,'Synthetic concurrent owner modification');
    await expect(installation.stage(prepared.id)).rejects.toMatchObject({code:'OFE_UPDATE_STALE'});
    expect(await readFile(path,'utf8')).toBe('Synthetic concurrent owner modification');
  });
  it('rejects changed staging and unauthorized replacement of the retained recovery copy',async()=>{
    const prepared=await prepare();await installation.stage(prepared.id);await writeFile(join(prepared.candidate,fixture.layout.executable),'Synthetic changed staging');
    await expect(installation.apply(prepared.id)).rejects.toMatchObject({code:'OFE_UPDATE_STALE'});expect(await readApplicationVersion(installed.root,'darwin')).toBe('0.2.0');
  });
  it('will not roll back over a changed new app or restore a corrupted backup',async()=>{
    const prepared=await prepare();await installation.stage(prepared.id);await installation.apply(prepared.id);
    await writeFile(join(prepared.backup,fixture.layout.executable),'Synthetic corrupt backup');
    await expect(installation.rollback(prepared.id)).rejects.toMatchObject({code:'OFE_UPDATE_RECOVERY'});
    expect(await readApplicationVersion(installed.root,'darwin')).toBe('0.3.0');expect(await readFile(join(prepared.backup,fixture.layout.executable),'utf8')).toBe('Synthetic corrupt backup');
  });
  it('refuses replacement while another application instance owns files and never terminates it',async()=>{
    const prepared=await prepare();await installation.stage(prepared.id);unused.mockRejectedValueOnce(new Error('Synthetic other client still running.'));
    await expect(installation.apply(prepared.id)).rejects.toThrow();expect(await readApplicationVersion(installed.root,'darwin')).toBe('0.2.0');
  });
  it('rejects byte/version mismatches before any candidate or installed-app mutation',async()=>{
    await expect(installation.prepare(fixture.file,{version:fixture.version,sha256:'0'.repeat(64),bytes:fixture.bytes.length,archive:fixture.layout,policy})).rejects.toMatchObject({code:'OFE_UPDATE_STALE'});
    await expect(installation.prepare(fixture.file,{version:'9.0.0',sha256:createHash('sha256').update(fixture.bytes).digest('hex'),bytes:fixture.bytes.length,archive:fixture.layout,policy})).rejects.toMatchObject({code:'OFE_UPDATE_STALE'});
    expect(await readApplicationVersion(installed.root,'darwin')).toBe('0.2.0');
  });
  it('recovers an actual interrupted old-app rename through its durable journal and dead-owner lease',async()=>{
    const prepared=await prepare();await installation.stage(prepared.id);
    const module=new URL('../../packages/platform/src/application-installation.ts',import.meta.url).href;
    const worker=`import {ApplicationInstallation} from ${JSON.stringify(module)};const hold=setInterval(()=>{},1000);const installer=new ApplicationInstallation({directory:process.argv[1],application:process.argv[2],platform:'darwin',version:'0.2.0',verify:async()=>{},ensureUnused:async()=>{},transition:async record=>{if(record.state==='old-moved'){console.log('INTERRUPT_READY');await new Promise(()=>{});}}});try{await installer.apply(process.argv[3]);}finally{clearInterval(hold);}`;
    const child=spawn(process.execPath,['--import','tsx','--input-type=module','-e',worker,join(base,'updates'),installed.root,prepared.id],{stdio:['ignore','pipe','pipe'],env:{PATH:process.env.PATH??'',HOME:process.env.HOME??'',SystemRoot:process.env.SystemRoot??''}});
    const exited=new Promise<void>(resolve=>child.once('close',()=>resolve()));let output='',errors='';
    child.stderr.on('data',(value:Buffer)=>{errors=(errors+value.toString()).slice(-8192);});
    try{
      await new Promise<void>((resolve,reject)=>{
        const timer=setTimeout(()=>reject(new Error(`Synthetic interruption point not reached: ${errors}`)),5000);
        child.once('error',error=>{clearTimeout(timer);reject(error);});
        child.once('close',()=>{clearTimeout(timer);if(!output.includes('INTERRUPT_READY'))reject(new Error(`Synthetic worker exited: ${errors}`));});
        child.stdout.on('data',(value:Buffer)=>{output=(output+value.toString()).slice(-8192);if(output.includes('INTERRUPT_READY')){clearTimeout(timer);resolve();}});
      });
      child.kill('SIGTERM');await exited;
      await expect(lstat(installed.root)).rejects.toMatchObject({code:'ENOENT'});expect(await readApplicationVersion(prepared.backup,'darwin')).toBe('0.2.0');
      expect((await instanceAfterInterruption()).state).toBe('rolled-back');expect(await readApplicationVersion(installed.root,'darwin')).toBe('0.2.0');
    }finally{if(child.exitCode===null&&child.signalCode===null)child.kill('SIGTERM');await exited;}
    async function instanceAfterInterruption(){
      const restarted=new ApplicationInstallation({directory:join(base,'updates'),application:installed.root,platform:'darwin',version:'0.2.0',verify,ensureUnused:unused});
      return restarted.rollback(prepared.id);
    }
  },15_000);
  it('keeps existing manual recovery destinations and profile storage untouched',async()=>{
    const prepared=await prepare();await installation.stage(prepared.id);
    await mkdir(prepared.backup);await writeFile(join(prepared.backup,'manual.txt'),'Synthetic manual recovery evidence');
    await expect(installation.apply(prepared.id)).rejects.toMatchObject({code:'OFE_UPDATE_RECOVERY'});
    expect(await readFile(join(prepared.backup,'manual.txt'),'utf8')).toBe('Synthetic manual recovery evidence');
    expect(await readApplicationVersion(installed.root,'darwin')).toBe('0.2.0');
  });
  it.skipIf(process.platform==='win32'||process.getuid?.()===0)('preserves the installed app when its real installation volume rejects staging writes',async()=>{
    const prepared=await prepare();await chmod(base,0o500);
    try{await expect(installation.stage(prepared.id)).rejects.toMatchObject({code:'EACCES'});}
    finally{await chmod(base,0o700);}
    expect(await readApplicationVersion(installed.root,'darwin')).toBe('0.2.0');
    expect((await installation.status())?.state).toBe('prepared');
    await expect(lstat(prepared.candidate)).rejects.toMatchObject({code:'ENOENT'});
  });
});
