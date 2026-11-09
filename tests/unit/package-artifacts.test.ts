import {afterEach,beforeEach,describe,expect,it} from 'vitest';
import {mkdtemp,rm,writeFile,readFile,chmod,lstat} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {createApplicationZip,recordPackageArtifact,classifyInstallerOwner,normalizePackagePermissions} from '../../scripts/lib/package-artifacts';
import {fixtureInstalledApplication} from '../support/application-archive';
import {extractApplicationArchive,readApplicationVersion,hashApplicationTree} from '../../packages/platform/src/application-archive';
import {nativeArchiveLayout} from '@ofe/contracts/domain';

describe('owned native archives, provenance and conservative installer cleanup',()=>{
  let base:string;
  beforeEach(async()=>{base=await mkdtemp(join(tmpdir(),'ofe-package-artifacts-'));});
  afterEach(async()=>{await rm(base,{recursive:true,force:true});});
  it('creates a real portable archive through the existing ZIP library and verifies an isolated install',async()=>{
    const installed=await fixtureInstalledApplication(base),file=join(base,'current.zip');
    await createApplicationZip(installed.root,file,'darwin');
    const extracted=await extractApplicationArchive(file,base,nativeArchiveLayout('darwin'));
    expect(await readApplicationVersion(extracted.application,'darwin')).toBe('0.2.0');
    await expect(createApplicationZip(installed.root,file,'darwin')).rejects.toThrow();
    expect(await readApplicationVersion(installed.root,'darwin')).toBe('0.2.0');
  });
  it('records nonempty exact bytes and actual owner/source identity in an atomic non-overwriting sidecar',async()=>{
    const file=join(base,'synthetic-development.dmg');await writeFile(file,'Synthetic DMG fixture, not an actual disk image.');
    const source={commit:'a'.repeat(40),digest:'b'.repeat(64),dirty:false,repository:'example.test/synthetic/project',branch:'fixture-owner',worktree:base};
    const build={format:'open-field-engineer-build' as const,schemaVersion:1 as const,buildId:randomUUID(),version:'0.2.0',commit:source.commit,digest:source.digest,dirty:false,repository:source.repository,platform:'darwin' as const,arch:'arm64' as const,createdAt:new Date().toISOString()};
    const record=await recordPackageArtifact(file,{build,source,kind:'development',signing:{osSigned:false,notarized:false,tufBootstrap:false},sessionId:randomUUID()});
    expect(record.sha256).toMatch(/^[a-f0-9]{64}$/);expect(record.bytes).toBe((await readFile(file)).length);
    expect(record.owner.worktree).toBe(base);expect(record.owner.branch).toBe('fixture-owner');expect(record.development).toBe(true);
    const sidecar=await readFile(`${file}.provenance.json`,'utf8');
    await expect(recordPackageArtifact(file,{build,source,kind:'development',signing:{osSigned:false,notarized:false,tufBootstrap:false}})).rejects.toThrow();
    expect(await readFile(`${file}.provenance.json`,'utf8')).toBe(sidecar);
  });
  it.skipIf(process.platform==='win32')('hardens group-writable Linux vendor modes before signing so exact safe extraction preserves the tree',async()=>{
    const installed=await fixtureInstalledApplication(base,'linux'),resources=join(installed.root,'resources'),executable=join(installed.root,installed.layout.executable);
    await chmod(resources,0o775);await chmod(join(resources,'app.asar'),0o664);await chmod(executable,0o775);
    await normalizePackagePermissions(installed.root);
    expect((await lstat(resources)).mode&0o777).toBe(0o755);expect((await lstat(join(resources,'app.asar'))).mode&0o777).toBe(0o644);expect((await lstat(executable)).mode&0o777).toBe(0o755);
    const file=join(base,'normalized-linux.zip');await createApplicationZip(installed.root,file,'linux');
    const extracted=await extractApplicationArchive(file,base,nativeArchiveLayout('linux'));
    expect((await hashApplicationTree(extracted.application)).sha256).toBe((await hashApplicationTree(installed.root)).sha256);
  });
  it.each([
    [{fresh:true,known:true,clean:true,inactive:true,ahead:0,sourceContained:true,exclusive:true},true],
    [{fresh:true,known:true,clean:true,inactive:true,ahead:4,sourceContained:true,exclusive:true},false],
    [{fresh:false,known:true,clean:true,inactive:true,ahead:0,sourceContained:true,exclusive:true},false],
    [{fresh:true,known:true,clean:false,inactive:true,ahead:0,sourceContained:true,exclusive:true},false],
    [{fresh:true,known:true,clean:true,inactive:false,ahead:0,sourceContained:true,exclusive:true},false],
    [{fresh:true,known:false,clean:true,inactive:true,ahead:0,sourceContained:true,exclusive:true},false],
    [{fresh:true,known:true,clean:true,inactive:true,ahead:0,sourceContained:false,exclusive:true},false],
    [{fresh:true,known:true,clean:true,inactive:true,ahead:0,sourceContained:true,exclusive:false},false],
  ]as const)('protects ahead/dirty/active/unknown owners and requires fresh containment plus producer exclusion', (facts,eligible)=>{
    expect(classifyInstallerOwner(facts).eligible).toBe(eligible);
  });
});
