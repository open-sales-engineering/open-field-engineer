import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {ApplicationInstallation,runInstallationLifecycle,type InstallationRuntime} from '../../packages/platform/src/application-installation';
import {readApplicationVersion} from '../../packages/platform/src/application-archive';
import {fixtureApplicationArchive,fixtureInstalledApplication} from '../support/application-archive';
import type {UpdatePolicy} from '@ofe/contracts/domain';

const policy:UpdatePolicy={format:'open-field-engineer-tuf',schemaVersion:1,metadataUrl:'https://updates.example.test/metadata',targetsUrl:'https://updates.example.test/targets',targetPath:'native/darwin-arm64.zip',bootstrapSha256:'0'.repeat(64),platform:'darwin',arch:'arm64',channel:'preview',appId:'org.opensalesengineering.fieldengineer',signer:{kind:'tuf'},delivery:'archive',unsignedDevelopment:true};
describe('owned updater restart and healthy-startup lifecycle',()=>{
  let base:string,application:string,installation:ApplicationInstallation,id:string;
  const instance=(version:string)=>new ApplicationInstallation({directory:join(base,'updates'),application,platform:'darwin',version,verify:async()=>{},ensureUnused:async()=>{}});
  beforeEach(async()=>{
    base=await mkdtemp(join(tmpdir(),'ofe-update-runner-'));application=(await fixtureInstalledApplication(base)).root;
    const fixture=await fixtureApplicationArchive(base);installation=instance('0.2.0');
    const prepared=await installation.prepare(fixture.file,{version:fixture.version,sha256:createHash('sha256').update(fixture.bytes).digest('hex'),bytes:fixture.bytes.length,archive:fixture.layout,policy});id=prepared.id;
    await installation.stage(id,{profile:join(base,'client-profile'),origin:'http://127.0.0.1:4310',parentPid:process.pid,parentStartedAt:new Date().toISOString(),ownedPids:[process.pid]});
  });
  afterEach(async()=>{await rm(base,{recursive:true,force:true});});
  it('waits for the owned parent, restarts the fixed app and requires actual exact-version startup acknowledgement',async()=>{
    const order:string[]=[];
    const runtime:InstallationRuntime={
      ready:async()=>{order.push('ready');},waitForParent:async()=>{order.push('parent-exited');},
      launch:async(_record,restored)=>{expect(restored).toBe(false);order.push('launch-new');expect(await readApplicationVersion(application,'darwin')).toBe('0.3.0');await instance('0.3.0').acknowledge(id);return{pid:12345,exited:()=>false};},
    };
    expect((await runInstallationLifecycle(installation,id,'apply',runtime)).state).toBe('accepted');
    expect(order).toEqual(['ready','parent-exited','launch-new']);
  });
  it('restores and restarts the previous app only after an unacknowledged new process actually exits',async()=>{
    const launches:boolean[]=[],runtime:InstallationRuntime={
      ready:async()=>{},waitForParent:async()=>{},
      launch:async(_record,restored)=>{launches.push(restored);if(restored)await instance('0.2.0').acknowledgeRestored(id);return{pid:restored?12346:12345,exited:()=>!restored};},
    };
    expect((await runInstallationLifecycle(installation,id,'apply',runtime)).state).toBe('rolled-back');
    expect(launches).toEqual([false,true]);expect(await readApplicationVersion(application,'darwin')).toBe('0.2.0');
  });
  it('does not terminate or overwrite a still-running unacknowledged process on timeout',async()=>{
    const launch=vi.fn<InstallationRuntime['launch']>().mockResolvedValue({pid:12345,exited:()=>false});
    const runtime:InstallationRuntime={ready:async()=>{},waitForParent:async()=>{},launch};
    await expect(runInstallationLifecycle(installation,id,'apply',runtime,{startupTimeoutMs:25,pollMs:5})).rejects.toMatchObject({code:'OFE_UPDATE_RECOVERY'});
    expect(launch).toHaveBeenCalledOnce();expect((await installation.status())?.state).toBe('recovery-required');
    expect(await readApplicationVersion(application,'darwin')).toBe('0.3.0');
  });
  it('recovers when the OS rejects starting the new executable instead of leaving replacement as success',async()=>{
    const launch=vi.fn<InstallationRuntime['launch']>().mockRejectedValueOnce(new Error('Synthetic OS launch refusal.'));
    launch.mockImplementationOnce(async(_record,restored)=>{expect(restored).toBe(true);await instance('0.2.0').acknowledgeRestored(id);return{pid:12346,exited:()=>false};});
    expect((await runInstallationLifecycle(installation,id,'apply',{ready:async()=>{},waitForParent:async()=>{},launch})).state).toBe('rolled-back');
    expect(await readApplicationVersion(application,'darwin')).toBe('0.2.0');
  });
});
