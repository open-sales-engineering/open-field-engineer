import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {lstat,readFile,readlink,realpath,readdir,open,mkdir,unlink} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {z} from 'zod';
import {appVersionSchema as nativeVersionSchema,versionParts} from '../../packages/contracts/src/version.ts';

export const buildInfoSchema=z.object({
  format:z.literal('open-field-engineer-build'),schemaVersion:z.literal(1),buildId:z.uuid(),
  version:nativeVersionSchema,commit:z.string().regex(/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/),digest:z.string().regex(/^[a-f0-9]{64}$/),
  dirty:z.boolean(),repository:z.string().min(1),platform:z.enum(['darwin','win32','linux']),arch:z.enum(['arm64','x64']),
  createdAt:z.iso.datetime(),
}).strict();
export type BuildInfo=z.infer<typeof buildInfoSchema>;
export function nativeNumericVersion(version:string,platform:'darwin'|'win32'|'linux'){
  const parts=versionParts(version).core;
  if(platform==='win32'&&parts.some(value=>value>65535n))throw new Error('Windows numeric file-version components must fit 0..65535. The full chosen SemVer was not truncated or replaced.');
  return parts.map(value=>value.toString()).join('.');
}
export async function withPackagingLease<T>(directory:string,action:()=>Promise<T>){
  const root=await realpath(directory),base=join(root,'.ofe-local');await mkdir(base,{recursive:true,mode:0o700});
  const info=await lstat(base);if(info.isSymbolicLink()||!info.isDirectory()||process.platform!=='win32'&&(info.uid!==process.getuid?.()||(info.mode&0o077)!==0))throw new Error('Build/package coordination requires its private real repository-local directory.');
  const path=join(base,'package-operation.lock');let handle;
  try{handle=await open(path,'wx',0o600);}
  catch(error){
    if(!error||typeof error!=='object'||!('code'in error)||error.code!=='EEXIST')throw error;
    const before=await lstat(path);
    if(!before.isFile()||before.isSymbolicLink()||before.nlink!==1||before.size>8192||process.platform!=='win32'&&(before.uid!==process.getuid?.()||(before.mode&0o077)!==0))throw new Error('An unknown package-operation lock was preserved.',{cause:error});
    const owner=z.object({pid:z.number().int().positive(),root:z.literal(root),startedAt:z.iso.datetime()}).strict().parse(JSON.parse(await readFile(path,'utf8')));
    let dead=false;try{process.kill(owner.pid,0);}catch(error){dead=Boolean(error&&typeof error==='object'&&'code'in error&&error.code==='ESRCH');}
    if(!dead)throw new Error('Another active/unverifiable build, packager or installer cleaner owns this checkout.',{cause:error});
    const current=await lstat(path);if(current.dev!==before.dev||current.ino!==before.ino)throw new Error('The package-operation lock changed and was preserved.',{cause:error});
    await unlink(path);handle=await open(path,'wx',0o600);
  }
  const identity=await handle.stat();let result:{ok:true;value:T}|{ok:false;error:unknown};
  try{await handle.writeFile(JSON.stringify({pid:process.pid,root,startedAt:new Date(performance.timeOrigin).toISOString()}));await handle.sync();result={ok:true,value:await action()};}
  catch(error){result={ok:false,error};}
  try{await handle.close();const current=await lstat(path);if(current.dev!==identity.dev||current.ino!==identity.ino)throw new Error('The owned package-operation lock changed before release.');await unlink(path);}
  catch(error){result={ok:false,error:result.ok?error:new AggregateError([result.error,error],'Package operation and lease cleanup failed.',{cause:error})};}
  if(!result.ok)throw result.error;return result.value;
}
function git(directory:string,args:string[]){
  return execFileSync('git',['--no-pager',...args],{cwd:directory,encoding:'utf8',maxBuffer:16_777_216,stdio:['ignore','pipe','pipe']});
}
function repositoryIdentity(remote:string){
  const scp=/^(?:[^@\s]+@)?([^:/\s]+):([^?#\s]+)$/.exec(remote);
  const url=URL.parse(remote),host=!remote.includes('://')&&scp?scp[1]:url?.host,path=(!remote.includes('://')&&scp?scp[2]:url?.pathname)?.replace(/^\/|\/$/g,'').replace(/\.git$/,'');
  if(!host||!path||!/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(path))throw new Error('Build provenance requires a known canonical origin repository. Credentials/unknown URLs were not recorded.');
  return`${host}/${path}`;
}
const relevant=(path:string)=>/^(?:apps|packages|scripts|script|tests|docs|patches|\.github)\//.test(path)||/^[^/]+\.(?:json|ts|mjs|yaml|yml)$/.test(path)||/^(?:LICENSE|README\.md|AGENTS\.md|CONTRIBUTING\.md|CODE_OF_CONDUCT\.md|SECURITY\.md|ACCESSIBILITY\.md|SUPPORT\.md|Dockerfile|\.gitignore|\.dockerignore)$/.test(path);
export async function captureBuildSource(directory:string){
  const root=await realpath(directory),tracked=git(root,['ls-files','--cached','-z']).split('\0').filter(Boolean),untracked=git(root,['ls-files','--others','--exclude-standard','-z']).split('\0').filter(path=>path&&relevant(path));
  const paths=Array.from(new Set([...tracked,...untracked])).toSorted(),changed=git(root,['diff','--name-only','-z','HEAD']).split('\0').filter(Boolean);
  if(paths.length>100_000)throw new Error('Build source inventory exceeds its explicit safety budget.');
  const hash=createHash('sha256');let bytes=0;
  for(const path of paths){
    if(path.startsWith('/')||path.split('/').includes('..'))throw new Error('A source path escaped the repository.');
    const file=join(root,path);let info;
    try{info=await lstat(file);}catch(error){if(error&&typeof error==='object'&&'code'in error&&error.code==='ENOENT'){hash.update(JSON.stringify([path,'deleted'])+'\n');continue;}throw error;}
    if(info.isSymbolicLink()){hash.update(JSON.stringify([path,'link',await readlink(file)])+'\n');continue;}
    if(!info.isFile()||info.size>1_073_741_824||(bytes+=info.size)>2_147_483_648)throw new Error('Build source includes an unsupported or oversized input.');
    hash.update(JSON.stringify([path,process.platform==='win32'?0:info.mode&0o111,info.size])+'\n');
    let length=0;
    for await(const chunk of createReadStream(file)){length+=chunk.length;if(length>info.size)throw new Error('Build source grew while capturing provenance.');hash.update(chunk);}
    const after=await lstat(file);
    if(length!==info.size||after.dev!==info.dev||after.ino!==info.ino||after.size!==info.size||after.mtimeMs!==info.mtimeMs)throw new Error('Build source changed while capturing provenance. Rebuild the stable source snapshot.');
  }
  let branch:string|null;
  try{branch=git(root,['symbolic-ref','-q','--short','HEAD']).trim();}
  catch(error){if(error&&typeof error==='object'&&'status'in error&&error.status===1)branch=null;else throw error;}
  return{commit:git(root,['rev-parse','HEAD']).trim(),digest:hash.digest('hex'),dirty:changed.length>0||untracked.length>0,repository:repositoryIdentity(git(root,['remote','get-url','origin']).trim()),branch,worktree:root};
}
export async function versionFiles(directory:string){
  const files=['package.json'];
  for(const category of['apps','packages']){
    let entries;try{entries=await readdir(join(directory,category),{withFileTypes:true});}catch(error){if(error&&typeof error==='object'&&'code'in error&&error.code==='ENOENT')continue;throw error;}
    for(const entry of entries.toSorted((a,b)=>a.name.localeCompare(b.name))){
      if(!entry.isDirectory())continue;
      const path=join(category,entry.name,'package.json');
      try{const info=await lstat(join(directory,path));if(info.isSymbolicLink()||!info.isFile())throw new Error('Version manifests must be regular local files.');files.push(path);}
      catch(error){if(error&&typeof error==='object'&&'code'in error&&error.code==='ENOENT')continue;throw error;}
    }
  }
  return[...files,'package-lock.json'];
}
export async function readSynchronizedVersions(directory:string){
  const files=await versionFiles(directory),manifest=z.object({version:nativeVersionSchema}).passthrough(),versions=new Map<string,string>();
  for(const path of files.filter(path=>path!=='package-lock.json')){
    const info=await lstat(join(directory,path));if(info.size>1_048_576)throw new Error('A version manifest exceeds its bounded size.');
    versions.set(path,manifest.parse(JSON.parse(await readFile(join(directory,path),'utf8'))).version);
  }
  const version=versions.get('package.json')!;
  if(Array.from(versions.values()).some(value=>value!==version))throw new Error('Workspace versions are not synchronized. Stage one version across every manifest before building.');
  const lock=z.object({version:nativeVersionSchema,lockfileVersion:z.literal(3),packages:z.record(z.string(),z.object({version:z.string().optional()}).passthrough())}).passthrough().parse(JSON.parse(await readFile(join(directory,'package-lock.json'),'utf8')));
  if(lock.version!==version||lock.packages['']?.version!==version)throw new Error('Root manifest and lockfile versions differ.');
  for(const[path,value]of versions)if(path!=='package.json'&&lock.packages[path.slice(0,-'/package.json'.length)]?.version!==value)throw new Error('A workspace manifest and lockfile version differ.');
  return{version,files};
}
export async function inspectNativeExecutable(file:string,platform:'darwin'|'win32'|'linux',arch:'arm64'|'x64'){
  const info=await lstat(file);if(info.isSymbolicLink()||!info.isFile()||info.size<64)throw new Error('The native executable is missing or not a bounded regular binary.');
  const handle=await open(file,'r'),header=Buffer.alloc(64);let machine:number|undefined;
  try{
    const read=await handle.read(header,0,header.length,0);if(read.bytesRead!==header.length)throw new Error('The executable header is incomplete.');
    if(platform==='darwin'&&header.readUInt32LE(0)===0xfeedfacf)machine=header.readUInt32LE(4);
    else if(platform==='linux'&&header.subarray(0,4).equals(Buffer.from([0x7f,0x45,0x4c,0x46]))&&header[4]===2)machine=header[5]===1?header.readUInt16LE(18):header[5]===2?header.readUInt16BE(18):undefined;
    else if(platform==='win32'&&header.toString('ascii',0,2)==='MZ'){
      const offset=header.readUInt32LE(0x3c),pe=Buffer.alloc(6);
      if(offset>1_048_576||offset+pe.length>info.size)throw new Error('The PE executable header offset exceeds its bounded file.');
      const read=await handle.read(pe,0,pe.length,offset);if(read.bytesRead===pe.length&&pe.toString('ascii',0,4)==='PE\0\0')machine=pe.readUInt16LE(4);
    }
  }finally{await handle.close();}
  const expected=platform==='darwin'?arch==='arm64'?0x0100000c:0x01000007:platform==='linux'?arch==='arm64'?183:62:arch==='arm64'?0xaa64:0x8664;
  if(machine!==expected)throw new Error(`The actual native executable architecture does not match ${platform}/${arch}.`);
  return{platform,arch};
}
export async function readFreshBuild(directory:string){
  const source=await captureBuildSource(directory),versions=await readSynchronizedVersions(directory),info=await lstat(resolve(directory,'apps/desktop/dist/build-info.json'));
  if(!info.isFile()||info.isSymbolicLink()||info.size>65536)throw new Error('Build provenance is missing or invalid. Run npm run build before packaging.');
  const build=buildInfoSchema.parse(JSON.parse(await readFile(resolve(directory,'apps/desktop/dist/build-info.json'),'utf8')));
  if(build.digest!==source.digest||build.version!==versions.version||build.platform!==process.platform||build.arch!==process.arch)throw new Error('Built client outputs are stale or belong to another version/platform. Run npm run build before packaging; no stale installer was generated.');
  return{build,source,versions};
}
