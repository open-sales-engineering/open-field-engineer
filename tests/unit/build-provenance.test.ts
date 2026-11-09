import {afterEach,beforeEach,describe,expect,it} from 'vitest';
import {mkdtemp,mkdir,writeFile,rm,chmod} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {execFileSync} from 'node:child_process';
import {captureBuildSource,readSynchronizedVersions,inspectNativeExecutable,readFreshBuild} from '../../scripts/lib/build-provenance';
import {randomUUID} from 'node:crypto';

describe('fresh build source identity and native package inspection',()=>{
  let base:string;
  const git=(...args:string[])=>execFileSync('git',['--no-pager',...args],{cwd:base,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
  beforeEach(async()=>{
    base=await mkdtemp(join(tmpdir(),'ofe-build-provenance-'));git('init','--quiet','-b','main');
    git('config','user.name','Synthetic build fixture');git('config','user.email','build-fixture@example.test');
    git('remote','add','origin','git@example.test:synthetic/project.git');
    await mkdir(join(base,'apps','desktop'),{recursive:true});await mkdir(join(base,'apps','web'),{recursive:true});
    for(const file of['package.json','apps/desktop/package.json','apps/web/package.json'])await writeFile(join(base,file),JSON.stringify({name:file==='package.json'?'synthetic-project':file.includes('desktop')?'@ofe/desktop':'@ofe/web',version:'0.2.0',private:true}));
    await writeFile(join(base,'package-lock.json'),JSON.stringify({name:'synthetic-project',version:'0.2.0',lockfileVersion:3,packages:{'':{version:'0.2.0'},'apps/desktop':{version:'0.2.0'},'apps/web':{version:'0.2.0'}}}));
    await writeFile(join(base,'.gitignore'),'node_modules/\nrelease/\n.env*\n**/dist/\n');
    await writeFile(join(base,'apps/desktop/main.ts'),'export const fixture=true;\n');
    git('add','.');git('-c','commit.gpgsign=false','commit','--no-gpg-sign','--quiet','-m','Synthetic fixture baseline');
  });
  afterEach(async()=>{await rm(base,{recursive:true,force:true});});
  it('pins real source content, executable modes and relevant untracked inputs without embedding private files',async()=>{
    const clean=await captureBuildSource(base);expect(clean.dirty).toBe(false);expect(clean.commit).toMatch(/^[a-f0-9]{40}$/);expect(clean.repository).toBe('example.test/synthetic/project');
    await writeFile(join(base,'.env.production.local'),'SYNTHETIC_PRIVATE_INPUT=never-bundle\n');expect((await captureBuildSource(base)).digest).toBe(clean.digest);
    await writeFile(join(base,'apps/desktop/future.ts'),'export const syntheticFuture=true;\n');
    const dirty=await captureBuildSource(base);expect(dirty.dirty).toBe(true);expect(dirty.digest).not.toBe(clean.digest);
    git('add','apps/desktop/future.ts');git('-c','commit.gpgsign=false','commit','--no-gpg-sign','--quiet','-m','Synthetic future input');
    const committed=await captureBuildSource(base);expect(committed.dirty).toBe(false);expect(committed.digest).toBe(dirty.digest);expect(committed.commit).not.toBe(clean.commit);
    if(process.platform!=='win32'){await chmod(join(base,'apps/desktop/main.ts'),0o755);expect((await captureBuildSource(base)).digest).not.toBe(committed.digest);}
  });
  it('rejects mismatched workspace or lockfile versions instead of packaging an ambiguous version',async()=>{
    expect((await readSynchronizedVersions(base)).version).toBe('0.2.0');
    await writeFile(join(base,'apps/desktop/package.json'),JSON.stringify({name:'@ofe/desktop',version:'0.3.0',private:true}));
    await expect(readSynchronizedVersions(base)).rejects.toThrow(/version/i);
  });
  it('refuses stale compiled outputs when actual source inputs changed after a build',async()=>{
    const source=await captureBuildSource(base);await mkdir(join(base,'apps/desktop/dist'));
    await writeFile(join(base,'apps/desktop/dist/build-info.json'),JSON.stringify({format:'open-field-engineer-build',schemaVersion:1,buildId:randomUUID(),version:'0.2.0',commit:source.commit,digest:source.digest,dirty:false,repository:source.repository,platform:process.platform,arch:process.arch,createdAt:new Date().toISOString()}));
    expect((await readFreshBuild(base)).build.digest).toBe(source.digest);
    await writeFile(join(base,'apps/desktop/main.ts'),'export const changedSyntheticInput=true;\n');
    await expect(readFreshBuild(base)).rejects.toThrow(/stale/);
  });
  it.each([
    ['darwin','arm64',0x0100000c],['darwin','x64',0x01000007],
    ['linux','arm64',183],['linux','x64',62],['win32','arm64',0xaa64],['win32','x64',0x8664],
  ]as const)('checks actual %s/%s executable header bytes',async(platform,arch,machine)=>{
    const bytes=Buffer.alloc(256);
    if(platform==='darwin'){bytes.writeUInt32LE(0xfeedfacf,0);bytes.writeUInt32LE(machine,4);}
    else if(platform==='linux'){bytes.set([0x7f,0x45,0x4c,0x46,2,1],0);bytes.writeUInt16LE(machine,18);}
    else{bytes.write('MZ',0);bytes.writeUInt32LE(128,0x3c);bytes.write('PE\0\0',128);bytes.writeUInt16LE(machine,132);}
    const file=join(base,'synthetic-executable');await writeFile(file,bytes);
    expect(await inspectNativeExecutable(file,platform,arch)).toEqual({platform,arch});
    await expect(inspectNativeExecutable(file,platform,arch==='arm64'?'x64':'arm64')).rejects.toThrow(/architecture/i);
  });
});
