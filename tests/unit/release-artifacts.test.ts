import {describe,expect,it} from 'vitest';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {publicReleaseSchema,releaseTargets,validateReleaseTargets,verifyPublishedRelease,homebrewCask} from '../../scripts/lib/release-artifacts';
import {validateCIRevision} from '../../scripts/ci-revision';
const commit='a'.repeat(40),version='0.3.0',tag='v0.3.0',repository='github.example.test/fictional/workbench';
function fixture(){
  const files=new Map<string,Buffer>();
  const targets=releaseTargets.map(value=>{
    const artifacts=['zip',...(value.platform==='darwin'?['dmg']:[])].map(extension=>{
      const name=`open-field-engineer-${version}-${value.platform}-${value.arch}.${extension}`,bytes=Buffer.from(`Synthetic verified ${value.platform}/${value.arch}/${extension} release`);
      files.set(name,bytes);return{name,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};
    });
    return{platform:value.platform,arch:value.arch,version,commit,sourceDigest:'b'.repeat(64),bootstrapSha256:'c'.repeat(64),signing:{osSigned:value.platform!=='linux',notarized:value.platform==='darwin',tufBootstrap:true},artifacts};
  });
  const manifest=publicReleaseSchema.parse({format:'open-field-engineer-release',schemaVersion:1,version,tag,commit,repository,runId:'123',targets,updateAuthorization:'Artifact hashes provide integrity, not a trust root. Managed installation requires independently bootstrapped TUF authorization.'});
  files.set('release-manifest.json',Buffer.from(JSON.stringify(manifest)));
  const assets=targets.flatMap(target=>target.artifacts).map(value=>({name:value.name,size:value.bytes,browser_download_url:`https://github.example.test/fictional/workbench/releases/download/${tag}/${value.name}`}));
  const run=(args:string[])=>{
    if(args[0]==='api')return JSON.stringify({draft:false,tag_name:tag,assets});
    const file=args[args.indexOf('--pattern')+1]!,directory=args[args.indexOf('--dir')+1]!;
    if(!files.has(file))throw new Error('Synthetic final asset is missing.');
    writeFileSync(join(directory,file),files.get(file)!);return'';
  };
  return{manifest,files,assets,run};
}
describe('same-source release output and final publication verification',()=>{
  it('requires all six exact platform/architecture artifacts and truthful native signing',()=>{
    const {manifest}=fixture();expect(()=>validateReleaseTargets(manifest.targets,version,commit)).not.toThrow();
    expect(()=>validateReleaseTargets(manifest.targets.slice(1),version,commit)).toThrow(/missing/);
    manifest.targets.find(value=>value.platform==='darwin')!.signing.notarized=false;
    expect(()=>validateReleaseTargets(manifest.targets,version,commit)).toThrow(/unsigned/);
  });
  it('downloads and verifies every final artifact, not just a successful CI conclusion',async()=>{
    const value=fixture();expect(await verifyPublishedRelease({repository:'fictional/workbench',host:'github.example.test',version,tag,commit,run:value.run})).toEqual(value.manifest);
  });
  it('rejects missing/wrong-sized publication and corrupted final bytes',async()=>{
    const missing=fixture();missing.assets.pop();
    await expect(verifyPublishedRelease({repository:'fictional/workbench',host:'github.example.test',version,tag,commit,run:missing.run})).rejects.toThrow(/Missing|wrong-size/);
    const corrupt=fixture(),name=corrupt.assets[0]!.name;corrupt.files.set(name,Buffer.from('Synthetic corrupt publication'));
    await expect(verifyPublishedRelease({repository:'fictional/workbench',host:'github.example.test',version,tag,commit,run:corrupt.run})).rejects.toThrow(/Published bytes/);
  });
  it('prepares only verified public signed/notarized cask metadata without assigning a tap',()=>{
    const {manifest}=fixture();expect(()=>homebrewCask(manifest,`https://github.example.test/fictional/workbench/releases/download/${tag}`,false)).toThrow(/public/);
    const cask=homebrewCask(manifest,`https://github.example.test/fictional/workbench/releases/download/${tag}`,true);
    expect(cask).toContain('on_arm');expect(cask).toContain('on_intel');expect(cask).not.toContain('xattr');expect(cask).not.toContain('tap ');
  });
});
describe('strict private PR-aware manual CI identity',()=>{
  const pull={number:6,state:'open',head:{sha:commit,repo:{full_name:'fictional/workbench'}},base:{repo:{full_name:'fictional/workbench'}}};
  const input={event:'workflow_dispatch',repository:'fictional/workbench',sha:commit,checkout:commit,number:'6',expected:commit,pull};
  it('reports the exact current head only when checkout, selected ref and live same-repository PR agree',()=>expect(validateCIRevision(input).sha).toBe(commit));
  it('rejects old/new heads, missing paired inputs, cross-repository sources and closed PRs',()=>{
    for(const value of[{...input,expected:'d'.repeat(40)},{...input,number:''},{...input,pull:{...pull,state:'closed'}},{...input,pull:{...pull,head:{...pull.head,repo:{full_name:'fictional/fork'}}}}])expect(()=>validateCIRevision(value)).toThrow(/OFE_CI_REVISION/);
  });
  it('preserves ordinary event and explicit non-PR manual validation without pretending it validates a PR',()=>{
    expect(validateCIRevision({...input,event:'merge_group'}).claim).toBe('event revision');
    expect(validateCIRevision({...input,number:'',expected:''}).claim).toContain('not a PR');
  });
});
