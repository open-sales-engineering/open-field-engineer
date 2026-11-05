import {createCipheriv,createDecipheriv,createHash,randomBytes,scrypt} from 'node:crypto';
import {constants,createReadStream,createWriteStream} from 'node:fs';
import {open,lstat,readdir,mkdir,rm,chmod,chown,utimes} from 'node:fs/promises';
import {join,dirname} from 'node:path';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {z} from 'zod';
import {StorageError} from '../../../../packages/platform/src/protected-storage.js';

const magic=Buffer.from('OFEBKP01'),headerBytes=52;
const pathSchema=z.string().min(1).max(4096).refine(value=>value.isWellFormed()&&!value.includes('\\')&&!/\p{Cc}/u.test(value)&&value.split('/').every(part=>part!==''&&part!=='.'&&part!=='..'&&Buffer.byteLength(part)<=255)&&['postgres','business','secrets'].includes(value.split('/')[0]??''),'Invalid bounded archive path.');
const entrySchema=z.object({path:pathSchema,type:z.enum(['file','directory']),mode:z.number().int().min(0).max(0o777),uid:z.number().int().nonnegative(),gid:z.number().int().nonnegative(),size:z.number().int().nonnegative().max(68_719_476_736),sha256:z.string().regex(/^[a-f0-9]{64}$/).optional(),mtime:z.iso.datetime()}).strict();
export const archiveManifestSchema=z.object({format:z.literal('open-field-engineer-full-state'),version:z.literal(1),archiveId:z.uuid(),installationId:z.uuid(),generationId:z.uuid(),createdAt:z.iso.datetime(),postgresImage:z.string().regex(/^sha256:[a-f0-9]{64}$/),serverImage:z.string().regex(/^sha256:[a-f0-9]{64}$/),architecture:z.enum(['arm64','x64']),databaseMajor:z.literal(18)}).strict();
export type ArchiveManifest=z.infer<typeof archiveManifestSchema>;
export interface ArchiveLimits{maxBytes:number;maxEntries:number;owners:ReadonlySet<string>;}
export const productionArchiveLimits:ArchiveLimits={maxBytes:51_539_607_552,maxEntries:100_000,owners:new Set(['0:0','999:999','1000:1000'])};
type Entry=z.infer<typeof entrySchema>;
async function derive(passphrase:string,salt:Buffer){
  if(passphrase.length<16||Buffer.byteLength(passphrase)>1024)throw new StorageError('OFE_BACKUP_PASSPHRASE','Use an independent backup passphrase of at least 16 characters and at most 1024 UTF-8 bytes.');
  return new Promise<Buffer>((resolve,reject)=>scrypt(passphrase,salt,32,{N:131072,r:8,p:1,maxmem:160*1024*1024},(error,key)=>error?reject(new StorageError('OFE_BACKUP_KEY','The bounded backup key derivation failed.')):resolve(key)));
}
export async function fileDigest(path:string){
  const hash=createHash('sha256');for await(const chunk of createReadStream(path))hash.update(chunk);return hash.digest('hex');
}
async function inventory(root:string,limits:ArchiveLimits){
  const entries:Entry[]=[];let bytes=0;
  const walk=async(path:string,depth:number)=>{
    if(depth>64)throw new StorageError('OFE_BACKUP_LIMIT','Storage exceeds the archive nesting budget.');
    pathSchema.parse(path);const full=join(root,path),info=await lstat(full);
    if(info.isSymbolicLink()||!info.isDirectory()&&!info.isFile()||info.isFile()&&info.nlink!==1||!limits.owners.has(`${info.uid}:${info.gid}`)||(info.mode&0o7000)!==0)throw new StorageError('OFE_BACKUP_STORAGE','Full backups require ordinary non-linked files/directories and the deployment-owned UID/GID set. External tablespaces, devices, special files and unexpected owners are refused.');
    const entry=entrySchema.parse({path,type:info.isDirectory()?'directory':'file',mode:info.mode&0o777,uid:info.uid,gid:info.gid,size:info.isFile()?info.size:0,sha256:info.isFile()?await fileDigest(full):undefined,mtime:info.mtime.toISOString()});entries.push(entry);bytes+=entry.size;
    if(entries.length>limits.maxEntries||bytes>limits.maxBytes)throw new StorageError('OFE_BACKUP_LIMIT','The full snapshot exceeds its explicit file/byte budget. Nothing is silently truncated.');
    if(info.isDirectory())for(const name of(await readdir(full)).sort())await walk(`${path}/${name}`,depth+1);
  };
  for(const name of['postgres','business','secrets'])await walk(name,0);
  return{entries,bytes};
}
export async function encryptFullArchive(root:string,output:string,passphrase:string,manifest:ArchiveManifest,limits=productionArchiveLimits){
  const state=await inventory(root,limits),salt=randomBytes(32),nonce=randomBytes(12),header=Buffer.concat([magic,salt,nonce]),key=await derive(passphrase,salt),cipher=createCipheriv('aes-256-gcm',key,nonce);
  cipher.setAAD(header);let created=false;
  async function* records(){
    yield Buffer.from(JSON.stringify(archiveManifestSchema.parse(manifest))+'\n');
    for(const entry of state.entries){
      yield Buffer.from(JSON.stringify(entry)+'\n');
      if(entry.type==='file'){
        const handle=await open(join(root,entry.path),constants.O_RDONLY|constants.O_NOFOLLOW);
        try{
          const before=await handle.stat(),hash=createHash('sha256');let bytes=0;
          if(!before.isFile()||before.nlink!==1||before.size!==entry.size)throw new StorageError('OFE_BACKUP_CHANGED','Storage changed after quiescence. No mixed snapshot is published.');
          for await(const chunk of handle.createReadStream({autoClose:false})){bytes+=chunk.length;hash.update(chunk);yield chunk;}
          const after=await handle.stat();if(bytes!==entry.size||hash.digest('hex')!==entry.sha256||after.mtimeMs!==before.mtimeMs||after.ctimeMs!==before.ctimeMs)throw new StorageError('OFE_BACKUP_CHANGED','A quiesced file changed during capture. No mixed snapshot is published.');
        }finally{await handle.close();}
      }
    }
    yield Buffer.from(JSON.stringify({end:true,entries:state.entries.length,bytes:state.bytes})+'\n');
  }
  try{
    const handle=await open(output,'wx',0o600);created=true;try{await handle.writeFile(header);}finally{await handle.close();}
    await pipeline(Readable.from(records()),cipher,createWriteStream(output,{flags:'a',mode:0o600}));
    const handle2=await open(output,'a');try{await handle2.writeFile(cipher.getAuthTag());await handle2.sync();}finally{await handle2.close();}
    return{entries:state.entries.length,plaintextBytes:state.bytes,sha256:await fileDigest(output),bytes:(await lstat(output)).size};
  }catch(error){if(created)await rm(output,{force:true});throw error;}
  finally{key.fill(0);}
}
class RecordReader{
  private readonly iterator:AsyncIterator<Buffer>;
  private buffer:Buffer=Buffer.alloc(0);
  constructor(stream:Readable){this.iterator=stream[Symbol.asyncIterator]();}
  private async more(){const next=await this.iterator.next();if(next.done)return false;this.buffer=this.buffer.length?Buffer.concat([this.buffer,next.value]):next.value;return true;}
  async line(){
    for(;;){const index=this.buffer.indexOf(10);if(index>=0){if(index>65536)throw new StorageError('OFE_BACKUP_FORMAT','Archive metadata exceeds its bounded record size.');const line=this.buffer.subarray(0,index);this.buffer=this.buffer.subarray(index+1);return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(line));}if(this.buffer.length>65536||!await this.more())throw new StorageError('OFE_BACKUP_FORMAT','Archive metadata is oversized or incomplete.');}
  }
  async bytes(length:number,write:(chunk:Buffer)=>Promise<void>){
    let remaining=length;
    while(remaining){if(!this.buffer.length&&!await this.more())throw new StorageError('OFE_BACKUP_FORMAT','The archive ended inside a file.');const size=Math.min(remaining,this.buffer.length),chunk=this.buffer.subarray(0,size);this.buffer=this.buffer.subarray(size);await write(chunk);remaining-=size;}
  }
  async end(){if(this.buffer.length||await this.more())throw new StorageError('OFE_BACKUP_FORMAT','Unexpected bytes follow the complete archive.');}
}
export async function decryptFullArchive(input:string,destination:string,passphrase:string,expectedHash:string,limits=productionArchiveLimits){
  const info=await lstat(input);
  if(!info.isFile()||info.isSymbolicLink()||info.nlink!==1||info.size<headerBytes+16||info.size>limits.maxBytes+limits.maxEntries*65536||await fileDigest(input)!==expectedHash)throw new StorageError('OFE_BACKUP_INTEGRITY','The selected exact encrypted archive changed or exceeds its budget.');
  const handle=await open(input,constants.O_RDONLY|constants.O_NOFOLLOW),header=Buffer.alloc(headerBytes),tag=Buffer.alloc(16);
  try{await handle.read(header,0,header.length,0);await handle.read(tag,0,16,info.size-16);}finally{await handle.close();}
  if(!header.subarray(0,8).equals(magic))throw new StorageError('OFE_BACKUP_FORMAT','This is not a supported full encrypted server archive.');
  const key=await derive(passphrase,header.subarray(8,40)),decipher=createDecipheriv('aes-256-gcm',key,header.subarray(40,52));decipher.setAAD(header);decipher.setAuthTag(tag);
  let created=false;
  const source=createReadStream(input,{start:headerBytes,end:info.size-17});
  const plain=Readable.from((async function*(){for await(const chunk of source){const bytes=decipher.update(chunk);if(bytes.length)yield bytes;}const final=decipher.final();if(final.length)yield final;})()),reader=new RecordReader(plain);
  try{
    await mkdir(destination,{mode:0o700});created=true;
    const manifest=archiveManifestSchema.parse(await reader.line()),seen=new Set<string>(),directories:Entry[]=[],directoryPaths=new Set<string>();let bytes=0;
    for(;;){
      const record=await reader.line(),end=z.object({end:z.literal(true),entries:z.number().int().nonnegative(),bytes:z.number().int().nonnegative()}).strict().safeParse(record);
      if(end.success){if(end.data.entries!==seen.size||end.data.bytes!==bytes||!['postgres','business','secrets'].every(root=>directoryPaths.has(root)))throw new StorageError('OFE_BACKUP_FORMAT','Full archive totals or required storage roots do not reconcile.');await reader.end();break;}
      const entry=entrySchema.parse(record);
      if(seen.has(entry.path)||seen.size>=limits.maxEntries||!limits.owners.has(`${entry.uid}:${entry.gid}`)||entry.type==='directory'&&entry.size!==0||entry.type==='file'&&!entry.sha256)throw new StorageError('OFE_BACKUP_FORMAT','The archive has duplicate, unsupported or wrongly owned records.');
      const parent=dirname(entry.path);if(parent!=='.'&&!directoryPaths.has(parent))throw new StorageError('OFE_BACKUP_PATH','Every archive parent must be an earlier ordinary directory. No linked or implicit parent is accepted.');
      seen.add(entry.path);const target=join(destination,entry.path);
      if(entry.type==='directory'){await mkdir(target,{mode:0o700});directories.push(entry);directoryPaths.add(entry.path);}
      else{
        bytes+=entry.size;if(bytes>limits.maxBytes)throw new StorageError('OFE_BACKUP_LIMIT','The full restore exceeds its explicit byte budget.');
        const file=await open(target,constants.O_CREAT|constants.O_EXCL|constants.O_WRONLY|constants.O_NOFOLLOW,0o600),hash=createHash('sha256');
        try{await reader.bytes(entry.size,async chunk=>{hash.update(chunk);await file.writeFile(chunk);});await file.sync();}finally{await file.close();}
        if(hash.digest('hex')!==entry.sha256)throw new StorageError('OFE_BACKUP_INTEGRITY','A restored file differs from its authenticated full-state record.');
        await chown(target,entry.uid,entry.gid);await chmod(target,entry.mode);await utimes(target,new Date(entry.mtime),new Date(entry.mtime));
      }
    }
    for(const entry of directories.reverse()){const target=join(destination,entry.path);await chown(target,entry.uid,entry.gid);await chmod(target,entry.mode);await utimes(target,new Date(entry.mtime),new Date(entry.mtime));}
    if(await fileDigest(input)!==expectedHash)throw new StorageError('OFE_BACKUP_CHANGED','The exact archive changed while being restored.');
    return manifest;
  }catch(error){if(created)await rm(destination,{recursive:true,force:true});if(error instanceof StorageError)throw error;throw new StorageError('OFE_BACKUP_AUTH','The full archive could not be authenticated or decoded. Check its independent passphrase and integrity; no recovery generation was admitted.',{cause:error});}
  finally{source.destroy();plain.destroy();key.fill(0);}
}
