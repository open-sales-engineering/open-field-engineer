import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {Metadata,Timestamp,Root} from '@tufjs/models';
import {NativeUpdates,compareNativeVersions,type UpdateDependencies} from '../../apps/desktop/src/updates';
import {NativeError} from '../../apps/desktop/src/native-files';
import {updateFixture,updateRoles} from '../support/updates';
import {createNativeUpdateRoot} from '../../scripts/lib/native-update-metadata';
import {ApplicationInstallation} from '../../packages/platform/src/application-installation';
import {readApplicationVersion} from '../../packages/platform/src/application-archive';
import {fixtureApplicationArchive,fixtureInstalledApplication,fixtureZip} from '../support/application-archive';

describe('authenticated native update trust, exact bytes and non-replayable installer admission',()=>{
  let base:string,repo:Awaited<ReturnType<typeof updateFixture>>,client:NativeUpdates,deps:UpdateDependencies;
  const verify=vi.fn<UpdateDependencies['verify']>(),confirm=vi.fn<UpdateDependencies['confirm']>(),open=vi.fn<UpdateDependencies['open']>();
  beforeEach(async()=>{
    base=await mkdtemp(join(tmpdir(),'ofe-native-updates-'));repo=await updateFixture();verify.mockReset().mockResolvedValue(undefined);confirm.mockReset().mockResolvedValue(true);open.mockReset().mockResolvedValue('');
    deps={version:'0.2.0',platform:'darwin',arch:'arm64',packaged:true,allowLoopback:true,verifyCurrent:async()=>{},verify,confirm,open};client=new NativeUpdates(join(base,'updates'),repo.policy,repo.bootstrap,deps);
  });
  afterEach(async()=>{client.cancel();await repo.close();await rm(base,{recursive:true,force:true});});
  it('uses the bootstrapped TUF root and exact target bytes, then confirms and re-verifies before OS handoff',async()=>{
    const available=await client.check();expect(available.stage).toBe('available');expect(available.preview?.version).toBe('0.2.1');
    const verified=await client.download(available.preview!.id);expect(verified.stage).toBe('verified');expect(open).not.toHaveBeenCalled();expect(confirm).not.toHaveBeenCalled();
    expect(await client.install(available.preview!.id,available.preview!.sha256)).toMatchObject({stage:'install-requested'});expect(open).toHaveBeenCalledOnce();expect(confirm).toHaveBeenCalledOnce();expect(verify.mock.calls.length).toBeGreaterThanOrEqual(3);
    expect(repo.requests.every(request=>!request.headers.cookie&&!request.headers.authorization)).toBe(true);expect(repo.requests.some(request=>request.path==='/metadata/root.json')).toBe(false);
    await expect(client.install(available.preview!.id,available.preview!.sha256)).rejects.toMatchObject({code:'OFE_UPDATE_STALE'});expect(open).toHaveBeenCalledOnce();
  });
  it('rejects altered installer bytes before native verification or opening',async()=>{
    const available=await client.check();repo.setBytes(Buffer.from('Synthetic tampered installer'));await expect(client.download(available.preview!.id)).rejects.toMatchObject({code:'OFE_UPDATE_VERIFY'});expect(verify).not.toHaveBeenCalled();expect(open).not.toHaveBeenCalled();
  });
  it('rejects missing timestamp signatures and signed expired timestamps without reset/fallback',async()=>{
    repo.overrides.set('/metadata/timestamp.json',{status:200,body:Buffer.from(JSON.stringify({...repo.repo.timestamp.toJSON(),signatures:[]}))});await expect(client.check()).rejects.toMatchObject({code:'OFE_UPDATE_VERIFY'});repo.overrides.clear();
    const expired=new Metadata(new Timestamp({version:2,specVersion:'1.0.31',expires:'2020-01-01T00:00:00Z',snapshotMeta:repo.repo.timestamp.signed.snapshotMeta}));for(const key of repo.keys.timestamp)expired.sign(data=>key.sign(data));repo.overrides.set('/metadata/timestamp.json',{status:200,body:Buffer.from(JSON.stringify(expired.toJSON()))});
    await expect(client.check()).rejects.toMatchObject({code:'OFE_UPDATE_VERIFY'});expect(open).not.toHaveBeenCalled();
  });
  it('persists trusted versions and rejects a signed metadata rollback or mixed snapshot',async()=>{
    repo.publish(2,'0.2.2');await client.check();repo.publish(1,'0.2.1');await expect(client.check()).rejects.toMatchObject({code:'OFE_UPDATE_VERIFY'});expect(JSON.parse(await readFile(join(base,'updates','metadata','timestamp.json'),'utf8')).signed.version).toBe(2);
  });
  it('follows sequential dual-authorized root rotation, including an expired intermediate root',async()=>{
    const roles2=updateRoles(),roles3=updateRoles(),second=createNativeUpdateRoot(roles2,repo.future(365),{version:2,previous:repo.root,previousSigners:repo.keys.root});
    const expired=new Metadata(new Root({version:2,specVersion:second.signed.specVersion,expires:'2020-01-01T00:00:00Z',keys:second.signed.keys,roles:second.signed.roles,consistentSnapshot:true}));for(const key of[...roles2.root,...repo.keys.root])expired.sign(data=>key.sign(data));
    const third=createNativeUpdateRoot(roles3,repo.future(365),{version:3,previous:expired,previousSigners:roles2.root});repo.roots.set(2,Buffer.from(JSON.stringify(expired.toJSON())));repo.roots.set(3,Buffer.from(JSON.stringify(third.toJSON())));repo.publish(3,'0.2.3',third,roles3);
    expect((await client.check()).preview?.version).toBe('0.2.3');expect(JSON.parse(await readFile(join(base,'updates','metadata','root.json'),'utf8')).signed.version).toBe(3);
  });
  it('never obtains a bootstrap from a mirror or silently reboots lost trusted state',async()=>{
    const wrong=new NativeUpdates(join(base,'bad'),{...repo.policy,bootstrapSha256:'0'.repeat(64)},repo.bootstrap,deps);await expect(wrong.check()).rejects.toMatchObject({code:'OFE_UPDATE_BOOTSTRAP'});
    await client.check();await rm(join(base,'updates','metadata','root.json'));const next=new NativeUpdates(join(base,'updates'),repo.policy,repo.bootstrap,deps);await expect(next.check()).rejects.toMatchObject({code:'OFE_UPDATE_TRUST_LOST'});
  });
  it('authenticates the running app before any mirror contact or bootstrap persistence',async()=>{
    const next=new NativeUpdates(join(base,'unauthenticated'),repo.policy,repo.bootstrap,{...deps,verifyCurrent:async()=>{throw new NativeError('OFE_UPDATE_APP_SIGNATURE','Synthetic running app identity rejected.');}});
    await expect(next.check()).rejects.toMatchObject({code:'OFE_UPDATE_APP_SIGNATURE'});expect(repo.requests).toEqual([]);expect(open).not.toHaveBeenCalled();
  });
  it.each([['EACCES','OFE_UPDATE_PERMISSIONS'],['EROFS','OFE_UPDATE_PERMISSIONS'],['ENOSPC','OFE_UPDATE_SPACE'],['EIO','OFE_UPDATE_STORAGE']])('reports actionable %s filesystem failures without presenting them as signature failures',async(code,expected)=>{
    const next=new NativeUpdates(join(base,'storage-failure'),repo.policy,repo.bootstrap,{...deps,verifyCurrent:async()=>{throw Object.assign(new Error('Synthetic filesystem failure'),{code});}});
    await expect(next.check()).rejects.toMatchObject({code:expected});
    expect(next.status().message).not.toContain('signature verification failed');expect(repo.requests).toEqual([]);
  });
  it('rejects mixed snapshot bytes and cancellation without opening an installer',async()=>{
    repo.overrides.set('/metadata/1.snapshot.json',{status:200,body:Buffer.from(JSON.stringify({...repo.repo.snapshot.toJSON(),signatures:[]}))});await expect(client.check()).rejects.toMatchObject({code:'OFE_UPDATE_VERIFY'});repo.overrides.clear();repo.setDelay(5000);
    const pending=client.check();await expect.poll(()=>repo.requests.length).toBeGreaterThan(1);client.cancel();await expect(pending).rejects.toMatchObject({code:'OFE_UPDATE_CANCELLED'});expect(open).not.toHaveBeenCalled();
  });
  it('rejects a backwards update clock without discarding trusted metadata',async()=>{
    await client.check();await writeFile(join(base,'updates','clock.json'),JSON.stringify({lastCheckedAt:new Date(Date.now()+86400_000).toISOString()}));await expect(client.check()).rejects.toMatchObject({code:'OFE_UPDATE_CLOCK'});expect(open).not.toHaveBeenCalled();
  });
  it('blocks a wrong native signer and consumes an uncertain OS outcome without retry',async()=>{
    const available=await client.check();verify.mockRejectedValueOnce(new NativeError('OFE_UPDATE_APP_SIGNATURE','Synthetic wrong signer.'));await expect(client.download(available.preview!.id)).rejects.toMatchObject({code:'OFE_UPDATE_APP_SIGNATURE'});expect(open).not.toHaveBeenCalled();
    await client.download(available.preview!.id);open.mockRejectedValueOnce(new Error('Synthetic uncertain OS handoff.'));await expect(client.install(available.preview!.id,available.preview!.sha256)).rejects.toMatchObject({code:'OFE_UPDATE_UNKNOWN'});expect(client.status().stage).toBe('unknown');
    await expect(client.install(available.preview!.id,available.preview!.sha256)).rejects.toMatchObject({code:'OFE_UPDATE_STALE'});expect(open).toHaveBeenCalledOnce();
  });
  it('does not open declined or stale approvals or downgrade an application release',async()=>{
    const available=await client.check();await client.download(available.preview!.id);confirm.mockResolvedValue(false);expect((await client.install(available.preview!.id,available.preview!.sha256)).stage).toBe('verified');expect(open).not.toHaveBeenCalled();
    repo.publish(2,'0.2.2');await expect(client.install(available.preview!.id,available.preview!.sha256)).rejects.toMatchObject({code:'OFE_UPDATE_STALE'});
    expect(compareNativeVersions('1.0.0','1.0.0-rc.1')).toBeGreaterThan(0);expect(compareNativeVersions('1.0.0-rc.2','1.0.0-rc.10')).toBeLessThan(0);
    expect(compareNativeVersions('1.0.0-rc-hotfix.2','1.0.0-rc-hotfix.10')).toBeLessThan(0);expect(compareNativeVersions('1.0.0+build-2','1.0.0+build-10')).toBe(0);
    expect(compareNativeVersions('1.0.0-rc.999999999999999999999','1.0.0-rc.1000000000000000000000')).toBeLessThan(0);expect(()=>compareNativeVersions('1.0.0-rc.01','1.0.0-rc.1')).toThrow();
  });
  it('authenticates real unsigned preview archive bytes, verifies embedded code and stages only after exact confirmation',async()=>{
    const installed=await fixtureInstalledApplication(join(base,'installed')),archive=await fixtureApplicationArchive(join(base,'release'));
    await repo.close();repo=await updateFixture({artifact:archive.bytes,archive:archive.layout,unsignedDevelopment:true});
    const verifyApplication=vi.fn().mockResolvedValue(undefined),launchInstallation=vi.fn().mockResolvedValue(undefined);
    const installation=new ApplicationInstallation({directory:join(base,'installation'),application:installed.root,platform:'darwin',version:'0.2.0',verify:verifyApplication,ensureUnused:async()=>{}});
    client=new NativeUpdates(join(base,'updates'),repo.policy,repo.bootstrap,{...deps,installation,launchInstallation,restartContext:()=>({profile:join(base,'client-profile'),origin:'http://127.0.0.1:4310',parentPid:process.pid,parentStartedAt:new Date().toISOString(),ownedPids:[process.pid]})});
    const available=await client.check();await client.download(available.preview!.id);
    expect(client.status().stage).toBe('verified');expect((await installation.status())?.state).toBe('prepared');
    expect(await readApplicationVersion(installed.root,'darwin')).toBe('0.2.0');expect(open).not.toHaveBeenCalled();expect(confirm).not.toHaveBeenCalled();
    expect((await client.install(available.preview!.id,available.preview!.sha256)).stage).toBe('restarting');
    expect((await installation.status())?.state).toBe('staged');expect(launchInstallation).toHaveBeenCalledOnce();expect(confirm).toHaveBeenCalledOnce();
    expect(repo.requests.every(request=>!request.headers.cookie&&!request.headers.authorization)).toBe(true);
    await expect(client.install(available.preview!.id,available.preview!.sha256)).rejects.toMatchObject({code:'OFE_UPDATE_STALE'});
  });
  it('rejects a TUF-authorized malicious archive without staging or invoking the OS',async()=>{
    const installed=await fixtureInstalledApplication(join(base,'installed')),archive=await fixtureApplicationArchive(join(base,'release'));
    const malicious=await fixtureZip([{path:'xx/escape',unsafeName:'../escape',content:'Synthetic malicious target'}]);
    await repo.close();repo=await updateFixture({artifact:malicious,archive:archive.layout,unsignedDevelopment:true});
    const installation=new ApplicationInstallation({directory:join(base,'installation'),application:installed.root,platform:'darwin',version:'0.2.0',verify:async()=>{},ensureUnused:async()=>{}});
    client=new NativeUpdates(join(base,'updates'),repo.policy,repo.bootstrap,{...deps,installation});
    const available=await client.check();await expect(client.download(available.preview!.id)).rejects.toMatchObject({code:'OFE_UPDATE_ARCHIVE'});
    expect(await readApplicationVersion(installed.root,'darwin')).toBe('0.2.0');expect(open).not.toHaveBeenCalled();
  });
});
