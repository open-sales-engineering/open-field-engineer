import {lstat,readFile,readdir,unlink,realpath} from 'node:fs/promises';
import {join,resolve,relative,isAbsolute} from 'node:path';
import {packageArtifactSchema,classifyInstallerOwner,type PackageArtifact,type InstallerOwnerFacts} from './package-artifacts.ts';
import {fileDigest} from './release-artifacts.ts';

export interface InstallerCleanupProvider{
  facts(artifact:PackageArtifact):Promise<InstallerOwnerFacts>;
  inUse(file:string):Promise<boolean>;
}
export async function cleanGeneratedInstallers(scope:string,provider:InstallerCleanupProvider,options:{apply?:boolean;preserve?:Set<string>}={}){
  const root=await realpath(scope),results:{file:string;state:'removed'|'eligible'|'preserved'|'failed';reason:string}[]=[];
  const files:string[]=[];
  for(const entry of await readdir(root,{withFileTypes:true})){
    if(entry.isSymbolicLink())continue;
    if(entry.isFile()&&/\.(?:dmg|zip)$/.test(entry.name))files.push(join(root,entry.name));
    if(entry.isDirectory())for(const item of await readdir(join(root,entry.name),{withFileTypes:true}))if(item.isFile()&&/\.(?:dmg|zip)$/.test(item.name))files.push(join(root,entry.name,item.name));
  }
  for(const file of files)try{
    if(options.preserve?.has(resolve(file))){results.push({file,state:'preserved',reason:'Current requested installer is explicitly retained.'});continue;}
    const sidecar=`${file}.provenance.json`;let raw:Buffer,metadata;
    try{metadata=await lstat(sidecar);if(!metadata.isFile()||metadata.isSymbolicLink()||metadata.nlink!==1||metadata.size>65536||process.platform!=='win32'&&metadata.uid!==process.getuid?.())throw new Error('Invalid/unowned provenance entry.');raw=await readFile(sidecar);}
    catch(error){if(error&&typeof error==='object'&&'code'in error&&error.code==='ENOENT'){results.push({file,state:'preserved',reason:'No generated artifact provenance.'});continue;}throw error;}
    const artifact=packageArtifactSchema.parse(JSON.parse(raw.toString('utf8'))),part=relative(root,await realpath(file));
    if(!artifact.development||artifact.kind!=='development'||artifact.file!==resolve(file)||isAbsolute(part)||part==='..'||part.startsWith(`..${process.platform==='win32'?'\\':'/'}`)){results.push({file,state:'preserved',reason:'Published/release-candidate, changed or out-of-scope artifact.'});continue;}
    if(artifact.owner.dirty||artifact.build.dirty){results.push({file,state:'preserved',reason:'Dirty build provenance remains protected.'});continue;}
    const facts=await provider.facts(artifact),decision=classifyInstallerOwner(facts);
    if(!decision.eligible){results.push({file,state:'preserved',reason:decision.reason});continue;}
    const identity=await lstat(file),digest=await fileDigest(file);
    if(identity.isSymbolicLink()||identity.nlink!==1||process.platform!=='win32'&&identity.uid!==process.getuid?.()||digest.sha256!==artifact.sha256||digest.bytes!==artifact.bytes||await provider.inUse(file)){results.push({file,state:'preserved',reason:'Changed/manual, unowned, linked, mounted or in-use installer.'});continue;}
    if(!options.apply){results.push({file,state:'eligible',reason:decision.reason});continue;}
    const rechecked=classifyInstallerOwner(await provider.facts(artifact)),current=await lstat(file),currentMetadata=await lstat(sidecar),currentDigest=await fileDigest(file);
    if(!rechecked.eligible||current.dev!==identity.dev||current.ino!==identity.ino||currentMetadata.dev!==metadata.dev||currentMetadata.ino!==metadata.ino||!raw.equals(await readFile(sidecar))||currentDigest.sha256!==artifact.sha256||await provider.inUse(file)){results.push({file,state:'preserved',reason:'Owner, bytes, activity or provenance changed immediately before deletion.'});continue;}
    await unlink(file);await unlink(sidecar);
    results.push({file,state:'removed',reason:decision.reason});
  }catch(error){results.push({file,state:'failed',reason:error instanceof Error?error.message:'Installer cleanup failed.'});}
  return results;
}
