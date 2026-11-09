import {randomUUID,createHash} from 'node:crypto';
import {constants} from 'node:fs';
import {physicalFsPromises} from './physical-fs.js';
import {join,dirname,basename,resolve,isAbsolute,relative} from 'node:path';
import {z} from 'zod';
import {setTimeout as delay} from 'node:timers/promises';
import {nativeVersionSchema,updateArchiveSchema,updatePolicySchema,updateInstallationStateSchema,operationalLogOptionsSchema,operationalLogDirectorySchema,type UpdatePolicy,type UpdateArchive} from '@ofe/contracts/domain';
import {ApplicationUpdateError,assertPrivateUpdateDirectory,extractApplicationArchive,discardExtractedApplication,hashApplicationArchive,hashApplicationTree,readApplicationVersion,applicationArchiveLimits,type ArchiveProgress} from './application-archive.js';
const{mkdir,lstat,realpath,open,rename,unlink,statfs,readdir,readlink,symlink,chmod}=physicalFsPromises;

const identitySchema=z.object({dev:z.number().int().nonnegative(),ino:z.number().int().nonnegative()}).strict();
const snapshotSchema=z.object({sha256:z.string().regex(/^[a-f0-9]{64}$/),bytes:z.number().int().nonnegative(),files:z.number().int().positive(),identity:identitySchema}).strict();
const restartSchema=z.object({
  profile:z.string().min(1).max(4096).refine(value=>isAbsolute(value)&&!value.includes('\0')),
  origin:z.url().refine(value=>{const url=new URL(value);return!url.username&&!url.password&&!url.search&&!url.hash&&url.pathname==='/'&&(url.protocol==='https:'||url.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(url.hostname));}),
  parentPid:z.number().int().positive(),
  parentStartedAt:z.string().min(1).max(100),ownedPids:z.array(z.number().int().positive()).max(128),
  automation:z.literal(true).optional(),testNoSandbox:z.literal(true).optional(),authorizationExpiresAt:z.iso.datetime().optional(),
  logging:z.object({directory:operationalLogDirectorySchema,options:operationalLogOptionsSchema}).strict().optional(),
}).strict();
export const installationRecordSchema=z.object({
  format:z.literal('open-field-engineer-installation'),schemaVersion:z.literal(1),id:z.uuid(),revision:z.number().int().positive(),
  state:updateInstallationStateSchema,
  application:z.string().min(1).max(4096),parentIdentity:identitySchema,platform:z.enum(['darwin','win32','linux']),
  version:nativeVersionSchema,previousVersion:nativeVersionSchema,sha256:z.string().regex(/^[a-f0-9]{64}$/),archiveBytes:z.number().int().positive(),
  archive:updateArchiveSchema,policy:updatePolicySchema,previous:snapshotSchema,payload:snapshotSchema,
  staging:z.string().min(1).max(4096),stagingIdentity:identitySchema,cached:z.string().min(1).max(4096),
  candidate:z.string().min(1).max(4096),candidateIdentity:identitySchema.optional(),backup:z.string().min(1).max(4096),
  displaced:z.string().min(1).max(4096),preparedAt:z.iso.datetime(),updatedAt:z.iso.datetime(),
  restart:restartSchema.optional(),failureCode:z.string().regex(/^OFE_[A-Z0-9_]+$/).optional(),
  restartConfirmedAt:z.iso.datetime().optional(),
  launched:z.object({pid:z.number().int().positive(),spawnedAt:z.iso.datetime(),restored:z.boolean()}).strict().optional(),
  recoveryRuntime:z.object({root:z.string().min(1).max(4096),executable:z.string().min(1).max(4096),helper:z.string().min(1).max(4096),sourceSha256:z.string().regex(/^[a-f0-9]{64}$/)}).strict().optional(),
}).strict();
export type InstallationRecord=z.infer<typeof installationRecordSchema>;
export interface ApplicationInstallationOptions{
  directory:string;application:string;platform:'darwin'|'win32'|'linux';version:string;
  verify(application:string,policy:UpdatePolicy,signal:AbortSignal):Promise<void>;
  ensureUnused(application:string,allowedPids:number[],signal:AbortSignal):Promise<void>;
  transition?:(record:InstallationRecord)=>Promise<void>;
  progress?:(value:ArchiveProgress)=>void;
}
export interface InstallationChild{pid:number;exited():boolean;}
export interface InstallationRuntime{
  ready(record:InstallationRecord):Promise<void>;
  waitForParent(record:InstallationRecord,signal:AbortSignal):Promise<void>;
  launch(record:InstallationRecord,restored:boolean):Promise<InstallationChild>;
}
const absent=(error:unknown)=>error&&typeof error==='object'&&'code'in error&&error.code==='ENOENT';
const stale=(message:string)=>new ApplicationUpdateError('OFE_UPDATE_STALE',message);
const recovery=(message:string,options?:ErrorOptions)=>new ApplicationUpdateError('OFE_UPDATE_RECOVERY',message,options);
const same=(first:{dev:number;ino:number},second:{dev:number;ino:number})=>first.dev===second.dev&&first.ino===second.ino;
export function installationLockPath(application:string){
  const key=createHash('sha256').update(process.platform==='linux'?application:application.toLowerCase()).digest('hex').slice(0,24);
  return join(dirname(application),`.ofe-install-${key}.lock`);
}
export const installationLeaseSchema=z.object({format:z.literal('open-field-engineer-installation-lock'),schemaVersion:z.literal(1),pid:z.number().int().positive(),id:z.uuid(),directory:z.string().min(1).max(4096)}).strict();
function live(pid:number){try{process.kill(pid,0);return true;}catch(error){return!error||typeof error!=='object'||!('code'in error)||error.code!=='ESRCH';}}
async function privateJson(path:string,maximum=65536){
  let info;try{info=await lstat(path);}catch(error){if(absent(error))return null;throw error;}
  if(info.isSymbolicLink()||!info.isFile()||info.nlink!==1||info.size>maximum||process.platform!=='win32'&&((info.mode&0o077)!==0||info.uid!==process.getuid?.()))throw recovery('Installation state must remain a bounded private regular file owned by this user.');
  const handle=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW);
  try{
    const before=await handle.stat();if(!same(info,before)||before.size!==info.size)throw recovery('Installation state changed while opening. The replacement was preserved.');
    const bytes=Buffer.alloc(info.size+1);let length=0;
    while(length<bytes.length){const value=await handle.read(bytes,length,bytes.length-length,length);if(!value.bytesRead)break;length+=value.bytesRead;}
    const after=await handle.stat();
    if(length!==info.size||after.size!==info.size||after.mtimeMs!==info.mtimeMs)throw recovery('Installation state changed during its bounded read.');
    try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(0,length))) as unknown;}
    catch(error){throw recovery('The private installation journal is malformed. Preserve it for recovery; no alternate or empty state was substituted.',{cause:error});}
  }finally{await handle.close();}
}
export async function readInstallationRecord(directory:string){
  await assertPrivateUpdateDirectory(directory);
  const raw=await privateJson(join(directory,'installation.json'));if(raw===null)return null;
  const parsed=installationRecordSchema.safeParse(raw);if(!parsed.success)throw recovery('The installation journal is malformed or belongs to an unsupported version. Preserve it; no app or update-trust state was reset.');
  return parsed.data;
}
async function syncDirectory(directory:string){
  if(process.platform==='win32')return;
  const handle=await open(directory,constants.O_RDONLY);try{await handle.sync();}finally{await handle.close();}
}
async function atomicJson(directory:string,name:string,value:unknown){
  const temporary=join(directory,`.installation-${randomUUID()}.tmp`);let failure:{error:unknown}|undefined;
  try{
    const handle=await open(temporary,'wx',0o600);try{const bytes=Buffer.from(JSON.stringify(value));if(bytes.length>65536)throw recovery('Installation state exceeds its exact journal budget.');await handle.writeFile(bytes);await handle.sync();}finally{await handle.close();}
    await rename(temporary,join(directory,name));
    await syncDirectory(directory);
  }catch(error){failure={error};}
  try{await unlink(temporary);}catch(error){if(!absent(error)){if(failure)throw recovery('Installation journal writing and owned temporary-file cleanup both failed.',{cause:new AggregateError([failure.error,error],'Installation journal failure.',{cause:error})});failure={error};}}
  if(failure)throw failure.error;
}
export async function copyApplicationTree(source:string,destination:string,signal:AbortSignal,progress?:(value:ArchiveProgress)=>void){
  const before=await hashApplicationTree(source,signal);let completed=0,bytes=0;
  async function visit(input:string,output:string){
    for(const name of(await readdir(input)).toSorted()){
      signal.throwIfAborted();const from=join(input,name),to=join(output,name),info=await lstat(from);
      if(info.isDirectory()){await mkdir(to,{mode:0o700});await visit(from,to);await chmod(to,info.mode&0o755);await syncDirectory(to);}
      else if(info.isSymbolicLink()){
        const target=await realpath(from),root=await realpath(source);
        if(target!==root&&!target.startsWith(`${root}${process.platform==='win32'?'\\':'/'}`))throw recovery('A source link changed outside the application while staging. Both installed and cached copies were preserved.');
        await symlink(await readlink(from),to);
      }else if(info.isFile()&&info.nlink===1&&info.size<=applicationArchiveLimits.fileBytes){
        const handle=await open(from,constants.O_RDONLY|constants.O_NOFOLLOW);
        try{
          const output=await open(to,'wx',0o600);
          try{
            const opened=await handle.stat();if(!same(info,opened)||opened.size!==info.size)throw stale('A source application file changed before copying.');
            const buffer=Buffer.alloc(65_536);let position=0;
            while(position<info.size){
              signal.throwIfAborted();const part=await handle.read(buffer,0,Math.min(buffer.length,info.size-position),position);
              if(!part.bytesRead)throw stale('A source file was truncated during staging.');
              let written=0;
              while(written<part.bytesRead){signal.throwIfAborted();const value=await output.write(buffer,written,part.bytesRead-written,position+written);if(!value.bytesWritten)throw new ApplicationUpdateError('OFE_UPDATE_STORAGE','Application staging could not complete a bounded file write.');written+=value.bytesWritten;}
              position+=part.bytesRead;
            }
            const after=await handle.stat();if(after.size!==info.size||after.mtimeMs!==info.mtimeMs)throw stale('A source application file changed during staging.');
            await output.sync();
          }
          finally{await output.close();}
        }finally{await handle.close();}
        bytes+=info.size;await chmod(to,info.mode&0o755);
      }else throw recovery('The staged application contains an unsupported, linked or oversized regular entry.');
      completed++;if(completed>before.files)throw stale('The source application inventory grew while staging.');progress?.({completed,total:before.files,bytes});
    }
  }
  const target=await lstat(destination);
  if(target.isSymbolicLink()||!target.isDirectory()||(await readdir(destination)).length)throw recovery('Application copying requires this attempt’s empty real staging directory.');
  await visit(source,destination);await syncDirectory(destination);signal.throwIfAborted();
  const after=await hashApplicationTree(destination,signal);
  if(after.sha256!==before.sha256)throw stale('Application bytes or permissions changed while staging. The installed app was not replaced.');
  return after;
}
export class ApplicationInstallation{
  private directory?:string;
  private application?:string;
  private holding=false;
  constructor(readonly options:ApplicationInstallationOptions){}
  private async context(){
    this.directory??=await assertPrivateUpdateDirectory(this.options.directory);
    const parent=await realpath(dirname(resolve(this.options.application)));
    this.application??=join(parent,basename(this.options.application));
    if(!isAbsolute(this.application)||this.application===parent)throw recovery('The fixed installed application root is invalid.');
    const contained=relative(this.application,this.directory);
    if(contained===''||!isAbsolute(contained)&&contained!=='..'&&!contained.startsWith(`..${process.platform==='win32'?'\\':'/'}`))throw recovery('Update/profile storage must remain outside the application bundle. Existing local data was not moved or replaced.');
    return{directory:this.directory,application:this.application,parent};
  }
  async status(){
    const context=await this.context(),record=await readInstallationRecord(context.directory);if(!record)return null;
    const prefix=join(context.parent,`.ofe-update-${record.id}`);
    if(record.application!==context.application||record.platform!==this.options.platform||record.candidate!==`${prefix}.candidate`||record.backup!==`${prefix}.backup`||record.displaced!==`${prefix}.failed`||dirname(record.staging)!==context.directory||!basename(record.staging).startsWith('.extract-')||record.cached!==join(record.staging,record.archive.root)||record.policy.platform!==record.platform)throw recovery('Installation journal paths differ from this fixed app and its owned private staging. No unrelated path was inspected or modified.');
    return record;
  }
  private async current(id:string,states:InstallationRecord['state'][]){
    const value=await this.status();
    if(!value||value.id!==id||!states.includes(value.state))throw stale('This installation attempt changed, finished or was consumed. Inspect current status instead of replaying it.');
    return value;
  }
  private async save(value:InstallationRecord){
    const context=await this.context(),before=await this.status();
    if(before&&before.id===value.id&&before.revision!==value.revision)throw stale('Another process changed this installation journal. Its state was preserved.');
    const next=installationRecordSchema.parse({...value,revision:value.revision+1,updatedAt:new Date().toISOString()});
    await atomicJson(context.directory,'installation.json',next);await this.options.transition?.(next);return next;
  }
  private async writable(record?:InstallationRecord){
    const context=await this.context(),parent=await lstat(context.parent);
    if(parent.isSymbolicLink()||!parent.isDirectory()||process.platform!=='win32'&&(parent.uid!==process.getuid?.()||(parent.mode&0o022)!==0)||record&&!same(parent,record.parentIdentity))throw new ApplicationUpdateError('OFE_UPDATE_PERMISSIONS','Archive replacement requires this user’s unchanged, writable installation parent. Use the approved native installer for an administrator-managed app; no elevation or alternate path was attempted.');
    return parent;
  }
  private async exclusive<T>(id:string,action:()=>Promise<T>):Promise<T>{
    if(this.holding)return action();
    const context=await this.context();await this.writable();
    const path=installationLockPath(context.application);let handle;
    try{handle=await open(path,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);}
    catch(error){
      if(!error||typeof error!=='object'||!('code'in error)||error.code!=='EEXIST')throw error;
      const before=await lstat(path),raw=installationLeaseSchema.safeParse(await privateJson(path,8192));
      if(!raw.success||live(raw.data.pid)||raw.data.directory!==context.directory)throw new ApplicationUpdateError('OFE_UPDATE_BUSY','This installation has an active or unverifiable updater, possibly from another profile. Close or recover that original profile; its lock was preserved.');
      const after=await lstat(path);if(!same(before,after))throw recovery('The installation lock changed during dead-owner inspection.');
      await unlink(path);handle=await open(path,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);
    }
    const identity=await handle.stat();let outcome:{ok:true;value:T}|{ok:false;error:unknown};
    try{
      await handle.writeFile(JSON.stringify({format:'open-field-engineer-installation-lock',schemaVersion:1,pid:process.pid,id,directory:context.directory}));await handle.sync();this.holding=true;
      outcome={ok:true,value:await action()};
    }catch(error){outcome={ok:false,error};}
    await handle.close();this.holding=false;
    try{const current=await lstat(path);if(!same(current,identity))throw recovery('The owned installation lock changed before release. Its replacement was preserved.');await unlink(path);}
    catch(error){outcome={ok:false,error:outcome.ok?error:new AggregateError([outcome.error,error],'Installation operation and lock release failed.',{cause:error})};}
    if(!outcome.ok)throw outcome.error;return outcome.value;
  }
  private async assertTree(path:string,snapshot:z.infer<typeof snapshotSchema>,signal:AbortSignal,code:'OFE_UPDATE_STALE'|'OFE_UPDATE_RECOVERY'='OFE_UPDATE_STALE'){
    const actual=await hashApplicationTree(path,signal);
    if(actual.sha256!==snapshot.sha256||!same(actual.identity,snapshot.identity))throw new ApplicationUpdateError(code,'The pinned application tree changed. Both versions were preserved; no unexpected files were replaced.');
    return actual;
  }
  private candidateSnapshot(record:InstallationRecord){
    if(!record.candidateIdentity)throw recovery('The staged application lost its pinned directory identity. Both copies were preserved.');
    return{...record.payload,identity:record.candidateIdentity};
  }
  private async absentDestination(path:string){
    try{await lstat(path);}catch(error){if(absent(error))return;throw error;}
    throw recovery('An exact recovery destination already exists. It was preserved instead of overwritten.');
  }
  // TUF authorization is a caller prerequisite; this digest binds the local transaction, not publisher identity.
  async prepare(file:string,target:{version:string;sha256:string;bytes:number;archive:UpdateArchive;policy:UpdatePolicy},signal:AbortSignal=new AbortController().signal){
    const context=await this.context(),before=await this.status();
    const policy=updatePolicySchema.parse(target.policy),archive=updateArchiveSchema.parse(target.archive);
    if(policy.delivery!=='archive'||policy.platform!==this.options.platform)throw stale('The authorized archive policy differs from this installed platform.');
    const bound=await hashApplicationArchive(file,signal);
    if(bound.sha256!==target.sha256||bound.bytes!==target.bytes)throw stale('The selected archive differs from its exact authorized length/digest.');
    if(before?.state==='prepared'&&before.version===target.version&&before.sha256===target.sha256&&before.archiveBytes===target.bytes&&JSON.stringify(before.policy)===JSON.stringify(policy)){
      await this.assertTree(before.application,before.previous,signal);await this.assertTree(before.cached,before.payload,signal);
      await this.options.verify(before.cached,policy,signal);return before;
    }
    if(before&&!['accepted','rolled-back'].includes(before.state))throw new ApplicationUpdateError('OFE_UPDATE_BUSY','An unfinished installation attempt requires explicit recovery before preparing another one.');
    const previousVersion=await readApplicationVersion(context.application,this.options.platform);
    if(previousVersion!==this.options.version)throw stale('The installed app changed before archive preparation.');
    const previous=await hashApplicationTree(context.application,signal),parent=await lstat(context.parent);
    const extracted=await extractApplicationArchive(file,context.directory,archive,{signal,progress:this.options.progress});
    try{
      if(await readApplicationVersion(extracted.application,this.options.platform)!==target.version)throw stale('The real embedded package version differs from the authorized target version.');
      await this.options.verify(extracted.application,policy,signal);const payload=await hashApplicationTree(extracted.application,signal),id=randomUUID(),prefix=join(context.parent,`.ofe-update-${id}`),now=new Date().toISOString();
      const record=installationRecordSchema.parse({
        format:'open-field-engineer-installation',schemaVersion:1,id,revision:1,state:'prepared',
        application:context.application,parentIdentity:{dev:parent.dev,ino:parent.ino},platform:this.options.platform,
        version:target.version,previousVersion,sha256:bound.sha256,archiveBytes:bound.bytes,archive,policy,previous,payload,
        staging:extracted.staging,stagingIdentity:extracted.identity,cached:extracted.application,
        candidate:`${prefix}.candidate`,backup:`${prefix}.backup`,displaced:`${prefix}.failed`,preparedAt:now,updatedAt:now,
      });
      if(before){const history=await assertPrivateUpdateDirectory(join(context.directory,'history'));await atomicJson(history,`${before.id}.json`,before);}
      return this.save(record);
    }catch(error){try{await discardExtractedApplication(extracted);}catch(cleanupError){throw recovery('Archive preparation failed and its exact owned staging could not be released.',{cause:new AggregateError([error,cleanupError],'Archive preparation cleanup failed.',{cause:cleanupError})});}throw error;}
  }
  async stage(id:string,restart?:z.infer<typeof restartSchema>,signal:AbortSignal=new AbortController().signal){
    return this.exclusive(id,async()=>{
      let record=await this.current(id,['prepared']);await this.writable(record);
      await this.assertTree(record.application,record.previous,signal);await this.assertTree(record.cached,record.payload,signal);
      const space=await statfs(dirname(record.application));
      if(BigInt(space.bavail)*BigInt(space.bsize)<BigInt(record.payload.bytes)+BigInt(record.previous.bytes)+BigInt(record.archiveBytes))throw new ApplicationUpdateError('OFE_UPDATE_SPACE','There is not enough installation-volume space for the staged app, isolated updater runtime and retained recovery copy. Free space without deleting app/profile data.');
      await mkdir(record.candidate,{mode:0o700});const candidateIdentity=await lstat(record.candidate);
      record=await this.save({...record,state:'staging',candidateIdentity:{dev:candidateIdentity.dev,ino:candidateIdentity.ino},...(restart?{restart}:{} )});
      const copied=await copyApplicationTree(record.cached,record.candidate,signal,this.options.progress);
      if(copied.sha256!==record.payload.sha256)throw stale('The staged app no longer matches the verified cached payload.');
      await this.options.verify(record.candidate,record.policy,signal);signal.throwIfAborted();
      return this.save({...record,state:'staged'});
    });
  }
  async bindRestart(id:string,input:NonNullable<InstallationRecord['restart']>){
    return this.exclusive(id,async()=>{
      const record=await this.current(id,['prepared','staging','staged','applying','old-moved','awaiting-ready','recovery-required']),restart=restartSchema.parse(input);
      if(record.restart&&(record.restart.profile!==restart.profile||record.restart.origin!==restart.origin))throw new ApplicationUpdateError('OFE_UPDATE_SCOPE','Use this attempt’s original local profile and server origin before recovery. No cookie, profile or source authority was retargeted.');
      return this.save({...record,restart});
    });
  }
  async registerRecoveryRuntime(id:string,value:NonNullable<InstallationRecord['recoveryRuntime']>){
    const record=await this.current(id,['prepared','staging','staged','applying','old-moved','awaiting-ready','recovery-required']),context=await this.context();
    const outer=dirname(value.root),layout=record.archive,resources=record.platform==='darwin'?'Contents/Resources':'resources';
    if(dirname(outer)!==context.directory||!basename(outer).startsWith(`.runner-${id}-`)||basename(value.root)!==layout.root||value.executable!==join(value.root,...layout.executable.split('/'))||value.helper!==join(value.root,resources,'update-helper.cjs')||![record.previous.sha256,record.payload.sha256].includes(value.sourceSha256))throw recovery('The retained recovery runtime differs from this exact owned installation attempt.');
    return this.save({...record,recoveryRuntime:value});
  }
  async apply(id:string,signal:AbortSignal=new AbortController().signal){
    return this.exclusive(id,async()=>{
      let record=await this.validateStaged(id,[],signal);
      await this.absentDestination(record.backup);
      record=await this.save({...record,state:'applying'});
      try{
        await rename(record.application,record.backup);await syncDirectory(dirname(record.application));record=await this.save({...record,state:'old-moved'});
        await rename(record.candidate,record.application);await syncDirectory(dirname(record.application));record=await this.save({...record,state:'awaiting-ready'});return record;
      }catch(error){
        try{await this.rollbackUnlocked(id,new AbortController().signal);}
        catch(restoreError){throw recovery('Application replacement failed and recovery could not be completed. Both exact copies and the journal were preserved for operator recovery.',{cause:new AggregateError([error,restoreError],'Replacement and recovery failed.',{cause:restoreError})});}
        throw new ApplicationUpdateError('OFE_UPDATE_REPLACEMENT','Application replacement failed; the unchanged previous app was restored. Inspect storage before a new exact update request.',{cause:error});
      }
    });
  }
  async validateStaged(id:string,allowedPids:number[]=[],signal:AbortSignal=new AbortController().signal){
    const record=await this.current(id,['staged']);await this.writable(record);
    await this.options.ensureUnused(record.application,allowedPids,signal);
    await this.assertTree(record.application,record.previous,signal);
    await this.assertTree(record.candidate,this.candidateSnapshot(record),signal);
    await this.options.verify(record.candidate,record.policy,signal);signal.throwIfAborted();return record;
  }
  async validateRecovery(id:string,allowedPids:number[]=[],signal:AbortSignal=new AbortController().signal){
    const record=await this.current(id,['prepared','staging','staged','applying','old-moved','awaiting-ready','recovery-required']);
    await this.writable(record);await this.options.ensureUnused(record.application,allowedPids,signal);
    let backupExists=true;try{await lstat(record.backup);}catch(error){if(absent(error))backupExists=false;else throw error;}
    if(backupExists){await this.options.ensureUnused(record.backup,allowedPids,signal);await this.assertTree(record.backup,record.previous,signal,'OFE_UPDATE_RECOVERY');}
    else await this.assertTree(record.application,record.previous,signal,'OFE_UPDATE_RECOVERY');
    return record;
  }
  async acknowledge(id:string,signal:AbortSignal=new AbortController().signal){
    const record=await this.current(id,['awaiting-ready']);
    if(this.options.version!==record.version||await readApplicationVersion(record.application,record.platform)!==record.version)throw stale('Only the exact newly installed application version can acknowledge healthy startup.');
    await this.assertTree(record.application,this.candidateSnapshot(record),signal);
    await this.options.verify(record.application,record.policy,signal);
    const context=await this.context();await atomicJson(context.directory,`ready-${id}.json`,{id,version:record.version,sha256:record.payload.sha256,at:new Date().toISOString(),pid:process.pid,startedAt:new Date(performance.timeOrigin).toISOString()});return record;
  }
  async accept(id:string,signal:AbortSignal=new AbortController().signal){
    return this.exclusive(id,async()=>{
      const record=await this.current(id,['awaiting-ready']);
      if(!await this.hasAcknowledgement(id,false))throw stale('The new app has not acknowledged an exact healthy startup. Its recovery copy remains retained.');
      await this.assertTree(record.application,this.candidateSnapshot(record),signal);
      return this.save({...record,state:'accepted',restartConfirmedAt:new Date().toISOString()});
    });
  }
  async hasAcknowledgement(id:string,restored:boolean){
    const record=await this.current(id,restored?['rolled-back']:['awaiting-ready']),context=await this.context();
    const raw=await privateJson(join(context.directory,`${restored?'restored':'ready'}-${id}.json`),1024);
    if(raw===null)return false;
    const valid=z.object({id:z.literal(id),version:z.literal(restored?record.previousVersion:record.version),sha256:z.literal(restored?record.previous.sha256:record.payload.sha256),at:z.iso.datetime(),pid:z.number().int().positive().optional(),startedAt:z.iso.datetime().optional()}).strict().safeParse(raw);
    if(!valid.success)throw recovery('The startup acknowledgement is malformed or names different app bytes. It was preserved; no healthy restart was claimed.');
    return true;
  }
  async acknowledgeRestored(id:string,signal:AbortSignal=new AbortController().signal){
    const record=await this.current(id,['rolled-back']);
    if(this.options.version!==record.previousVersion||await readApplicationVersion(record.application,record.platform)!==record.previousVersion)throw stale('Only the exact restored application can acknowledge recovery startup.');
    await this.assertTree(record.application,record.previous,signal,'OFE_UPDATE_RECOVERY');await this.options.verify(record.application,record.policy,signal);
    const context=await this.context();await atomicJson(context.directory,`restored-${id}.json`,{id,version:record.previousVersion,sha256:record.previous.sha256,at:new Date().toISOString(),pid:process.pid,startedAt:new Date(performance.timeOrigin).toISOString()});return record;
  }
  async confirmRestored(id:string,failureCode='OFE_UPDATE_USER_RECOVERY'){
    const record=await this.current(id,['rolled-back']);
    if(!await this.hasAcknowledgement(id,true))throw recovery('Previous app files were restored, but its actual startup is not confirmed.');
    return this.save({...record,restartConfirmedAt:new Date().toISOString(),failureCode});
  }
  async requireRecovery(id:string,code:string){
    const record=await this.current(id,['prepared','staging','staged','applying','old-moved','awaiting-ready','rolled-back','recovery-required']);
    return this.save({...record,state:'recovery-required',failureCode:code});
  }
  async recordLaunch(id:string,child:InstallationChild,restored:boolean){
    const record=await this.current(id,restored?['rolled-back']:['awaiting-ready']);
    return this.save({...record,launched:{pid:child.pid,spawnedAt:new Date().toISOString(),restored}});
  }
  private async rollbackUnlocked(id:string,signal:AbortSignal){
    let record=await this.current(id,['prepared','staging','staged','applying','old-moved','awaiting-ready','recovery-required']);await this.writable(record);
    await this.options.ensureUnused(record.application,[],signal);
    let backupExists=true;try{await lstat(record.backup);}catch(error){if(absent(error))backupExists=false;else throw error;}
    if(backupExists){
      await this.options.ensureUnused(record.backup,[],signal);
      await this.assertTree(record.backup,record.previous,signal,'OFE_UPDATE_RECOVERY');
      await this.options.verify(record.backup,record.policy,signal);
      let installedExists=true;try{await lstat(record.application);}catch(error){if(absent(error))installedExists=false;else throw error;}
      if(installedExists){
        await this.assertTree(record.application,this.candidateSnapshot(record),signal,'OFE_UPDATE_RECOVERY');
        await this.absentDestination(record.displaced);
        await rename(record.application,record.displaced);
      }
      await rename(record.backup,record.application);await syncDirectory(dirname(record.application));
      if(await readApplicationVersion(record.application,record.platform)!==record.previousVersion)throw recovery('The restored application did not report the pinned previous version.');
    }else await this.assertTree(record.application,record.previous,signal,'OFE_UPDATE_RECOVERY');
    record=await this.save({...record,state:'rolled-back'});return record;
  }
  rollback(id:string,signal:AbortSignal=new AbortController().signal){return this.exclusive(id,()=>this.rollbackUnlocked(id,signal));}
  async runExclusive<T>(id:string,action:(installation:ApplicationInstallation)=>Promise<T>){return this.exclusive(id,()=>action(this));}
}
export async function runInstallationLifecycle(installation:ApplicationInstallation,id:string,mode:'apply'|'rollback',runtime:InstallationRuntime,options:{signal?:AbortSignal;startupTimeoutMs?:number;pollMs?:number}={}){
  const signal=options.signal??new AbortController().signal,timeout=options.startupTimeoutMs??120_000,poll=options.pollMs??100;
  if(!Number.isInteger(timeout)||timeout<1||timeout>120_000||!Number.isInteger(poll)||poll<1||poll>1000)throw recovery('The bounded updater startup-watch policy is invalid.');
  const wait=async(child:InstallationChild,restored:boolean)=>{
    const deadline=performance.now()+timeout;
    while(performance.now()<deadline){
      signal.throwIfAborted();if(await installation.hasAcknowledgement(id,restored))return'ready';
      if(child.exited())return'exited';await delay(poll,undefined,{signal});
    }return'timeout';
  };
  return installation.runExclusive(id,async current=>{
    const before=await current.status();if(!before||before.id!==id)throw stale('The exact updater attempt no longer exists.');
    const ready=mode==='apply'?await current.validateStaged(id,before.restart?.ownedPids??[],signal):await current.validateRecovery(id,before.restart?.ownedPids??[],signal);
    await runtime.ready(ready);await runtime.waitForParent(ready,signal);signal.throwIfAborted();
    const restoreAndLaunch=async(failureCode:string,alreadyRestored?:InstallationRecord)=>{
      const restored=alreadyRestored??await current.rollback(id,signal);
      let child:InstallationChild;
      try{child=await runtime.launch(restored,true);await current.recordLaunch(id,child,true);}
      catch(error){await current.requireRecovery(id,'OFE_UPDATE_RESTART');throw recovery('The previous app was restored, but the OS refused its restart. Launch it manually after inspecting diagnostics; no automatic retry occurred.',{cause:error});}
      const outcome=await wait(child,true);
      if(outcome!=='ready'){await current.requireRecovery(id,'OFE_UPDATE_RESTART');throw recovery('Previous application files were restored, but its restart was not confirmed. Inspect the retained copies and launch the original app manually; no blind restart retry occurred.');}
      return current.confirmRestored(id,failureCode);
    };
    if(mode==='apply'){
      let applied:InstallationRecord;
      try{applied=await current.apply(id,signal);}
      catch(error){
        const state=await current.status();
        if(state?.state==='rolled-back')return restoreAndLaunch('OFE_UPDATE_REPLACEMENT',state);
        await current.requireRecovery(id,'OFE_UPDATE_REPLACEMENT');throw recovery('Replacement could not finish. The exact journal and application copies were retained; no restart was claimed.',{cause:error});
      }
      let child:InstallationChild;
      try{child=await runtime.launch(applied,false);await current.recordLaunch(id,child,false);}
      catch(error){
        try{return await restoreAndLaunch('OFE_UPDATE_STARTUP');}
        catch(restoreError){throw recovery('The OS refused the new client and recovery could not be confirmed. Preserve both app copies and inspect the private journal.',{cause:new AggregateError([error,restoreError],'New-client launch and recovery failed.',{cause:restoreError})});}
      }
      const outcome=await wait(child,false);
      if(outcome==='ready')return current.accept(id,signal);
      if(outcome==='timeout'){await current.requireRecovery(id,'OFE_UPDATE_STARTUP');throw recovery('The new client is still running without an exact healthy-startup acknowledgement. It was not terminated or overwritten; close it and use explicit recovery.');}
      return restoreAndLaunch('OFE_UPDATE_STARTUP');
    }
    return restoreAndLaunch('OFE_UPDATE_USER_RECOVERY');
  });
}
