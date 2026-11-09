import {AsyncLocalStorage} from 'node:async_hooks';
import {randomUUID} from 'node:crypto';
import {constants,type Stats} from 'node:fs';
import {mkdir,lstat,realpath,open,rename,unlink,readdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {z} from 'zod';
import {operationalRecordSchema,publicOperationalRecordSchema,operationalExportSchema,operationalLogOptionsSchema,operationalLogDirectorySchema,type OperationalRecord,type OperationalScope,type RuntimeDiagnostics} from '@ofe/contracts/domain';

export class OperationalLogError extends Error{
  readonly status=503;
  constructor(readonly code:string,message:string){super(message);this.name='OperationalLogError';}
}
type Write=Omit<OperationalRecord,'at'|'runtimeId'|'source'>;
export type OperationalLogOptions=z.input<typeof operationalLogOptionsSchema>;
export interface OperationalContext{logger?:OperationalLog;scope?:OperationalScope;requestId?:string;jobId?:string;}
const context=new AsyncLocalStorage<OperationalContext>();
export function withOperationalContext<T>(value:OperationalContext,action:()=>T):T{return context.run(value,action);}
export const currentOperationalContext=()=>context.getStore();
export function operationalLogDirectory(base:string,override?:string){
  if(override!==undefined&&!operationalLogDirectorySchema.safeParse(override).success)throw new OperationalLogError('OFE_LOG_CONFIG','The explicit log directory is invalid. It was not redirected to another location.');
  return resolve(base,override??'logs');
}
const absent=(error:unknown)=>error&&typeof error==='object'&&'code'in error&&error.code==='ENOENT';
const day=86_400_000;
const queues=new Map<string,{tail:Promise<void>;pending:number}>();
const writerSchema=z.object({pid:z.number().int().positive().max(2_147_483_647),runtimeId:z.uuid(),startedAt:z.iso.datetime()}).strict();
const ownerSchema=z.object({
  format:z.literal('open-field-engineer-logs'),schemaVersion:z.literal(1),
  configuration:operationalLogOptionsSchema,historicalMaxBytes:z.number().int().min(256).max(5_242_880),
  sequence:z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER-1),writers:z.array(writerSchema).max(128),
}).strict();
const lockSchema=z.object({pid:z.number().int().positive().max(2_147_483_647),token:z.uuid()}).strict();
type Owner=z.infer<typeof ownerSchema>;
const archivePattern=/^app\.(\d{8}T\d{6}\.\d{3}Z)\.(\d{16})\.([a-f0-9-]{36})\.log$/;
const compact=(at:string)=>new Date(at).toISOString().replace(/[-:]/g,'');
function alive(pid:number){
  try{process.kill(pid,0);return true;}catch(error){if(error&&typeof error==='object'&&'code'in error&&error.code==='ESRCH')return false;return true;}
}
function archive(name:string){
  const match=archivePattern.exec(name);if(!match)return;
  const stamp=match[1]!,at=`${stamp.slice(0,4)}-${stamp.slice(4,6)}-${stamp.slice(6,8)}T${stamp.slice(9,11)}:${stamp.slice(11,13)}:${stamp.slice(13)}`;
  const time=Date.parse(at),sequence=Number(match[2]);
  if(!Number.isFinite(time)||compact(at)!==stamp||!Number.isSafeInteger(sequence)||sequence<1||!z.uuid().safeParse(match[3]).success)return;
  return{name,time,sequence};
}

export class OperationalLog{
  readonly runtimeId=randomUUID();
  readonly maxBytes:number;
  readonly retentionDays:number;
  readonly maxQueuedRecords:number;
  readonly files:number|undefined;
  private readonly configuration:z.output<typeof operationalLogOptionsSchema>;
  private tail:Promise<void>=Promise.resolve();
  private failures=0;
  private lastFailureAt?:string;
  private degraded=false;
  private anchor?:{path:string;dev:number;ino:number};
  private registered=false;
  private closed=false;
  private stopping=false;
  private count=1;
  private historicalMaxBytes:number;
  private maintenanceTimer?:NodeJS.Timeout;
  constructor(readonly directory:string,readonly source:'server'|'desktop',options:OperationalLogOptions={}){
    const parsed=operationalLogOptionsSchema.safeParse(options);
    if(!parsed.success)throw new OperationalLogError('OFE_LOG_CONFIG','Use a log cap from 256 to 5,242,880 bytes, retention from 1 to 365 days, and a bounded positive queue.');
    this.configuration=parsed.data;
    this.maxBytes=parsed.data.maxBytes;this.retentionDays=parsed.data.retentionDays;this.maxQueuedRecords=parsed.data.maxQueuedRecords;this.files=parsed.data.files;
    this.historicalMaxBytes=this.maxBytes;
  }
  health(){return{state:this.degraded?'degraded' as const:'ready' as const,failures:this.failures,lastFailureAt:this.lastFailureAt,files:this.count,maxBytes:this.maxBytes,retentionDays:this.retentionDays,rotationTimezone:'UTC' as const,maxQueuedRecords:this.maxQueuedRecords,...(this.files?{fileLimit:this.files}:{})};}
  runtime():RuntimeDiagnostics{return{uptimeSeconds:Math.round(process.uptime()),platform:process.platform,architecture:process.arch,node:process.version,memoryMiB:Math.round(process.memoryUsage().rss/1_048_576),runtimeId:this.runtimeId};}
  private diagnose(action:string,error:unknown){
    this.degraded=true;this.failures++;this.lastFailureAt=new Date().toISOString();
    const code=error instanceof OperationalLogError?error.code:'OFE_LOG_STORAGE';
    const reason=error&&typeof error==='object'&&'code'in error&&typeof error.code==='string'&&/^[A-Z0-9_]{1,90}$/.test(error.code)?error.code:'filesystem or integrity failure';
    console.error(`[${code}] Log ${action} failed (${reason}). Check the configured private log directory, permissions, writer state and free space; logging is degraded.`);
  }
  private serial<T>(action:string,run:()=>Promise<T>):Promise<T>{
    if(this.closed||this.stopping&&action!=='shutdown')return Promise.reject(new OperationalLogError('OFE_LOG_UNAVAILABLE','Operational logging is closing or closed; no new record or inspection was admitted.'));
    const key=this.anchor?.path??resolve(this.directory),queue=queues.get(key)??{tail:Promise.resolve(),pending:0};
    if(queue.pending>=this.maxQueuedRecords){
      const error=new OperationalLogError('OFE_LOG_QUEUE','The bounded operational-log queue is full. This record was rejected, not silently dropped. Reduce producers or inspect slow storage.');
      this.diagnose(action,error);return Promise.reject(error);
    }
    queue.pending++;queues.set(key,queue);
    const operation=queue.tail.then(run).catch((error:unknown)=>{
      this.diagnose(action,error);
      if(error instanceof OperationalLogError)throw error;
      throw new OperationalLogError('OFE_LOG_STORAGE',`Operational log ${action} failed. Check its private directory, permissions and available space; history was not silently reset.`);
    });
    queue.tail=operation.then(()=>undefined,()=>undefined).finally(()=>{queue.pending--;if(!queue.pending&&queues.get(key)===queue)queues.delete(key);});
    this.tail=queue.tail;return operation;
  }
  private path(name:string){return join(this.anchor?.path??this.directory,name);}
  private async check(){
    if(!this.anchor||this.closed)throw new OperationalLogError('OFE_LOG_UNAVAILABLE','Operational logging is not initialized or has closed.');
    const info=await lstat(this.directory);
    if(info.isSymbolicLink()||!info.isDirectory()||info.dev!==this.anchor.dev||info.ino!==this.anchor.ino||await realpath(this.directory)!==this.anchor.path||process.platform!=='win32'&&(info.mode&0o077)!==0)throw new OperationalLogError('OFE_LOG_PATH','The original private operational-log directory was replaced or exposed. Operator inspection is required.');
  }
  private async info(name:string,maximum=this.historicalMaxBytes){
    try{
      const info=await lstat(this.path(name));
      if(info.isSymbolicLink()||!info.isFile()||info.nlink!==1||info.size>maximum||process.platform!=='win32'&&((info.mode&0o077)!==0||info.uid!==process.getuid?.()))throw new OperationalLogError('OFE_LOG_FILE',`The fixed log entry ${name} is linked, foreign, public or outside its byte budget. Preserve it for operator inspection.`);
      return info;
    }catch(error){if(absent(error))return null;throw error;}
  }
  private async bytes(name:string,maximum=this.historicalMaxBytes){
    const before=await this.info(name,maximum);if(!before)return null;
    const handle=await open(this.path(name),constants.O_RDONLY|constants.O_NOFOLLOW);
    try{
      const info=await handle.stat();
      if(info.dev!==before.dev||info.ino!==before.ino||info.size!==before.size)throw new OperationalLogError('OFE_LOG_CHANGED','Log storage changed during inspection. No partial export was returned.');
      const bytes=Buffer.alloc(before.size+1);let length=0;
      while(length<bytes.length){const part=await handle.read(bytes,length,bytes.length-length,length);if(!part.bytesRead)break;length+=part.bytesRead;}
      const after=await handle.stat();
      if(length!==before.size||after.size!==before.size||after.mtimeMs!==before.mtimeMs)throw new OperationalLogError('OFE_LOG_CHANGED','Log bytes changed during bounded inspection. Retry after the coordinated writer finishes.');
      return bytes.subarray(0,length);
    }finally{await handle.close();}
  }
  private async json(name:string,maximum:number){
    const bytes=await this.bytes(name,maximum);if(bytes===null)return null;
    try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)) as unknown;}catch{throw new OperationalLogError('OFE_LOG_OWNER','Log coordination metadata is malformed. Preserve it and inspect the owning writer; no ownership reset was performed.');}
  }
  private async writeJson(name:string,value:unknown){
    const temporary=`.ofe-log-${randomUUID()}.tmp`,path=this.path(temporary);
    let failure:{error:unknown}|undefined;
    try{
      const handle=await open(path,'wx',0o600);try{await handle.writeFile(JSON.stringify(value));await handle.sync();}finally{await handle.close();}
      await this.check();await rename(path,this.path(name));
    }catch(error){failure={error};}
    try{await unlink(path);}catch(error){if(!absent(error)){if(failure)this.diagnose('temporary coordination-file cleanup',error);else failure={error};}}
    if(failure)throw failure.error;
  }
  private async locked<T>(run:()=>Promise<T>,admitting=false):Promise<T>{
    await this.check();const name='.ofe-log.writer-lock',token=randomUUID(),deadline=performance.now()+5000;
    let owned:Stats|undefined;
    while(!owned){
      try{
        const handle=await open(this.path(name),constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);
        try{owned=await handle.stat();await handle.writeFile(JSON.stringify({pid:process.pid,token}));await handle.sync();}finally{await handle.close();}
      }catch(error){
        if(owned){
          try{const current=await this.info(name,1024);if(current&&current.dev===owned.dev&&current.ino===owned.ino)await unlink(this.path(name));}catch(cleanupError){this.diagnose('failed lock creation cleanup',cleanupError);}
          throw error;
        }
        if(!error||typeof error!=='object'||!('code'in error)||error.code!=='EEXIST')throw error;
        const before=await this.info(name,1024);if(!before)continue;
        if(before?.size){
          const content=await this.json(name,1024);if(content===null)continue;
          const parsed=lockSchema.safeParse(content);
          if(!parsed.success)throw new OperationalLogError('OFE_LOG_LOCK','An unverified log-writer lock requires operator inspection; it was not deleted.');
          if(!alive(parsed.data.pid)){
            const current=await this.info(name,1024);
            if(current&&current.dev===before.dev&&current.ino===before.ino){await unlink(this.path(name));continue;}
          }
        }
        if(performance.now()>=deadline)throw new OperationalLogError('OFE_LOG_LOCK','The coordinated log writer did not release its lock within five seconds. A live or unverifiable owner was preserved.');
        await delay(25);
      }
    }
    let outcome:{ok:true;value:T}|{ok:false;error:unknown};
    try{
      await this.check();
      if(!admitting){
        const value=ownerSchema.safeParse(await this.json('.ofe-log.owner.json',32768));
        if(!value.success||!value.data.writers.some(writer=>writer.runtimeId===this.runtimeId&&writer.pid===process.pid)||JSON.stringify(value.data.configuration)!==JSON.stringify(this.configuration))throw new OperationalLogError('OFE_LOG_OWNER','The registered stream or configuration changed. Restart cooperating writers with matching settings; no ownership fallback was used.');
        this.historicalMaxBytes=value.data.historicalMaxBytes;
      }
      outcome={ok:true,value:await run()};
    }catch(error){outcome={ok:false,error};}
    try{
      const current=await this.info(name,1024);
      if(!current||current.dev!==owned.dev||current.ino!==owned.ino)throw new OperationalLogError('OFE_LOG_LOCK','The owned writer lock changed before release. The replacement was preserved.');
      await unlink(this.path(name));
    }catch(error){if(outcome.ok)outcome={ok:false,error};else this.diagnose('lock release',error);}
    if(!outcome.ok)throw outcome.error;
    return outcome.value;
  }
  private async owner():Promise<Owner>{
    const parsed=ownerSchema.safeParse(await this.json('.ofe-log.owner.json',32768));
    if(!parsed.success)throw new OperationalLogError('OFE_LOG_OWNER','Log ownership/configuration metadata is missing or invalid. No history reset or guessed ownership is permitted.');
    return parsed.data;
  }
  private async fileRecords(name:string){
    const bytes=await this.bytes(name);if(bytes===null)return [];
    let text:string;try{text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);}catch{throw new OperationalLogError('OFE_LOG_CORRUPT','An operational log is not complete UTF-8; it was preserved and not exported.');}
    if(text&&!text.endsWith('\n'))throw new OperationalLogError('OFE_LOG_CORRUPT','An operational log has an incomplete record. No partial history was represented as complete.');
    const records:OperationalRecord[]=[];
    for(const line of text.split('\n').filter(Boolean)){
      let value:unknown;try{value=JSON.parse(line);}catch{throw new OperationalLogError('OFE_LOG_CORRUPT','An operational log contains malformed JSON. It was not silently skipped.');}
      const parsed=operationalRecordSchema.safeParse(value);
      if(!parsed.success)throw new OperationalLogError('OFE_LOG_CORRUPT','A log contains non-allowlisted metadata. It was preserved, not exported or repaired.');
      records.push(parsed.data);
    }
    const identity=archive(name);
    if(identity&&records.at(-1)&&compact(records.at(-1)!.at)!==compact(new Date(identity.time).toISOString()))throw new OperationalLogError('OFE_LOG_CORRUPT','An archive timestamp differs from its last record. Retention did not trust its filename or touched mtime.');
    return records;
  }
  private async archiveNames(){
    const names=(await readdir(this.anchor!.path)).map(archive).filter((value):value is NonNullable<ReturnType<typeof archive>>=>Boolean(value));
    if(names.length>10_000)throw new OperationalLogError('OFE_LOG_BUDGET','The retained archive inventory exceeds its explicit 10,000-file safety budget. Ask the operator to inspect retention or configure a file limit.');
    return names.toSorted((a,b)=>a.sequence-b.sequence);
  }
  private async rotate(name='app.log'){
    const records=await this.fileRecords(name);if(!records.length)return false;
    const owner=await this.owner(),sequence=owner.sequence+1;
    if(!Number.isSafeInteger(sequence)||sequence>=Number.MAX_SAFE_INTEGER)throw new OperationalLogError('OFE_LOG_BUDGET','The archive sequence is exhausted. Preserve history for operator recovery.');
    await this.writeJson('.ofe-log.owner.json',{...owner,sequence});
    const destination=`app.${compact(records.at(-1)!.at)}.${String(sequence).padStart(16,'0')}.${randomUUID()}.log`;
    await this.check();await rename(this.path(name),this.path(destination));return true;
  }
  private async live(){
    const before=await this.info('app.log');
    const handle=await open(this.path('app.log'),constants.O_WRONLY|constants.O_APPEND|constants.O_CREAT|constants.O_NOFOLLOW,0o600);
    const info=await handle.stat();
    if(!info.isFile()||info.nlink!==1||before&&(before.dev!==info.dev||before.ino!==info.ino)){await handle.close();throw new OperationalLogError('OFE_LOG_FILE','The live log changed before opening. No replacement or linked file was written.');}
    return handle;
  }
  private async housekeeping(){
    const active=await this.fileRecords('app.log'),last=active.at(-1);
    if(last&&last.at.slice(0,10)!==new Date().toISOString().slice(0,10))await this.rotate();
    const names=await this.archiveNames(),cutoff=Date.now()-this.retentionDays*day;
    const excess=this.files?Math.max(0,names.length-(this.files-1)):0;
    let failures=0;
    for(let index=0;index<names.length;index++){
      const value=names[index]!;
      if(value.time>=cutoff&&index>=excess)continue;
      try{
        const info=await lstat(this.path(value.name));
        if(info.isSymbolicLink()||!info.isFile()){console.error(`[OFE_LOG_RETENTION] Preserved non-regular archive ${value.name}; its target was not inspected or deleted.`);continue;}
        const records=await this.fileRecords(value.name);
        if(!records.length)throw new OperationalLogError('OFE_LOG_CORRUPT','An owned archive has no complete last-record time. It was preserved.');
        const current=await this.info(value.name);
        await this.check();
        if(!current||current.dev!==info.dev||current.ino!==info.ino||current.size!==info.size)throw new OperationalLogError('OFE_LOG_CHANGED','An eligible archive changed before deletion. The new file was preserved.');
        await unlink(this.path(value.name));
      }catch(error){failures++;this.diagnose(`retention of ${value.name}`,error);}
    }
    const handle=await this.live();await handle.close();this.count=1+(await this.archiveNames()).length;
    if(failures)throw new OperationalLogError('OFE_LOG_RETENTION','Some eligible inactive archives could not be removed. Independent cleanup continued; inspect the bounded stderr filenames and repair storage.');
  }
  async initialize(){
    await this.serial('initialization',async()=>{
      await mkdir(this.directory,{recursive:true,mode:0o700});const info=await lstat(this.directory);
      if(info.isSymbolicLink()||!info.isDirectory()||process.platform!=='win32'&&((info.mode&0o077)!==0||info.uid!==process.getuid?.()))throw new OperationalLogError('OFE_LOG_PATH','Logs require a dedicated private directory owned by this runtime user, not a linked or public path.');
      this.anchor={path:await realpath(this.directory),dev:info.dev,ino:info.ino};
      await this.locked(async()=>{
        const stored=await this.json('.ofe-log.owner.json',32768);
        let owner:Owner;
        if(stored!==null){
          const parsed=ownerSchema.safeParse(stored);if(!parsed.success)throw new OperationalLogError('OFE_LOG_OWNER','Existing log coordination metadata is invalid. Preserve it for operator inspection.');
          owner=parsed.data;owner.writers=owner.writers.filter(writer=>alive(writer.pid));
          if(owner.writers.length&&JSON.stringify(owner.configuration)!==JSON.stringify(this.configuration))throw new OperationalLogError('OFE_LOG_CONFIG','Active producers use a different rotation/retention policy. Stop or restart them with the same settings before changing this shared stream.');
          owner={...owner,configuration:this.configuration,historicalMaxBytes:Math.max(owner.historicalMaxBytes,this.maxBytes)};
        }else{
          if((await this.archiveNames()).length||await this.info('app.log'))throw new OperationalLogError('OFE_LOG_OWNER','Current-format logs lost their ownership metadata. History was preserved; operator recovery is required.');
          owner={format:'open-field-engineer-logs',schemaVersion:1,configuration:this.configuration,historicalMaxBytes:this.maxBytes,sequence:0,writers:[]};
        }
        if(owner.writers.length>=128)throw new OperationalLogError('OFE_LOG_BUDGET','The shared log stream already has its maximum registered producers.');
        owner.writers.push({pid:process.pid,runtimeId:this.runtimeId,startedAt:new Date().toISOString()});
        this.historicalMaxBytes=owner.historicalMaxBytes;await this.writeJson('.ofe-log.owner.json',owner);this.registered=true;
        const legacy=(await readdir(this.anchor!.path)).filter(name=>/^events(?:\.[1-9])?\.jsonl$/.test(name)).toSorted((a,b)=>Number(b.match(/\.(\d)\./)?.[1]??0)-Number(a.match(/\.(\d)\./)?.[1]??0));
        for(const name of legacy){
          const records=await this.fileRecords(name);
          if(records.length)await this.rotate(name);
          else{await this.info(name);await unlink(this.path(name));}
        }
        await this.fileRecords('app.log');for(const value of await this.archiveNames())await this.fileRecords(value.name);
        await this.housekeeping();this.degraded=false;
      },true);
    });
    this.scheduleMaintenance();
  }
  private scheduleMaintenance(){
    if(this.closed||this.stopping)return;
    const now=Date.now(),next=new Date(now);next.setUTCHours(24,0,0,0);
    this.maintenanceTimer=setTimeout(()=>{void this.maintain().catch(()=>console.error('[OFE_LOG_MAINTENANCE] Daily maintenance failed; degraded logging remains visible.')).finally(()=>this.scheduleMaintenance());},Math.max(1,next.getTime()-now));
    this.maintenanceTimer.unref();
  }
  maintain(){return this.serial('daily maintenance',()=>this.locked(()=>this.housekeeping()));}
  private async append(value:OperationalRecord){
    const line=JSON.stringify(value)+'\n',length=Buffer.byteLength(line);
    if(length>this.maxBytes)throw new OperationalLogError('OFE_LOG_RECORD','This complete source-safe record exceeds the encoded-byte cap and was rejected, not truncated.');
    const previous=await this.info('app.log'),records=await this.fileRecords('app.log'),last=records.at(-1);
    if(previous?.size&&(previous.size+length>this.maxBytes||last&&last.at.slice(0,10)!==value.at.slice(0,10))){await this.rotate();await this.housekeeping();}
    const handle=await this.live();
    try{
      if((await handle.stat()).size+length>this.maxBytes)throw new OperationalLogError('OFE_LOG_CHANGED','The live file changed beyond its cap before append. No oversized write was made.');
      await handle.writeFile(line,'utf8');await handle.sync();
    }finally{await handle.close();}
  }
  record(input:Write){
    const parsed=operationalRecordSchema.safeParse({...input,at:new Date().toISOString(),runtimeId:this.runtimeId,source:this.source});
    if(!parsed.success){
      const error=new OperationalLogError('OFE_LOG_RECORD','Only allowlisted source-safe event metadata may be logged; sensitive or unknown fields were rejected before serialization.');
      this.diagnose('record validation',error);return Promise.reject(error);
    }
    return this.serial('append',()=>this.locked(()=>this.append(parsed.data)));
  }
  async read(scope:OperationalScope,requestId?:string,limit=2000){
    if(!Number.isInteger(limit)||limit<1||limit>2000)throw new OperationalLogError('OFE_LOG_INPUT','Choose an export limit from one to two thousand records.');
    return this.serial('inspection',()=>this.locked(async()=>{
      if(this.degraded)throw new OperationalLogError('OFE_LOG_UNAVAILABLE','Operational logging is degraded. Run an explicit integrity/writability check after repairing storage; no empty export was substituted.');
      const archives=await this.archiveNames();this.count=1+archives.length;
      const events:OperationalRecord[]=[],names=['app.log',...archives.toReversed().map(value=>value.name)];
      for(const name of names){
        for(const value of(await this.fileRecords(name)).toReversed()){
          if((value.scope?.userId===scope.userId&&value.scope.workspaceId===scope.workspaceId||!value.scope&&value.event.startsWith('runtime.')&&!value.requestId&&!value.jobId)&&(!requestId||value.requestId===requestId))events.push(value);
          if(events.length===limit)break;
        }if(events.length===limit)break;
      }
      return operationalExportSchema.parse({generatedAt:new Date().toISOString(),runtimeId:this.runtimeId,health:this.health(),events:events.map(value=>publicOperationalRecordSchema.parse(value)),coverage:'Only this authenticated user/workspace metadata and non-sensitive runtime events within retained logs. One fixed app.log, UTC daily/encoded-byte rotation and explicit time/file retention. No messages, source text, endpoints, credentials, exception text, paths or peer-private records. Bounded recent export is not complete historical or security-audit coverage.'});
    }));
  }
  async recheck(scope?:OperationalScope,requestId?:string){
    return this.serial('recovery check',()=>this.locked(async()=>{
      await this.fileRecords('app.log');for(const value of await this.archiveNames())await this.fileRecords(value.name);
      await this.housekeeping();await this.append(operationalRecordSchema.parse({at:new Date().toISOString(),runtimeId:this.runtimeId,source:this.source,event:'recovery.checked',level:'info',code:'OFE_LOG_READY',category:'Runtime',scope,requestId}));this.degraded=false;return this.health();
    }));
  }
  async flush(){await this.tail;}
  async close(){
    if(this.closed)return;this.stopping=true;clearTimeout(this.maintenanceTimer);await this.flush();
    if(this.registered)await this.serial('shutdown',()=>this.locked(async()=>{const owner=await this.owner();await this.writeJson('.ofe-log.owner.json',{...owner,writers:owner.writers.filter(writer=>writer.runtimeId!==this.runtimeId)});this.registered=false;}));
    this.closed=true;
  }
}
