import {ZipFile} from 'yazl';
import {pipeline} from 'node:stream/promises';
import {open,lstat,readdir,readlink,unlink,link,realpath,chmod} from 'node:fs/promises';
import {join,resolve,dirname,basename} from 'node:path';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {nativeArchiveLayout} from '@ofe/contracts/domain';
import {hashApplicationTree,hashApplicationArchive,applicationArchiveLimits} from '../../packages/platform/src/application-archive.js';
import {buildInfoSchema,type BuildInfo,captureBuildSource} from './build-provenance.ts';

export async function normalizePackagePermissions(directory:string){
  if(process.platform==='win32')return;
  const root=await lstat(directory);if(root.isSymbolicLink()||!root.isDirectory())throw new Error('Permission normalization requires the packager-owned real staging root.');
  let count=0;
  async function visit(path:string){
    const info=await lstat(path);
    if(info.isSymbolicLink())return;
    if(++count>applicationArchiveLimits.entries||info.uid!==process.getuid?.()||!info.isDirectory()&&(!info.isFile()||info.nlink!==1))throw new Error('Package staging contains an unsupported/unowned entry.');
    await chmod(path,info.mode&0o755);
    if(info.isDirectory())for(const name of await readdir(path))await visit(join(path,name));
  }
  await visit(directory);
}
export async function createApplicationZip(application:string,file:string,platform:'darwin'|'win32'|'linux'){
  const before=await hashApplicationTree(application),layout=nativeArchiveLayout(platform);
  const entries:{path:string;relative:string;mode:number;mtime:Date;kind:'file'|'directory'|'link';target?:string}[]=[];
  async function visit(directory:string,prefix=''){
    for(const name of(await readdir(directory)).toSorted()){
      const path=join(directory,name),relative=prefix?`${prefix}/${name}`:name,info=await lstat(path);
      if(info.isSymbolicLink())entries.push({path,relative,mode:info.mode,mtime:info.mtime,kind:'link',target:await readlink(path)});
      else if(info.isDirectory()){entries.push({path,relative,mode:info.mode,mtime:info.mtime,kind:'directory'});await visit(path,relative);}
      else if(info.isFile()&&info.nlink===1)entries.push({path,relative,mode:info.mode,mtime:info.mtime,kind:'file'});
      else throw new Error('Native archive source includes an unsupported or linked entry.');
    }
  }
  await visit(application);
  if(entries.length>applicationArchiveLimits.entries)throw new Error('Native archive inventory exceeds the installed-client budget.');
  const handle=await open(file,'wx',0o600),identity=await handle.stat(),zip=new ZipFile();
  const output=handle.createWriteStream({autoClose:true});
  const completed=pipeline(zip.outputStream,output).then(()=>({ok:true as const}),error=>({ok:false as const,error}));
  zip.on('error',error=>output.destroy(error));
  let failure:{error:unknown}|undefined;
  try{
    for(const entry of entries){
      const name=`${layout.root}/${entry.relative}`,options={mode:entry.mode,mtime:entry.mtime};
      if(entry.kind==='directory')zip.addEmptyDirectory(name,options);
      else if(entry.kind==='link')zip.addBuffer(Buffer.from(entry.target!),name,{...options,compress:false});
      else zip.addFile(entry.path,name,{...options,compress:true});
    }
    zip.end();const result=await completed;if(!result.ok)throw result.error;
    const sync=await open(file,'r+');try{await sync.sync();}finally{await sync.close();}
    const after=await hashApplicationTree(application);
    if(after.sha256!==before.sha256)throw new Error('Native package bytes changed during archive creation. The archive was not accepted.');
    const info=await lstat(file);if(info.size<1||info.size>applicationArchiveLimits.fileBytes)throw new Error('Native archive exceeds the authenticated updater download budget.');
    return{file:resolve(file),layout,...await hashApplicationArchive(file)};
  }catch(error){failure={error};output.destroy(error instanceof Error?error:new Error('Native ZIP creation failed.'));await completed;}
  finally{await handle.close();}
  if(failure){
    try{const current=await lstat(file);if(current.dev!==identity.dev||current.ino!==identity.ino)throw new Error('Failed archive output changed owner identity and was preserved.');await unlink(file);}
    catch(error){throw new AggregateError([failure.error,error],'Native ZIP creation failed and exact owned output cleanup was incomplete.',{cause:error});}
    throw failure.error;
  }
  throw new Error('Native ZIP creation ended without a verified artifact.');
}
export const packageArtifactSchema=z.object({
  format:z.literal('open-field-engineer-package-artifact'),schemaVersion:z.literal(1),kind:z.enum(['development','release-candidate']),development:z.boolean(),
  file:z.string().min(1),name:z.string().min(1),bytes:z.number().int().positive(),sha256:z.string().regex(/^[a-f0-9]{64}$/),
  build:buildInfoSchema,owner:z.object({worktree:z.string().min(1),branch:z.string().nullable(),head:z.string().regex(/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/),dirty:z.boolean(),sessionId:z.uuid().optional()}).strict(),
  signing:z.object({osSigned:z.boolean(),notarized:z.boolean(),tufBootstrap:z.boolean()}).strict(),createdAt:z.iso.datetime(),
}).strict();
export type PackageArtifact=z.infer<typeof packageArtifactSchema>;
export async function recordPackageArtifact(file:string,input:{build:BuildInfo;source:Awaited<ReturnType<typeof captureBuildSource>>;kind:PackageArtifact['kind'];signing:PackageArtifact['signing'];sessionId?:string}){
  const info=await lstat(file);
  if(!info.isFile()||info.isSymbolicLink()||info.nlink!==1||info.size<1)throw new Error('A package artifact must remain a nonempty regular non-linked generated file.');
  const digest=await hashApplicationArchive(file),record=packageArtifactSchema.parse({
    format:'open-field-engineer-package-artifact',schemaVersion:1,kind:input.kind,development:input.kind==='development',
    file:await realpath(file),name:basename(file),bytes:digest.bytes,sha256:digest.sha256,build:input.build,
    owner:{worktree:input.source.worktree,branch:input.source.branch,head:input.source.commit,dirty:input.source.dirty||input.build.dirty,...(input.sessionId?{sessionId:input.sessionId}:{})},
    signing:input.signing,createdAt:new Date().toISOString(),
  });
  const temporary=join(dirname(file),`.artifact-${randomUUID()}.tmp`),sidecar=`${file}.provenance.json`;
  let failure:{error:unknown}|undefined;
  try{
    const handle=await open(temporary,'wx',0o600);try{await handle.writeFile(JSON.stringify(record,null,2)+'\n');await handle.sync();}finally{await handle.close();}
    await link(temporary,sidecar);
  }catch(error){failure={error};}
  try{await unlink(temporary);}catch(error){if(!error||typeof error!=='object'||!('code'in error)||error.code!=='ENOENT'){if(failure)throw new AggregateError([failure.error,error],'Artifact provenance and owned temporary cleanup failed.',{cause:error});failure={error};}}
  if(failure)throw failure.error;
  return record;
}
export interface InstallerOwnerFacts{fresh:boolean;known:boolean;clean:boolean;inactive:boolean;ahead:number;sourceContained:boolean;exclusive:boolean;}
export function classifyInstallerOwner(facts:InstallerOwnerFacts){
  if(!facts.fresh)return{eligible:false,reason:'Default-branch baseline is stale or unverified.'};
  if(!facts.known)return{eligible:false,reason:'Current artifact owner/source state is unknown.'};
  if(!facts.clean)return{eligible:false,reason:'The current owner has dirty inputs.'};
  if(!facts.inactive)return{eligible:false,reason:'The current owner is active or activity is unverified.'};
  if(!Number.isInteger(facts.ahead)||facts.ahead<0||facts.ahead>0)return{eligible:false,reason:'The current owner is ahead, diverged or ancestry is unverified.'};
  if(!facts.sourceContained)return{eligible:false,reason:'The artifact source is not proven contained in the fresh baseline.'};
  if(!facts.exclusive)return{eligible:false,reason:'Concurrent owner changes/builds cannot be excluded.'};
  return{eligible:true,reason:'Clean inactive behind/equal owner and source are verified against a fresh baseline under producer exclusion.'};
}
