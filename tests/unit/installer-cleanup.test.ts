import {afterEach,beforeEach,describe,expect,it} from 'vitest';
import {mkdtemp,realpath,rm,writeFile,lstat,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {recordPackageArtifact,type InstallerOwnerFacts} from '../../scripts/lib/package-artifacts';
import {cleanGeneratedInstallers} from '../../scripts/lib/installer-cleanup';
import {withPackagingLease,nativeNumericVersion} from '../../scripts/lib/build-provenance';
describe('provenance-scoped installer cleanup under producer exclusion',()=>{
  let base:string,facts:InstallerOwnerFacts;
  beforeEach(async()=>{base=await realpath(await mkdtemp(join(tmpdir(),'ofe-installer-cleanup-')));facts={fresh:true,known:true,clean:true,inactive:true,ahead:0,sourceContained:true,exclusive:true};});
  afterEach(async()=>{await rm(base,{recursive:true,force:true});});
  async function artifact(name='old.dmg',options:{dirty?:boolean;release?:boolean}={}){
    const file=join(base,name);await writeFile(file,'Synthetic disposable installer bytes');
    const source={repository:'github.example.test/fictional/workbench',worktree:base,branch:'synthetic',commit:'a'.repeat(40),digest:'b'.repeat(64),dirty:options.dirty??false};
    const build={format:'open-field-engineer-build' as const,schemaVersion:1 as const,buildId:randomUUID(),version:'0.3.0',commit:source.commit,digest:source.digest,dirty:source.dirty,repository:source.repository,platform:'darwin' as const,arch:'arm64' as const,createdAt:new Date().toISOString()};
    await recordPackageArtifact(file,{build,source,kind:options.release?'release-candidate':'development',signing:{osSigned:false,notarized:false,tufBootstrap:false}});return file;
  }
  it('removes exact clean inactive behind/equal owned artifacts and paired sidecars, preserving manual/published/current files',async()=>{
    const old=await artifact(),current=await artifact('current.dmg'),published=await artifact('retained.zip',{release:true}),manual=join(base,'manual.dmg');await writeFile(manual,'Synthetic manual installer');
    const result=await cleanGeneratedInstallers(base,{facts:async()=>facts,inUse:async()=>false},{apply:true,preserve:new Set([current])});
    expect(result.find(value=>value.file===old)?.state).toBe('removed');await expect(lstat(old)).rejects.toMatchObject({code:'ENOENT'});await expect(lstat(`${old}.provenance.json`)).rejects.toMatchObject({code:'ENOENT'});
    for(const file of[current,published,manual])expect((await lstat(file)).isFile()).toBe(true);
  });
  it.each([{fresh:false},{known:false},{clean:false},{inactive:false},{ahead:1},{ahead:3},{sourceContained:false},{exclusive:false}])('preserves exact bytes for protected/unverified owner state %j',async changes=>{
    const file=await artifact();Object.assign(facts,changes);
    expect((await cleanGeneratedInstallers(base,{facts:async()=>facts,inUse:async()=>false},{apply:true}))[0]?.state).toBe('preserved');expect(await readFile(file,'utf8')).toBe('Synthetic disposable installer bytes');
  });
  it('preserves dirty builds, changed/manual bytes, mounted/in-use files and an advancing owner',async()=>{
    const dirty=await artifact('dirty.dmg',{dirty:true}),changed=await artifact('changed.dmg');await writeFile(changed,'Synthetic manual change');
    const used=await artifact('used.dmg'),advancing=await artifact('advancing.dmg');let reads=0;
    const result=await cleanGeneratedInstallers(base,{facts:async value=>({...facts,ahead:value.file===advancing&&++reads>1?1:0}),inUse:async file=>file===used},{apply:true});
    for(const file of[dirty,changed,used,advancing]){expect(result.find(value=>value.file===file)?.state).toBe('preserved');expect((await lstat(file)).isFile()).toBe(true);}
  });
  it('coordinates actual build/packager/cleaner ownership and releases only its own lock',async()=>{
    await withPackagingLease(base,async()=>{await expect(withPackagingLease(base,async()=>{})).rejects.toThrow(/active\/unverifiable/);});
    await expect(lstat(join(base,'.ofe-local','package-operation.lock'))).rejects.toMatchObject({code:'ENOENT'});
    await expect(withPackagingLease(base,async()=>{throw new Error('Synthetic original build failure');})).rejects.toThrow('Synthetic original build failure');
  });
  it('retains full SemVer while checking independent native numeric constraints',()=>{
    expect(nativeNumericVersion('1.2.4-rc.2+build.007','darwin')).toBe('1.2.4');
    expect(()=>nativeNumericVersion('1.2.65536','win32')).toThrow(/not truncated/);
  });
});
