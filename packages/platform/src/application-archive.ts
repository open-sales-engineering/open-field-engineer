import {constants,type Stats} from 'node:fs';
import {physicalFs,physicalFsPromises} from './physical-fs.js';
import {createHash} from 'node:crypto';
import {join,dirname,relative,isAbsolute} from 'node:path';
import {Transform} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {crc32} from 'node:zlib';
import {openPromise,type ZipFile,type Entry} from 'yauzl';
import {statFile,extractFile,uncache} from '@electron/asar';
import {z} from 'zod';
import {nativeVersionSchema,updateArchiveSchema,type UpdateArchive} from '@ofe/contracts/domain';
const{createWriteStream}=physicalFs;
const{mkdtemp,mkdir,lstat,realpath,open,chmod,symlink,rm,readdir,readlink}=physicalFsPromises;

export class ApplicationUpdateError extends Error{
  readonly status=503;
  constructor(readonly code:string,message:string,options?:ErrorOptions){super(message,options);this.name='ApplicationUpdateError';}
}
export function applicationFilesystemError(error:unknown){
  if(!error||typeof error!=='object'||!('code'in error)||typeof error.code!=='string')return;
  if(['EACCES','EPERM','EROFS'].includes(error.code))return new ApplicationUpdateError('OFE_UPDATE_PERMISSIONS','Update storage or the installation parent is not writable by this runtime user. Repair its explicit permissions or use the approved native installer. No elevation or alternate directory was attempted.',{cause:error});
  if(['ENOSPC','EDQUOT'].includes(error.code))return new ApplicationUpdateError('OFE_UPDATE_SPACE','Update storage has no available space or quota. Preserve the app, private profile and recovery copies while freeing space, then inspect this attempt before retrying.',{cause:error});
  if(['EIO','EXDEV'].includes(error.code))return new ApplicationUpdateError('OFE_UPDATE_STORAGE','The filesystem could not complete the exact update operation. Inspect volume health and the retained journal; no replacement on another volume was attempted.',{cause:error});
  if(['EBUSY','ETXTBSY','ENOTEMPTY'].includes(error.code))return new ApplicationUpdateError('OFE_UPDATE_BUSY','The exact app/update destination is in use or changed. Close only its owned client and inspect recovery status; no process was terminated or existing destination overwritten.',{cause:error});
}
export const applicationArchiveLimits={entries:20_000,totalBytes:2_147_483_648,fileBytes:536_870_912,compressionRatio:200,symlinks:512,symlinkBytes:4096,asarHeaderBytes:8_388_608};
export interface ExtractedApplication{
  staging:string;application:string;identity:{dev:number;ino:number};bytes:number;files:number;
}
export interface ArchiveProgress{completed:number;total:number;bytes:number;}
const invalid=(message:string)=>new ApplicationUpdateError('OFE_UPDATE_ARCHIVE',message);
const within=(root:string,path:string)=>{const part=relative(root,path);return part===''||!isAbsolute(part)&&part!=='..'&&!part.startsWith(`..${process.platform==='win32'?'\\':'/'}`);};
const controls=(value:string)=>Array.from(value).some(character=>character.charCodeAt(0)<32||character.charCodeAt(0)===127);
export function validateApplicationArchivePath(value:string,root:string){
  if(!value||value.length>1024||controls(value)||value.includes('\\')||value.startsWith('/')||value.normalize('NFC')!==value)throw invalid('The archive contains an absolute, ambiguous or unsupported entry path.');
  const clean=value.endsWith('/')?value.slice(0,-1):value,parts=clean.split('/');
  if(parts[0]!==root||parts.some(part=>!part||part==='.'||part==='..'||part.includes(':')||/[. ]$/.test(part)||/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part)))throw invalid('An archive entry escapes the fixed app root or uses a reserved/ambiguous platform name.');
  return clean;
}
export async function assertPrivateUpdateDirectory(directory:string){
  await mkdir(directory,{recursive:true,mode:0o700});const info=await lstat(directory);
  if(info.isSymbolicLink()||!info.isDirectory()||process.platform!=='win32'&&((info.mode&0o077)!==0||info.uid!==process.getuid?.()))throw new ApplicationUpdateError('OFE_UPDATE_STORAGE','Update staging requires a real private directory owned by this runtime user. No alternate location was used.');
  return realpath(directory);
}
export async function discardExtractedApplication(value:Pick<ExtractedApplication,'staging'|'identity'>){
  const info=await lstat(value.staging);
  if(info.isSymbolicLink()||!info.isDirectory()||info.dev!==value.identity.dev||info.ino!==value.identity.ino)throw new ApplicationUpdateError('OFE_UPDATE_RECOVERY','Owned extraction staging changed. The replacement path was preserved for inspection, not recursively removed.');
  await rm(value.staging,{recursive:true});
}
async function closeZip(zip:ZipFile){
  if(!zip.isOpen)return;
  await new Promise<void>((resolve,reject)=>{zip.once('close',resolve);zip.once('error',reject);zip.close();});
}
function checkEntry(entry:Entry){
  if(entry.isEncrypted()||![0,8].includes(entry.compressionMethod))throw invalid('Encrypted or unsupported ZIP entries cannot be installed.');
  if(!Number.isSafeInteger(entry.uncompressedSize)||!Number.isSafeInteger(entry.compressedSize)||entry.uncompressedSize<0||entry.compressedSize<0||entry.uncompressedSize>applicationArchiveLimits.fileBytes)throw invalid('A ZIP entry exceeds its safe declared byte budget.');
  if(entry.uncompressedSize>0&&(!entry.compressedSize||entry.uncompressedSize>entry.compressedSize*applicationArchiveLimits.compressionRatio))throw invalid('The archive exceeds its allowed compression expansion ratio.');
  const kind=(entry.externalFileAttributes>>>16)&0o170000;
  if(![0,0o040000,0o100000,0o120000].includes(kind))throw invalid('Devices, sockets and other special filesystem entries are not application files.');
  return kind;
}
function trackPath(name:string,seen:Set<string>,canonical:Map<string,string>){
  if(seen.has(name))throw invalid('Duplicate archive entries cannot overwrite staged files.');
  seen.add(name);const parts=name.split('/');
  for(let index=1;index<=parts.length;index++){
    const path=parts.slice(0,index).join('/'),key=path.toLowerCase(),previous=canonical.get(key);
    if(previous!==undefined&&previous!==path)throw invalid('Duplicate or case-colliding archive entries and ancestors cannot share staging.');
    canonical.set(key,path);
  }
}
async function preflight(zip:ZipFile,layout:UpdateArchive,signal:AbortSignal){
  if(zip.entryCount<1||zip.entryCount>applicationArchiveLimits.entries)throw invalid('The ZIP entry count is empty or exceeds its explicit safety budget.');
  const seen=new Set<string>(),canonical=new Map<string,string>();let total=0,count=0,links=0;
  for await(const entry of zip.eachEntry()){
    signal.throwIfAborted();trackPath(validateApplicationArchivePath(entry.fileName,layout.root),seen,canonical);
    const kind=checkEntry(entry);count++;total+=entry.uncompressedSize;
    if(count>applicationArchiveLimits.entries||total>applicationArchiveLimits.totalBytes)throw invalid('The expanded application exceeds its file-count or total-byte budget.');
    if(kind===0o120000&&(++links>applicationArchiveLimits.symlinks||entry.uncompressedSize>applicationArchiveLimits.symlinkBytes))throw invalid('Symbolic-link count or target bytes exceed the application policy.');
  }
  if(count!==zip.entryCount)throw invalid('The actual ZIP entry inventory differs from its declared count.');
}
function validateLinks(links:Map<string,string>,paths:Set<string>,root:string){
  for(const [name,target]of links){
    if(!target||target.length>applicationArchiveLimits.symlinkBytes||controls(target)||target.includes('\\')||target.startsWith('/')||target.includes(':')||target.normalize('NFC')!==target)throw invalid('A symbolic link has an absolute, invalid or unsupported target.');
    let remaining=[...name.split('/').slice(0,-1),...target.split('/')],steps=0;const resolved:string[]=[];
    while(remaining.length){
      const part=remaining.shift()!;
      if(part==='.'||part==='')continue;
      if(part==='..'){if(resolved.length<=1)throw invalid('A symbolic-link chain escapes the application root.');resolved.pop();continue;}
      resolved.push(part);
      if(resolved[0]!==root)throw invalid('A symbolic-link target escapes the fixed application root.');
      const linked=links.get(resolved.join('/'));
      if(linked!==undefined){
        if(++steps>32)throw invalid('A symbolic-link chain is cyclic or exceeds its bounded depth.');
        resolved.pop();remaining=[...linked.split('/'),...remaining];
      }
    }
    if(!paths.has(resolved.join('/')))throw invalid('An application symbolic link has no bounded in-archive target.');
  }
}
export async function extractApplicationArchive(file:string,parent:string,input:UpdateArchive,options:{signal?:AbortSignal;progress?:(value:ArchiveProgress)=>void}={}):Promise<ExtractedApplication>{
  const layout=updateArchiveSchema.parse(input),signal=options.signal??new AbortController().signal;
  signal.throwIfAborted();const base=await assertPrivateUpdateDirectory(parent),source=await lstat(file);
  if(source.isSymbolicLink()||!source.isFile()||source.nlink!==1||source.size<22||source.size>applicationArchiveLimits.fileBytes)throw invalid('The authenticated ZIP must remain a bounded regular non-linked file.');
  const staging=await mkdtemp(join(base,'.extract-')),identity=await lstat(staging);
  let zip:ZipFile|undefined,bytes=0,files=0,total=0;
  try{
    const zipOptions={lazyEntries:true,autoClose:false,decodeStrings:true,strictFileNames:true,validateEntrySizes:true};
    zip=await openPromise(file,zipOptions);await preflight(zip,layout,signal);await closeZip(zip);
    zip=await openPromise(file,zipOptions);
    const seen=new Set<string>(),canonical=new Map<string,string>(),paths=new Set<string>(),links=new Map<string,string>(),directories=new Map<string,number>();
    for await(const entry of zip.eachEntry()){
      signal.throwIfAborted();
      const name=validateApplicationArchivePath(entry.fileName,layout.root),kind=checkEntry(entry);
      trackPath(name,seen,canonical);files++;
      total+=entry.uncompressedSize;
      if(files>applicationArchiveLimits.entries||total>applicationArchiveLimits.totalBytes)throw invalid('The expanded application exceeds its file-count or total-byte budget.');
      const destination=join(staging,...name.split('/'));
      if(!within(staging,destination))throw invalid('An archive path escaped private staging.');
      const parts=name.split('/');
      for(let index=1;index<parts.length;index++){
        const ancestor=parts.slice(0,index).join('/');
        if(links.has(ancestor))throw invalid('Archive files cannot be materialized through a symbolic-link parent.');
        paths.add(ancestor);
      }
      const directory=entry.fileName.endsWith('/')||kind===0o040000;
      if(directory){
        if(entry.uncompressedSize||kind===0o120000)throw invalid('An archive directory contains unsupported data or link attributes.');
        await mkdir(destination,{recursive:true,mode:0o700});directories.set(destination,((entry.externalFileAttributes>>>16)&0o755)||0o755);paths.add(name);options.progress?.({completed:files,total:zip.entryCount,bytes});continue;
      }
      await mkdir(dirname(destination),{recursive:true,mode:0o700});
      const stream=await zip.openReadStreamPromise(entry);let length=0,checksum=0;
      if(kind===0o120000){
        if(links.size>=applicationArchiveLimits.symlinks||entry.uncompressedSize>applicationArchiveLimits.symlinkBytes)throw invalid('Symbolic-link count or target bytes exceed the application policy.');
        const chunks:Buffer[]=[];
        for await(const chunk of stream){
          signal.throwIfAborted();const value=Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk);length+=value.length;
          if(length>applicationArchiveLimits.symlinkBytes||length>entry.uncompressedSize)throw invalid('A symbolic-link target grew beyond its declared budget.');
          checksum=crc32(value,checksum);chunks.push(value);
        }
        links.set(name,new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));
      }else{
        const verify=new Transform({transform(chunk:Buffer,_encoding,callback){
          length+=chunk.length;
          if(length>entry.uncompressedSize||bytes+length>applicationArchiveLimits.totalBytes){callback(invalid('Decompression exceeded an exact declared or total byte limit.'));return;}
          checksum=crc32(chunk,checksum);callback(null,chunk);
        }});
        await pipeline(stream,verify,createWriteStream(destination,{flags:'wx',mode:0o600}),{signal});
        await chmod(destination,((entry.externalFileAttributes>>>16)&0o755)||0o644);
      }
      if(length!==entry.uncompressedSize||checksum!==entry.crc32)throw invalid('An archive entry failed exact expanded length or CRC verification.');
      bytes+=length;paths.add(name);options.progress?.({completed:files,total:zip.entryCount,bytes});
    }
    validateLinks(links,paths,layout.root);
    for(const[name,target]of links){signal.throwIfAborted();await symlink(target,join(staging,...name.split('/')));}
    for(const[name]of links)if(!within(join(staging,layout.root),await realpath(join(staging,...name.split('/')))))throw invalid('A resolved symbolic link escaped the staged application.');
    const application=join(staging,layout.root),executable=await lstat(join(application,...layout.executable.split('/')));
    if(!executable.isFile()||executable.isSymbolicLink()||process.platform!=='win32'&&!(executable.mode&0o111))throw invalid('The fixed application executable is missing, linked or not executable.');
    for(const[directory,mode]of directories)await chmod(directory,mode);
    const after=await lstat(file);
    if(after.dev!==source.dev||after.ino!==source.ino||after.size!==source.size||after.mtimeMs!==source.mtimeMs)throw invalid('Authenticated archive bytes changed during extraction.');
    signal.throwIfAborted();await closeZip(zip);zip=undefined;
    return{staging,application,identity:{dev:identity.dev,ino:identity.ino},bytes,files};
  }catch(error){
    const failures:unknown[]=[error];
    if(zip)try{await closeZip(zip);}catch(cleanupError){failures.push(cleanupError);}
    try{await discardExtractedApplication({staging,identity});}catch(cleanupError){failures.push(cleanupError);}
    if(failures.length>1)throw new ApplicationUpdateError('OFE_UPDATE_RECOVERY','Archive validation failed and owned staging cleanup was incomplete. Preserve the private update directory for recovery.',{cause:new AggregateError(failures,'Application archive cleanup failed.')});
    if(signal.aborted)throw signal.reason;
    if(error instanceof ApplicationUpdateError)throw error;
    const storage=error&&typeof error==='object'&&'code'in error&&['ENOSPC','EACCES','EPERM','EROFS','EIO'].includes(String(error.code));
    throw new ApplicationUpdateError(storage?'OFE_UPDATE_STORAGE':'OFE_UPDATE_ARCHIVE',storage?'Application staging storage failed. Check its explicit private directory, permissions and free space; no alternate location or installed-app replacement was used.':'Application ZIP structure or decompression failed. No installed app was replaced; inspect the exact authorized archive.',{cause:error});
  }
}
export async function readPackedApplicationJson(application:string,platform:'darwin'|'win32'|'linux',filename:'package.json'|'dist/build-info.json'){
  const root=await lstat(application);
  if(root.isSymbolicLink()||!root.isDirectory())throw invalid('The application root is not a real directory.');
  const path=join(application,platform==='darwin'?'Contents/Resources/app.asar':'resources/app.asar');
  const before=await lstat(path);
  if(before.isSymbolicLink()||!before.isFile()||before.nlink!==1||before.size<16||before.size>applicationArchiveLimits.fileBytes)throw invalid('The embedded application package is missing or outside its regular-file budget.');
  const handle=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW);
  try{
    const header=Buffer.alloc(8),read=await handle.read(header,0,8,0),length=header.readUInt32LE(4);
    if(read.bytesRead!==8||header.readUInt32LE(0)!==4||length<8||length>applicationArchiveLimits.asarHeaderBytes||length+8>before.size)throw invalid('The embedded application header is malformed or exceeds its allocation budget.');
    const entry=statFile(path,filename,false);
    if(!('size'in entry)||entry.unpacked||!Number.isSafeInteger(entry.size)||entry.size<1||entry.size>16384||!Number.isSafeInteger(Number(entry.offset))||Number(entry.offset)<0||Number(entry.offset)+entry.size+length+8>before.size)throw invalid('The embedded application version must be a small packed regular package manifest.');
    const manifest:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(extractFile(path,filename,false)));
    const after=await handle.stat();
    if(after.dev!==before.dev||after.ino!==before.ino||after.size!==before.size||after.mtimeMs!==before.mtimeMs)throw invalid('The embedded application package changed while verifying its version.');
    return manifest;
  }catch(error){
    if(error instanceof ApplicationUpdateError)throw error;
    throw new ApplicationUpdateError('OFE_UPDATE_ARCHIVE','The archive does not contain its expected bounded packed application metadata.',{cause:error});
  }finally{uncache(path);await handle.close();}
}
export async function readApplicationVersion(application:string,platform:'darwin'|'win32'|'linux'){
  const parsed=z.object({name:z.literal('@ofe/desktop'),version:nativeVersionSchema}).safeParse(await readPackedApplicationJson(application,platform,'package.json'));
  if(!parsed.success)throw invalid('The packed application identity or exact supported version is invalid.');
  return parsed.data.version;
}
export async function hashApplicationTree(application:string,signal:AbortSignal=new AbortController().signal){
  const hash=createHash('sha256');let bytes=0,files=0;
  const identity:Stats=await lstat(application);
  if(identity.isSymbolicLink()||!identity.isDirectory())throw invalid('An application snapshot requires its real directory root.');
  const root=await realpath(application);
  async function visit(directory:string,prefix=''){
    for(const name of(await readdir(directory)).toSorted()){
      signal.throwIfAborted();const path=join(directory,name),part=prefix?`${prefix}/${name}`:name,info=await lstat(path);
      if(++files>applicationArchiveLimits.entries)throw invalid('The application tree exceeds its bounded file inventory.');
      hash.update(JSON.stringify([part,info.mode&0o777,info.isDirectory()?'directory':info.isSymbolicLink()?'link':'file',info.isFile()?info.size:0])+'\n');
      if(info.isSymbolicLink()){
        if(!within(root,await realpath(path)))throw invalid('An application tree link resolves outside its root.');
        hash.update(JSON.stringify(await readlink(path))+'\n');
      }else if(info.isDirectory())await visit(path,part);
      else if(info.isFile()&&info.nlink===1){
        if(info.size>applicationArchiveLimits.fileBytes||(bytes+=info.size)>applicationArchiveLimits.totalBytes)throw invalid('The application tree exceeds its exact byte budget.');
        const handle=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW);let length=0;
        try{
          const opened=await handle.stat();if(opened.dev!==info.dev||opened.ino!==info.ino||opened.size!==info.size||opened.nlink!==1)throw invalid('An application file changed before snapshot reading.');
          for await(const chunk of handle.createReadStream({autoClose:false,signal})){length+=chunk.length;if(length>info.size)throw invalid('An application file grew beyond its snapshot byte budget.');hash.update(chunk);}
        }finally{await handle.close();}
        if(length!==info.size)throw invalid('An application file was truncated during snapshot reading.');
        const after=await lstat(path);if(after.dev!==info.dev||after.ino!==info.ino||after.size!==info.size||after.mtimeMs!==info.mtimeMs)throw invalid('An application file changed while taking its update snapshot.');
      }else throw invalid('An application tree includes a linked regular file, device or unsupported entry.');
    }
  }
  await visit(root);
  const after=await lstat(application);
  if(after.isSymbolicLink()||after.dev!==identity.dev||after.ino!==identity.ino)throw invalid('The application snapshot root changed while reading. Its replacement was preserved.');
  return{sha256:hash.digest('hex'),bytes,files,identity:{dev:identity.dev,ino:identity.ino}};
}
export async function hashApplicationArchive(file:string,signal:AbortSignal=new AbortController().signal){
  const before=await lstat(file);
  if(before.isSymbolicLink()||!before.isFile()||before.nlink!==1||before.size<1||before.size>applicationArchiveLimits.fileBytes)throw invalid('The selected archive is not a bounded regular non-linked file.');
  const hash=createHash('sha256'),handle=await open(file,constants.O_RDONLY|constants.O_NOFOLLOW);let bytes=0;
  try{
    const info=await handle.stat();
    if(info.dev!==before.dev||info.ino!==before.ino||info.size!==before.size)throw invalid('The archive changed before binding its transaction bytes.');
    for await(const chunk of handle.createReadStream({autoClose:false,signal})){bytes+=chunk.length;if(bytes>before.size)throw invalid('The archive grew beyond its authorized byte budget.');hash.update(chunk);}
    const after=await handle.stat();
    if(bytes!==before.size||after.size!==before.size||after.mtimeMs!==before.mtimeMs)throw invalid('The archive changed while binding its exact transaction bytes.');
    return{sha256:hash.digest('hex'),bytes};
  }finally{await handle.close();}
}
