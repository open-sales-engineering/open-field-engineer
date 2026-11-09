import {z} from 'zod';
import {readFile,lstat,mkdir,copyFile,writeFile,mkdtemp,rm} from 'node:fs/promises';
import {constants} from 'node:fs';
import {join,basename} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {appVersionSchema,updatePolicySchema} from '@ofe/contracts/domain';
import {captureBuildSource} from './build-provenance.ts';
import {packageArtifactSchema} from './package-artifacts.ts';

export const releaseTargets=[
  {platform:'linux',arch:'x64',runner:'ubuntu-24.04'},
  {platform:'linux',arch:'arm64',runner:'ubuntu-24.04-arm'},
  {platform:'darwin',arch:'x64',runner:'macos-15-intel'},
  {platform:'darwin',arch:'arm64',runner:'macos-15'},
  {platform:'win32',arch:'x64',runner:'windows-2025'},
  {platform:'win32',arch:'arm64',runner:'windows-11-arm'},
]as const;
export const publicArtifactSchema=z.object({name:z.string().regex(/^open-field-engineer-[0-9A-Za-z.+-]+-(?:darwin|win32|linux)-(?:x64|arm64)\.(?:zip|dmg)$/),bytes:z.number().int().positive().max(536_870_912),sha256:z.string().regex(/^[a-f0-9]{64}$/)}).strict();
export const publicTargetSchema=z.object({
  platform:z.enum(['darwin','win32','linux']),arch:z.enum(['x64','arm64']),version:appVersionSchema,commit:z.string().regex(/^[a-f0-9]{40}$/),
  sourceDigest:z.string().regex(/^[a-f0-9]{64}$/),bootstrapSha256:z.string().regex(/^[a-f0-9]{64}$/),
  signing:z.object({osSigned:z.boolean(),notarized:z.boolean(),tufBootstrap:z.literal(true)}).strict(),artifacts:z.array(publicArtifactSchema).min(1).max(2),
}).strict();
export const publicReleaseSchema=z.object({
  format:z.literal('open-field-engineer-release'),schemaVersion:z.literal(1),version:appVersionSchema,tag:z.string(),commit:z.string().regex(/^[a-f0-9]{40}$/),
  repository:z.string(),runId:z.string().regex(/^[0-9]+$/),targets:z.array(publicTargetSchema).length(releaseTargets.length),
  updateAuthorization:z.literal('Artifact hashes provide integrity, not a trust root. Managed installation requires independently bootstrapped TUF authorization.'),
}).strict();
export type PublicRelease=z.infer<typeof publicReleaseSchema>;
export async function withReleaseVerificationDirectory<T>(prefix:string,action:(directory:string)=>Promise<T>){
  const directory=await mkdtemp(prefix),identity=await lstat(directory);let result:{ok:true;value:T}|{ok:false;error:unknown};
  try{result={ok:true,value:await action(directory)};}catch(error){result={ok:false,error};}
  try{const current=await lstat(directory);if(current.isSymbolicLink()||current.dev!==identity.dev||current.ino!==identity.ino)throw new Error('The owned release verification directory changed and was preserved.');await rm(directory,{recursive:true});}
  catch(error){result={ok:false,error:result.ok?error:new AggregateError([result.error,error],'Release verification and owned cleanup failed.',{cause:error})};}
  if(!result.ok)throw result.error;return result.value;
}
export async function fileDigest(file:string){
  const before=await lstat(file);if(before.isSymbolicLink()||!before.isFile()||before.nlink!==1||before.size<1||before.size>536_870_912)throw new Error('Release files must be nonempty bounded regular non-linked files.');
  const {createReadStream}=await import('node:fs'),hash=createHash('sha256');let bytes=0;
  for await(const part of createReadStream(file)){bytes+=part.length;if(bytes>before.size)throw new Error('Release bytes grew during verification.');hash.update(part);}
  const after=await lstat(file);if(bytes!==before.size||after.ino!==before.ino||after.dev!==before.dev||after.mtimeMs!==before.mtimeMs)throw new Error('Release bytes changed during verification.');
  return{bytes,sha256:hash.digest('hex')};
}
export async function exportReleaseTarget(root:string,manifestPath:string,policy:unknown,expected:{version:string;commit:string},destination:string){
  const source=await captureBuildSource(root),trust=updatePolicySchema.parse(policy);
  const manifest=z.object({state:z.literal('complete'),build:z.object({version:appVersionSchema,commit:z.string(),digest:z.string(),dirty:z.literal(false)}).passthrough(),artifacts:z.array(packageArtifactSchema).min(1)}).passthrough().parse(JSON.parse(await readFile(manifestPath,'utf8')));
  if(source.dirty||source.commit!==expected.commit||manifest.build.commit!==expected.commit||manifest.build.version!==expected.version||manifest.build.digest!==source.digest||trust.unsignedDevelopment||trust.platform!==process.platform||trust.arch!==process.arch||trust.delivery!=='archive')throw new Error('Publication requires the exact clean merged/tagged source, host and production archive policy.');
  const first=manifest.artifacts[0]!,signing=first.signing;
  if(!signing.tufBootstrap||trust.platform!=='linux'&&!signing.osSigned||trust.platform==='darwin'&&!signing.notarized)throw new Error('Required OS signature/notarization or publisher bootstrap is missing. No unsigned release fallback.');
  await mkdir(destination,{mode:0o700});
  const artifacts=[];
  for(const artifact of manifest.artifacts){
    if(artifact.build.buildId!==first.build.buildId||artifact.build.digest!==source.digest||artifact.build.version!==expected.version||artifact.kind!=='release-candidate'||JSON.stringify(artifact.signing)!==JSON.stringify(signing))throw new Error('Release artifacts have different source/version/signing identities.');
    const digest=await fileDigest(artifact.file);
    if(digest.sha256!==artifact.sha256||digest.bytes!==artifact.bytes)throw new Error('A packaged artifact changed before publication staging.');
    const record=publicArtifactSchema.parse({name:basename(artifact.file),...digest});
    const name=`open-field-engineer-${expected.version}-${trust.platform}-${trust.arch}`;
    if(![`${name}.zip`,...(trust.platform==='darwin'?[`${name}.dmg`]:[])].includes(record.name))throw new Error('A release artifact has a different platform/version name.');
    await copyFile(artifact.file,join(destination,record.name),constants.COPYFILE_EXCL);
    if((await fileDigest(join(destination,record.name))).sha256!==record.sha256)throw new Error('The publication copy changed.');
    artifacts.push(record);
  }
  const target=publicTargetSchema.parse({platform:trust.platform,arch:trust.arch,version:expected.version,commit:expected.commit,sourceDigest:source.digest,bootstrapSha256:trust.bootstrapSha256,signing,artifacts});
  await writeFile(join(destination,`release-${trust.platform}-${trust.arch}.json`),JSON.stringify(target,null,2)+'\n',{mode:0o600,flag:'wx'});
  return target;
}
export function validateReleaseTargets(targets:z.infer<typeof publicTargetSchema>[],version:string,commit:string){
  const expected=new Set(releaseTargets.map(value=>`${value.platform}-${value.arch}`));
  if(targets.length!==expected.size)throw new Error('A required native release target is missing.');
  for(const target of targets){
    const key=`${target.platform}-${target.arch}`;
    if(!expected.delete(key)||target.version!==version||target.commit!==commit||!target.signing.tufBootstrap||target.platform!=='linux'&&!target.signing.osSigned||target.platform==='darwin'&&!target.signing.notarized)throw new Error('A native target is duplicated, unsigned or belongs to another release/source.');
    const names=target.artifacts.map(value=>value.name),prefix=`open-field-engineer-${version}-${key}`;
    if(names.length!==(target.platform==='darwin'?2:1)||!names.includes(`${prefix}.zip`)||target.platform==='darwin'&&!names.includes(`${prefix}.dmg`))throw new Error('The release target does not contain its exact required archives/installers.');
  }
}
export function homebrewCask(manifest:PublicRelease,releaseUrl:string,publicRepository:boolean){
  if(!publicRepository)throw new Error('Homebrew preparation requires an explicitly public, accessible release. No tap was assigned or created.');
  validateReleaseTargets(manifest.targets,manifest.version,manifest.commit);
  const url=new URL(releaseUrl);
  if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash)throw new Error('Homebrew requires an approved public HTTPS release URL.');
  const target=(arch:'x64'|'arm64')=>manifest.targets.find(value=>value.platform==='darwin'&&value.arch===arch)!;
  const artifact=(arch:'x64'|'arm64')=>target(arch).artifacts.find(value=>value.name.endsWith('.dmg'))!;
  if(!(['x64','arm64']as const).every(value=>target(value)?.signing.notarized))throw new Error('Homebrew preparation requires both genuinely signed/notarized macOS DMGs.');
  const base=`${url.origin}${url.pathname.replace(/\/$/,'')}`;
  return`cask "open-field-engineer" do\n  version "${manifest.version}"\n  on_arm do\n    sha256 "${artifact('arm64').sha256}"\n    url "${base}/${artifact('arm64').name}"\n  end\n  on_intel do\n    sha256 "${artifact('x64').sha256}"\n    url "${base}/${artifact('x64').name}"\n  end\n  name "Open Field Engineer"\n  desc "Provider-neutral field engineering workbench"\n  homepage "https://${manifest.repository}"\n  app "Open Field Engineer.app"\nend\n`;
}
export async function verifyPublishedRelease(input:{repository:string;host:string;version:string;tag:string;commit:string;run?:(args:string[])=>string}){
  const repo=`${input.host}/${input.repository}`;
  const gh=input.run??((args:string[])=>execFileSync('gh',args,{encoding:'utf8',stdio:['ignore','pipe','pipe'],maxBuffer:4_194_304}));
  return withReleaseVerificationDirectory(join(tmpdir(),'ofe-release-verification-'),async temporary=>{
    const release=z.object({draft:z.literal(false),tag_name:z.literal(input.tag),assets:z.array(z.object({name:z.string(),size:z.number().int().positive(),browser_download_url:z.url()}))}).passthrough().parse(JSON.parse(gh(['api','--hostname',input.host,`repos/${input.repository}/releases/tags/${encodeURIComponent(input.tag)}`])));
    gh(['release','download',input.tag,'--repo',repo,'--pattern','release-manifest.json','--dir',temporary]);
    const manifest=publicReleaseSchema.parse(JSON.parse(await readFile(join(temporary,'release-manifest.json'),'utf8')));
    if(manifest.version!==input.version||manifest.tag!==input.tag||manifest.commit!==input.commit||manifest.repository!==repo)throw new Error('Published release source/tag/version identity differs from the exact merged candidate.');
    validateReleaseTargets(manifest.targets,input.version,input.commit);
    for(const artifact of manifest.targets.flatMap(value=>value.artifacts)){
      const asset=release.assets.find(value=>value.name===artifact.name);
      if(!asset||asset.size!==artifact.bytes)throw new Error(`Missing or wrong-size published asset: ${artifact.name}.`);
      gh(['release','download',input.tag,'--repo',repo,'--pattern',artifact.name,'--dir',temporary]);
      const actual=await fileDigest(join(temporary,artifact.name));if(actual.sha256!==artifact.sha256||actual.bytes!==artifact.bytes)throw new Error(`Published bytes do not match the exact release manifest: ${artifact.name}.`);
    }
    return manifest;
  });
}
