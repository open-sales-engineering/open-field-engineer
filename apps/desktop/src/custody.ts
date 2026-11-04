import {createCipheriv,createDecipheriv,randomBytes,randomUUID,scrypt,createHash} from 'node:crypto';
import {constants} from 'node:fs';
import {mkdir,lstat,realpath,open,rename,rm,opendir} from 'node:fs/promises';
import {join} from 'node:path';
import {z} from 'zod';
import {custodyScopeSchema,custodyProfileSchema,offlineSnapshotSchema,type CustodyScope,type CustodyProfile,type OfflineSnapshot} from '@ofe/contracts/domain';
import {NativeError} from './native-files.js';

const encoded=z.string().regex(/^[A-Za-z0-9_-]+$/);
const sealed=z.object({iv:encoded,tag:encoded,body:z.string().max(12_000_000)}).strict();
const wrap=z.object({salt:encoded,value:sealed}).strict();
const diskSchema=z.object({
  format:z.literal('open-field-engineer-device-profile'),schemaVersion:z.literal(1),
  id:z.uuid(),scope:custodyScopeSchema,version:z.number().int().positive(),generation:z.uuid(),
  hint:z.string().max(240),password:wrap,recovery:wrap,snapshot:sealed.optional(),
  snapshotAt:z.iso.datetime().optional(),createdAt:z.iso.datetime(),updatedAt:z.iso.datetime(),
}).strict();
type Disk=z.infer<typeof diskSchema>;
type Sealed=z.infer<typeof sealed>;
const digest=(value:string)=>createHash('sha256').update(value).digest('hex');
const sameScope=(left:CustodyScope,right:CustodyScope)=>left.origin===right.origin&&left.userId===right.userId&&left.workspaceId===right.workspaceId;
const kdf=(password:string,salt:Buffer)=>new Promise<Buffer>((resolve,reject)=>scrypt(password,salt,32,{N:131072,r:8,p:1,maxmem:160*1024*1024},(error,value)=>{if(error)reject(error);else resolve(value);}));
function password(value:string){if(value.length<12||value.length>1024)throw new NativeError('OFE_CUSTODY_PASSPHRASE','Use a passphrase from 12 to 1,024 characters. It is never sent to the server or a model.');}
function context(profile:Pick<Disk,'id'|'scope'|'generation'>,purpose:'password'|'recovery'|'snapshot'){return JSON.stringify({format:'ofe-device-v1',id:profile.id,origin:profile.scope.origin,userId:profile.scope.userId,workspaceId:profile.scope.workspaceId,purpose,generation:purpose==='snapshot'?undefined:profile.generation});}
function seal(key:Buffer,plain:Buffer,aad:string):Sealed{
  const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv);cipher.setAAD(Buffer.from(aad));const body=Buffer.concat([cipher.update(plain),cipher.final()]);
  return{iv:iv.toString('base64url'),tag:cipher.getAuthTag().toString('base64url'),body:body.toString('base64url')};
}
function unseal(key:Buffer,value:Sealed,aad:string):Buffer{
  const iv=Buffer.from(value.iv,'base64url'),tag=Buffer.from(value.tag,'base64url'),body=Buffer.from(value.body,'base64url');
  if(iv.length!==12||tag.length!==16||body.length>8_388_608)throw new NativeError('OFE_CUSTODY_INTEGRITY','The encrypted profile does not match the supported authenticated format.');
  const cipher=createDecipheriv('aes-256-gcm',key,iv);cipher.setAAD(Buffer.from(aad));cipher.setAuthTag(tag);return Buffer.concat([cipher.update(body),cipher.final()]);
}
export class DeviceCustody{
  private anchor?:{path:string;dev:number;ino:number};
  private active?:{id:string;key:Buffer;generation:string;scope:CustodyScope};
  private tail:Promise<void>=Promise.resolve();
  private waiting=0;
  private epoch=0;
  private readonly attempts=new Map<string,{count:number;until:number}>();
  constructor(readonly directory:string){}
  private serial<T>(action:()=>Promise<T>){
    if(this.waiting>=3)return Promise.reject(new NativeError('OFE_CUSTODY_BUSY','At most three native profile operations may be pending. Wait for the current operation.'));
    this.waiting++;const epoch=this.epoch,operation=this.tail.then(()=>{this.current(epoch);return action();});this.tail=operation.then(()=>{this.waiting--;},()=>{this.waiting--;});return operation;
  }
  async initialize(){
    await mkdir(this.directory,{recursive:true,mode:0o700});const info=await lstat(this.directory);
    if(info.isSymbolicLink()||!info.isDirectory()||process.platform!=='win32'&&(info.mode&0o077)!==0)throw new NativeError('OFE_CUSTODY_STORAGE','Encrypted profiles require a dedicated private real directory.');
    this.anchor={path:await realpath(this.directory),dev:info.dev,ino:info.ino};
  }
  private async root(){
    const info=await lstat(this.directory);
    if(!this.anchor||info.isSymbolicLink()||!info.isDirectory()||info.dev!==this.anchor.dev||info.ino!==this.anchor.ino||await realpath(this.directory)!==this.anchor.path||process.platform!=='win32'&&(info.mode&0o077)!==0)throw new NativeError('OFE_CUSTODY_STORAGE','The original encrypted-profile directory changed. Inspect it before recovery.');
    return this.anchor.path;
  }
  private async read(id:string){
    z.uuid().parse(id);const path=join(await this.root(),`${id}.json`),before=await lstat(path);
    if(!before.isFile()||before.isSymbolicLink()||before.nlink!==1||before.size>12_500_000||process.platform!=='win32'&&(before.mode&0o077)!==0)throw new NativeError('OFE_CUSTODY_STORAGE','Encrypted profile storage is linked, public or exceeds the supported budget.');
    const handle=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW);
    try{
      const current=await handle.stat();if(current.dev!==before.dev||current.ino!==before.ino)throw new NativeError('OFE_CUSTODY_CONFLICT','The profile changed during inspection.');
      const bytes=Buffer.alloc(before.size+1);let length=0;while(length<bytes.length){const part=await handle.read(bytes,length,bytes.length-length,length);if(!part.bytesRead)break;length+=part.bytesRead;}
      const after=await handle.stat();if(length!==before.size||after.size!==before.size||after.mtimeMs!==before.mtimeMs)throw new NativeError('OFE_CUSTODY_CONFLICT','The profile changed while being read.');
      let raw:unknown;try{raw=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(0,length)));}catch{throw new NativeError('OFE_CUSTODY_INTEGRITY','The encrypted profile is malformed. Preserve it for recovery instead of replacing it.');}
      const parsed=diskSchema.safeParse(raw);if(!parsed.success||parsed.data.id!==id)throw new NativeError('OFE_CUSTODY_INTEGRITY','The encrypted profile does not match this native client.');return{profile:parsed.data,hash:digest(JSON.stringify(parsed.data))};
    }finally{await handle.close();}
  }
  private async all(){
    const profiles:Disk[]=[];for await(const entry of await opendir(await this.root())){
      if(entry.name.startsWith('.'))continue;
      if(!entry.isFile()||!/^[a-f0-9-]{36}\.json$/i.test(entry.name))throw new NativeError('OFE_CUSTODY_STORAGE','Unexpected encrypted-profile storage requires operator inspection.');
      profiles.push((await this.read(entry.name.slice(0,-5))).profile);if(profiles.length>32)throw new NativeError('OFE_CUSTODY_LIMIT','This device profile inventory exceeds 32 entries.');
    }return profiles;
  }
  private dto(profile:Disk):CustodyProfile{return custodyProfileSchema.parse({id:profile.id,scope:profile.scope,version:profile.version,hint:profile.hint,locked:this.active?.id!==profile.id||this.active.generation!==profile.generation,snapshotAt:profile.snapshotAt,createdAt:profile.createdAt,updatedAt:profile.updatedAt});}
  private async save(profile:Disk,previousHash?:string){
    const root=await this.root(),path=join(root,`${profile.id}.json`),temporary=join(root,`.custody-${randomUUID()}.tmp`);
    if(previousHash){if((await this.read(profile.id)).hash!==previousHash)throw new NativeError('OFE_CUSTODY_CONFLICT','A newer or external profile version was preserved. Reload before changing it.');}
    else{try{await lstat(path);throw new NativeError('OFE_CUSTODY_CONFLICT','A profile already exists at this identity.');}catch(error){if(!error||typeof error!=='object'||!('code'in error)||error.code!=='ENOENT')throw error;}}
    const serialized=JSON.stringify(diskSchema.parse(profile));if(Buffer.byteLength(serialized)>12_500_000)throw new NativeError('OFE_CUSTODY_LIMIT','The encrypted profile exceeds its explicit storage budget.');
    try{
      const handle=await open(temporary,'wx',0o600);try{await handle.writeFile(serialized,'utf8');await handle.sync();}finally{await handle.close();}
      if(previousHash&&(await this.read(profile.id)).hash!==previousHash)throw new NativeError('OFE_CUSTODY_CONFLICT','The original profile changed before commit. Both intents were preserved.');
      await rename(temporary,path);
    }finally{await rm(temporary,{force:true});}
  }
  private throttle(id:string){
    const now=Date.now(),current=this.attempts.get(id);if(current&&current.until>now&&current.count>=5)throw new NativeError('OFE_CUSTODY_RATE_LIMIT','Too many unlock/recovery attempts. Wait one minute before trying again.');
    this.attempts.set(id,current&&current.until>now?{...current,count:current.count+1}:{count:1,until:now+60_000});
  }
  private async unwrap(profile:Disk,secret:string,kind:'password'|'recovery'){
    this.throttle(profile.id);const wrapped=profile[kind],salt=Buffer.from(wrapped.salt,'base64url');if(salt.length!==24)throw new NativeError('OFE_CUSTODY_INTEGRITY','The encrypted key derivation format is invalid.');
    const derived=await kdf(secret,salt);
    try{const key=unseal(derived,wrapped.value,context(profile,kind));if(key.length!==32){key.fill(0);throw new Error('Invalid data key');}return key;}
    catch{throw new NativeError(kind==='password'?'OFE_CUSTODY_PASSPHRASE':'OFE_CUSTODY_RECOVERY','The passphrase/recovery kit or encrypted profile integrity could not be verified. No data was replaced.');}
    finally{derived.fill(0);}
  }
  private async wraps(profile:Pick<Disk,'id'|'scope'|'generation'>,key:Buffer,passphrase:string){
    const recoveryKit=`ofe-recovery-v1.${randomBytes(32).toString('base64url')}`;
    const wrapKey=async(secret:string,purpose:'password'|'recovery')=>{const salt=randomBytes(24),derived=await kdf(secret,salt);try{return{salt:salt.toString('base64url'),value:seal(derived,key,context(profile,purpose))};}finally{derived.fill(0);}};
    return{password:await wrapKey(passphrase,'password'),recovery:await wrapKey(recoveryKit,'recovery'),recoveryKit};
  }
  private clearKey(){this.active?.key.fill(0);this.active=undefined;}
  private current(epoch:number){if(epoch!==this.epoch)throw new NativeError('OFE_CUSTODY_LOCKED','The device was locked or its scope changed during this operation. Reload the protected profile before continuing.');}
  lock(){this.epoch++;this.clearKey();}
  bindScope(scope:CustodyScope){if(this.active&&!sameScope(this.active.scope,scope))this.lock();}
  isUnlocked(id:string){return this.active?.id===id;}
  async profiles(){return this.serial(async()=>{return(await this.all()).map(profile=>this.dto(profile));});}
  async status(scope:CustodyScope){return this.serial(async()=>{const profile=(await this.all()).find(profile=>sameScope(profile.scope,scope));return profile?this.dto(profile):null;});}
  async setup(scope:CustodyScope,passphrase:string,hint:string){
    password(passphrase);custodyScopeSchema.parse(scope);
    return this.serial(async()=>{
      const epoch=this.epoch;
      const profiles=await this.all();if(profiles.some(profile=>sameScope(profile.scope,scope)))throw new NativeError('OFE_CUSTODY_EXISTS','This owner/workspace already has an encrypted local profile. Unlock or recover it instead of replacing it.');
      if(profiles.length>=32)throw new NativeError('OFE_CUSTODY_LIMIT','This device already has 32 protected workspace profiles. Export/remove an old profile explicitly before creating another.');
      const key=randomBytes(32),now=new Date().toISOString(),identity={id:randomUUID(),scope,generation:randomUUID()};
      try{
        const wrapped=await this.wraps(identity,key,passphrase),profile=diskSchema.parse({...identity,format:'open-field-engineer-device-profile',schemaVersion:1,version:1,hint,password:wrapped.password,recovery:wrapped.recovery,createdAt:now,updatedAt:now});this.current(epoch);await this.save(profile);this.current(epoch);this.clearKey();this.active={id:profile.id,key,generation:profile.generation,scope:profile.scope};return{profile:this.dto(profile),recoveryKit:wrapped.recoveryKit};
      }catch(error){key.fill(0);throw error;}
    });
  }
  async unlock(id:string,passphrase:string,scope?:CustodyScope){
    password(passphrase);return this.serial(async()=>{const epoch=this.epoch,{profile}=await this.read(id);if(scope&&!sameScope(profile.scope,scope))throw new NativeError('OFE_CUSTODY_SCOPE','This encrypted profile belongs to a different original server/user/workspace.');const key=await this.unwrap(profile,passphrase,'password');try{this.current(epoch);this.clearKey();this.active={id,key,generation:profile.generation,scope:profile.scope};this.attempts.delete(id);return{profile:this.dto(profile)};}catch(error){key.fill(0);throw error;}});
  }
  async change(id:string,version:number,current:string,passphrase:string,hint:string,scope:CustodyScope){
    password(current);password(passphrase);return this.rotate(id,version,current,'password',passphrase,hint,scope);
  }
  async recover(id:string,version:number,recoveryKit:string,passphrase:string,hint:string){
    password(passphrase);if(!/^ofe-recovery-v1\.[A-Za-z0-9_-]{43}$/.test(recoveryKit))throw new NativeError('OFE_CUSTODY_RECOVERY','The recovery kit format is invalid.');return this.rotate(id,version,recoveryKit,'recovery',passphrase,hint);
  }
  private rotate(id:string,version:number,secret:string,kind:'password'|'recovery',passphrase:string,hint:string,scope?:CustodyScope){
    return this.serial(async()=>{
      const epoch=this.epoch;
      const original=await this.read(id),old=original.profile;
      if(old.version!==version||scope&&!sameScope(old.scope,scope))throw new NativeError('OFE_CUSTODY_CONFLICT','The encrypted profile version or original owner scope changed. Reload before recovery.');
      const key=await this.unwrap(old,secret,kind);
      try{
        const identity={id:old.id,scope:old.scope,generation:randomUUID()},wrapped=await this.wraps(identity,key,passphrase),profile=diskSchema.parse({...old,...identity,version:old.version+1,hint,password:wrapped.password,recovery:wrapped.recovery,updatedAt:new Date().toISOString()});this.current(epoch);await this.save(profile,original.hash);this.current(epoch);this.clearKey();this.active={id,key,generation:profile.generation,scope:profile.scope};this.attempts.delete(id);return{profile:this.dto(profile),recoveryKit:wrapped.recoveryKit};
      }catch(error){key.fill(0);throw error;}
    });
  }
  async capture(id:string,version:number,input:OfflineSnapshot,scope:CustodyScope){
    const snapshot=offlineSnapshotSchema.parse(input);
    return this.serial(async()=>{
      const epoch=this.epoch;
      const original=await this.read(id),profile=original.profile;
      if(profile.version!==version||!sameScope(profile.scope,scope)||!sameScope(snapshot.scope,scope))throw new NativeError('OFE_CUSTODY_SCOPE','The snapshot, current profile version or original owner/workspace scope changed.');
      if(!this.active||this.active.id!==id||this.active.generation!==profile.generation)throw new NativeError('OFE_CUSTODY_LOCKED','Unlock this exact encrypted local profile before storing an offline snapshot.');
      const plain=Buffer.from(JSON.stringify(snapshot));if(plain.length>8_388_608)throw new NativeError('OFE_CUSTODY_LIMIT','This offline snapshot exceeds 8 MB. Select a narrower customer/document scope; no records were truncated.');
      try{const updated=diskSchema.parse({...profile,version:profile.version+1,snapshot:seal(this.active.key,plain,context(profile,'snapshot')),snapshotAt:snapshot.capturedAt,updatedAt:new Date().toISOString()});this.current(epoch);await this.save(updated,original.hash);this.current(epoch);return{profile:this.dto(updated)};}finally{plain.fill(0);}
    });
  }
  async snapshot(id:string){
    return this.serial(async()=>{const{profile}=await this.read(id);if(!this.active||this.active.id!==id||this.active.generation!==profile.generation)throw new NativeError('OFE_CUSTODY_LOCKED','Unlock the original local profile before reading offline data.');if(!profile.snapshot)throw new NativeError('OFE_CUSTODY_EMPTY','This profile has no explicitly captured offline snapshot.');
      let plain:Buffer|undefined;try{plain=unseal(this.active.key,profile.snapshot,context(profile,'snapshot'));const result=offlineSnapshotSchema.parse(JSON.parse(plain.toString('utf8')));if(!sameScope(result.scope,profile.scope))throw new Error('Snapshot scope differs');return result;}catch{throw new NativeError('OFE_CUSTODY_INTEGRITY','The encrypted offline snapshot could not be verified. It was not replaced or relabeled.');}finally{plain?.fill(0);}});
  }
}
