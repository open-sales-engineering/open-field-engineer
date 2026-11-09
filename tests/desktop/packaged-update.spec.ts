import {test,expect} from '@playwright/test';
import {createPackage,extractAll} from '@electron/asar';
import {execFileSync,spawn,type ChildProcess} from 'node:child_process';
import {mkdtemp,mkdir,readFile,writeFile,rename,rm,cp} from 'node:fs/promises';
import {join,resolve,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
import {z} from 'zod';
import {nativeArchiveLayout,versionParts} from '@ofe/contracts/domain';
import {createApplicationZip} from '../../scripts/lib/package-artifacts';
import {readInstallationRecord,installationLockPath,installationLeaseSchema,type InstallationRecord} from '../../packages/platform/src/application-installation';
import {readApplicationVersion} from '../../packages/platform/src/application-archive';
import {updateFixture} from '../support/updates';
import {testServer} from '../support/server';

const alive=(pid:number)=>{try{process.kill(pid,0);return true;}catch(error){if(error&&typeof error==='object'&&'code'in error&&error.code==='ESRCH')return false;throw error;}};
async function stopOwnedClient(record:InstallationRecord){
  if(!record.launched||!alive(record.launched.pid))return;
  const command=execFileSync('/bin/ps',['-p',String(record.launched.pid),'-o','command='],{encoding:'utf8'}).trim();
  const started=Date.parse(execFileSync('/bin/ps',['-p',String(record.launched.pid),'-o','lstart='],{encoding:'utf8'}).trim());
  const executable=join(record.application,...record.archive.executable.split('/'));
  if(!command.startsWith(`${executable} `)||!command.includes(`--ofe-profile-dir=${record.restart?.profile}`)||Math.abs(started-Date.parse(record.launched.spawnedAt))>10_000)throw new Error('The owned synthetic restarted client identity changed; it was preserved.');
  process.kill(record.launched.pid,'SIGTERM');
  await expect.poll(()=>alive(record.launched!.pid),{timeout:10_000}).toBe(false);
}
async function stopOwnedHelper(record:InstallationRecord,directory:string,allocatedAt:number){
  let raw:unknown;try{raw=JSON.parse(await readFile(installationLockPath(record.application),'utf8'));}
  catch(error){if(error&&typeof error==='object'&&'code'in error&&error.code==='ENOENT')return;throw error;}
  const lease=installationLeaseSchema.parse(raw);
  if(lease.id!==record.id||lease.directory!==directory||!record.recoveryRuntime)throw new Error('The synthetic helper lease owner changed; it was preserved.');
  if(!alive(lease.pid))return;
  const command=execFileSync('/bin/ps',['-p',String(lease.pid),'-o','command='],{encoding:'utf8'}).trim();
  const started=Date.parse(execFileSync('/bin/ps',['-p',String(lease.pid),'-o','lstart='],{encoding:'utf8'}).trim());
  if(!command.includes(record.recoveryRuntime.helper)||!command.includes(record.id)||started<allocatedAt-2000)throw new Error('The synthetic helper process identity changed; it was preserved.');
  process.kill(lease.pid,'SIGTERM');await expect.poll(()=>alive(lease.pid),{timeout:10_000}).toBe(false);
}
test('real packaged helper authenticates HTTPS/TUF bytes, replaces only its isolated app, restarts and retains recovery/trust',async()=>{
  test.skip(process.platform!=='darwin'||process.arch!=='arm64'||!process.env.OFE_TEST_PACKAGED_CLIENT,'Requires the explicitly supplied current macOS arm64 package, never an installed app.');
  test.setTimeout(180_000);
  const allocatedAt=Date.now(),backend=await testServer(),base=await mkdtemp(join(tmpdir(),'ofe-packaged-update-')),profile=join(base,'profile'),layout=nativeArchiveLayout('darwin');
  let repository:Awaited<ReturnType<typeof updateFixture>>|undefined,driver:ChildProcess|undefined;
  let failure:{error:unknown}|undefined;
  const cleanupFailures:unknown[]=[];
  const journal=join(profile,'updates','application');
  try{
    const source=dirname(dirname(dirname(process.env.OFE_TEST_PACKAGED_CLIENT!))),installed=join(base,'installed',layout.root),updated=join(base,'updated',layout.root);
    const currentVersion=await readApplicationVersion(source,'darwin'),core=versionParts(currentVersion).core,nextVersion=`${core[0]}.${core[1]}.${core[2]!+1n}`;
    await mkdir(dirname(installed),{mode:0o700});await mkdir(dirname(updated),{mode:0o700});await mkdir(profile,{mode:0o700});
    await cp(source,installed,{recursive:true,dereference:false,verbatimSymlinks:true});await cp(source,updated,{recursive:true,dereference:false,verbatimSymlinks:true});
    const unpacked=join(base,'packed-source');extractAll(join(updated,'Contents','Resources','app.asar'),unpacked);
    const manifestPath=join(unpacked,'package.json'),manifest=z.object({version:z.string()}).passthrough().parse(JSON.parse(await readFile(manifestPath,'utf8')));
    await writeFile(manifestPath,JSON.stringify({...manifest,version:nextVersion}));
    const replacement=join(updated,'Contents','Resources','fixture-new.asar');await createPackage(unpacked,replacement);await rename(replacement,join(updated,'Contents','Resources','app.asar'));
    const zip=join(base,'synthetic-update.zip');await createApplicationZip(updated,zip,'darwin');
    const key=join(base,'tls-key.pem'),cert=join(base,'tls-ca.pem');
    execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-sha256','-nodes','-days','1','-subj','/CN=localhost','-addext','subjectAltName=IP:127.0.0.1,DNS:localhost','-keyout',key,'-out',cert],{stdio:['ignore','pipe','pipe']});
    repository=await updateFixture({artifact:await readFile(zip),archive:layout,version:nextVersion,unsignedDevelopment:true,tls:{key:await readFile(key),cert:await readFile(cert)}});
    const sentinel=join(profile,'synthetic-profile-sentinel');await writeFile(sentinel,'Synthetic profile data must survive unchanged.',{mode:0o600});
    const config=join(base,'driver.json'),result=join(base,'driver-result.json');
    await writeFile(config,JSON.stringify({application:installed,executable:join(installed,...layout.executable.split('/')),currentVersion,profile,origin:backend.origin,bootstrap:repository.bootstrap.toString('base64'),policy:repository.policy,result}),{mode:0o600});
    driver=spawn(process.execPath,['--import','tsx',resolve('tests/support/packaged-update-driver.ts'),config],{cwd:resolve('.'),env:{PATH:process.env.PATH??'',HOME:process.env.HOME??'',NODE_EXTRA_CA_CERTS:cert},stdio:['ignore','pipe','pipe']});
    let diagnostics='';driver.stdout?.resume();driver.stderr?.on('data',(chunk:Buffer)=>{diagnostics=(diagnostics+chunk.toString()).slice(-8192);});
    const code=await new Promise<number|null>((resolve,reject)=>{driver!.once('error',reject);driver!.once('exit',resolve);});
    expect(code,diagnostics).toBe(0);
    const receipt=z.object({id:z.uuid(),helperPid:z.number(),runner:z.string(),startedAt:z.iso.datetime()}).parse(JSON.parse(await readFile(result,'utf8')));
    await expect.poll(async()=>(await readInstallationRecord(journal))?.state,{timeout:90_000}).toBe('accepted');
    const accepted=(await readInstallationRecord(journal))!;
    expect(accepted.id).toBe(receipt.id);expect(accepted.restartConfirmedAt).toBeDefined();expect(accepted.launched?.restored).toBe(false);
    expect(await readApplicationVersion(installed,'darwin')).toBe(nextVersion);expect(await readApplicationVersion(accepted.backup,'darwin')).toBe(currentVersion);
    expect(await readFile(sentinel,'utf8')).toBe('Synthetic profile data must survive unchanged.');
    expect(await readFile(join(profile,'updates','metadata','root.json'))).toEqual(repository.bootstrap);
    expect(repository.requests.every(value=>!value.headers.authorization&&!value.headers.cookie)).toBe(true);
    await expect.poll(()=>alive(receipt.helperPid),{timeout:10_000}).toBe(false);
    const log=await readFile(join(profile,'logs','app.log'),'utf8');expect(log).toContain('OFE_UPDATE_READY');
  }catch(error){failure={error};}
  finally{
    for(const action of[
      async()=>{if(driver&&driver.exitCode===null&&driver.signalCode===null){driver.kill('SIGTERM');await new Promise<void>(resolve=>driver!.once('close',()=>resolve()));}},
      async()=>{const record=await readInstallationRecord(journal);if(record)await stopOwnedHelper(record,journal,allocatedAt);},
      async()=>{const record=await readInstallationRecord(journal);if(record)await stopOwnedClient(record);},
      async()=>{await repository?.close();},
      async()=>{await backend.close();},
    ])try{await action();}catch(error){cleanupFailures.push(error);}
    await delay(50);
    if(!failure&&!cleanupFailures.length)try{await rm(base,{recursive:true,force:true});}catch(error){cleanupFailures.push(error);}
  }
  if(cleanupFailures.length)throw new AggregateError([...(failure?[failure.error]:[]),...cleanupFailures],`Owned packaged-update cleanup incomplete; evidence retained at ${base}.`,failure?{cause:failure.error}:undefined);
  if(failure)throw new Error(`Packaged update failed; stopped fixture evidence retained at ${base}.`,{cause:failure.error});
});
