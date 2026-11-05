import {AsyncLocalStorage} from 'node:async_hooks';
import {randomUUID} from 'node:crypto';
import {constants} from 'node:fs';
import {mkdir,lstat,realpath,open,rename,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {operationalRecordSchema,publicOperationalRecordSchema,operationalExportSchema,type OperationalRecord,type OperationalScope,type RuntimeDiagnostics} from '@ofe/contracts/domain';

export class OperationalLogError extends Error{
  readonly status=503;
  constructor(readonly code:string,message:string){super(message);this.name='OperationalLogError';}
}
type Write=Omit<OperationalRecord,'at'|'runtimeId'|'source'>;
export interface OperationalContext{logger?:OperationalLog;scope?:OperationalScope;requestId?:string;jobId?:string;}
const context=new AsyncLocalStorage<OperationalContext>();
export function withOperationalContext<T>(value:OperationalContext,action:()=>T):T{return context.run(value,action);}
export const currentOperationalContext=()=>context.getStore();
const absent=(error:unknown)=>error&&typeof error==='object'&&'code'in error&&error.code==='ENOENT';

export class OperationalLog{
  readonly runtimeId=randomUUID();
  readonly maxBytes:number;
  readonly files:number;
  private tail:Promise<void>=Promise.resolve();
  private failures=0;
  private lastFailureAt?:string;
  private degraded=false;
  private anchor?:{path:string;dev:number;ino:number};
  constructor(readonly directory:string,readonly source:'server'|'desktop',options:{maxBytes?:number;files?:number}={}){
    this.maxBytes=options.maxBytes??1_048_576;this.files=options.files??5;
    if(!Number.isInteger(this.maxBytes)||this.maxBytes<512||this.maxBytes>5_242_880||!Number.isInteger(this.files)||this.files<2||this.files>10)throw new OperationalLogError('OFE_LOG_CONFIG','The operational log budget is invalid.');
  }
  health(){return{state:this.degraded?'degraded' as const:'ready' as const,failures:this.failures,lastFailureAt:this.lastFailureAt,files:this.files,maxBytes:this.maxBytes};}
  runtime():RuntimeDiagnostics{return{uptimeSeconds:Math.round(process.uptime()),platform:process.platform,architecture:process.arch,node:process.version,memoryMiB:Math.round(process.memoryUsage().rss/1_048_576),runtimeId:this.runtimeId};}
  private serial<T>(action:()=>Promise<T>):Promise<T>{
    const operation=this.tail.then(action).catch((error:unknown)=>{if(error instanceof OperationalLogError)throw error;throw new OperationalLogError('OFE_LOG_STORAGE','Operational log storage could not be read or written. Check its dedicated private directory, permissions and available space.');});
    this.tail=operation.then(()=>undefined,()=>{this.degraded=true;this.failures++;this.lastFailureAt=new Date().toISOString();console.error('[OFE_LOG_STORAGE] Operational logging/inspection failed; diagnostics are degraded.');});
    return operation;
  }
  async initialize(){
    return this.serial(async()=>{
      await mkdir(this.directory,{recursive:true,mode:0o700});const info=await lstat(this.directory);
      if(info.isSymbolicLink()||!info.isDirectory()||process.platform!=='win32'&&(info.mode&0o077)!==0)throw new OperationalLogError('OFE_LOG_PATH','Operational logs require a dedicated private real directory, not a linked or publicly readable path.');
      this.anchor={path:await realpath(this.directory),dev:info.dev,ino:info.ino};await this.check();await this.records();this.degraded=false;
    });
  }
  private async check(){
    if(!this.anchor)throw new OperationalLogError('OFE_LOG_UNAVAILABLE','Operational logging has not initialized.');
    const info=await lstat(this.directory);
    if(info.isSymbolicLink()||!info.isDirectory()||info.dev!==this.anchor.dev||info.ino!==this.anchor.ino||await realpath(this.directory)!==this.anchor.path)throw new OperationalLogError('OFE_LOG_PATH','The original operational-log directory was replaced. Operator inspection is required.');
  }
  private filename(index:number){return join(this.anchor?.path??this.directory,index?`events.${index}.jsonl`:'events.jsonl');}
  private async info(index:number){
    try{
      const info=await lstat(this.filename(index));
      if(info.isSymbolicLink()||!info.isFile()||info.nlink!==1||info.size>this.maxBytes||process.platform!=='win32'&&(info.mode&0o077)!==0)throw new OperationalLogError('OFE_LOG_FILE','An operational log file is linked, public, invalid or exceeds its rotation budget. Inspect it before exporting.');
      return info;
    }catch(error){if(absent(error))return null;throw error;}
  }
  private async append(value:OperationalRecord){
    await this.check();const line=JSON.stringify(value)+'\n';
    if(Buffer.byteLength(line)>this.maxBytes)throw new OperationalLogError('OFE_LOG_RECORD','The source-safe log record exceeds its explicit budget.');
    const previous=await this.info(0);
    if(previous&&previous.size+Buffer.byteLength(line)>this.maxBytes){
      for(let index=0;index<this.files;index++)await this.info(index);
      await rm(this.filename(this.files-1),{force:true});
      for(let index=this.files-2;index>=0;index--)try{await rename(this.filename(index),this.filename(index+1));}catch(error){if(!absent(error))throw error;}
    }
    const handle=await open(this.filename(0),constants.O_WRONLY|constants.O_APPEND|constants.O_CREAT|constants.O_NOFOLLOW,0o600);
    try{const info=await handle.stat();if(!info.isFile()||info.nlink!==1)throw new OperationalLogError('OFE_LOG_FILE','Operational logs must remain regular private files.');await handle.writeFile(line,'utf8');}finally{await handle.close();}
  }
  record(input:Write){
    const parsed=operationalRecordSchema.safeParse({...input,at:new Date().toISOString(),runtimeId:this.runtimeId,source:this.source});
    if(!parsed.success)return Promise.reject(new OperationalLogError('OFE_LOG_RECORD','Only allowlisted source-safe operational metadata may be recorded.'));
    return this.serial(()=>this.append(parsed.data));
  }
  private async records(){
    await this.check();const records:OperationalRecord[]=[];
    for(let index=this.files-1;index>=0;index--){
      const before=await this.info(index);if(!before)continue;
      const handle=await open(this.filename(index),constants.O_RDONLY|constants.O_NOFOLLOW);
      try{
        const info=await handle.stat();if(info.dev!==before.dev||info.ino!==before.ino||info.size!==before.size)throw new OperationalLogError('OFE_LOG_CHANGED','Operational logs changed while being inspected. Retry after the current writer finishes.');
        const bytes=Buffer.alloc(before.size+1);let bytesRead=0;
        while(bytesRead<bytes.length){const part=await handle.read(bytes,bytesRead,bytes.length-bytesRead,bytesRead);if(!part.bytesRead)break;bytesRead+=part.bytesRead;}
        const after=await handle.stat();
        if(bytesRead!==before.size||after.size!==before.size||after.mtimeMs!==before.mtimeMs)throw new OperationalLogError('OFE_LOG_CHANGED','Operational logs changed while being inspected. No truncated export was returned.');
        const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(0,bytesRead));
        if(text&&!text.endsWith('\n'))throw new OperationalLogError('OFE_LOG_CORRUPT','An operational log has an incomplete record. Operator inspection is required; no partial log was represented as complete.');
        for(const line of text.split('\n').filter(Boolean)){
          let value:unknown;try{value=JSON.parse(line);}catch{throw new OperationalLogError('OFE_LOG_CORRUPT','An operational log contains malformed data. It was not silently skipped or exported.');}
          const parsed=operationalRecordSchema.safeParse(value);if(!parsed.success)throw new OperationalLogError('OFE_LOG_CORRUPT','An operational log contains non-allowlisted metadata. It was not exported.');records.push(parsed.data);
        }
      }finally{await handle.close();}
    }return records;
  }
  async read(scope:OperationalScope,requestId?:string,limit=2000){
    if(!Number.isInteger(limit)||limit<1||limit>2000)throw new OperationalLogError('OFE_LOG_INPUT','Choose a log export limit from one to two thousand records.');
    return this.serial(async()=>{
      if(this.degraded)throw new OperationalLogError('OFE_LOG_UNAVAILABLE','Operational logging is degraded. Run an explicit recovery check or ask the operator to repair storage before exporting.');
      const events=(await this.records()).filter(value=>(value.scope?.userId===scope.userId&&value.scope.workspaceId===scope.workspaceId||!value.scope&&value.event.startsWith('runtime.')&&!value.requestId&&!value.jobId)&&(!requestId||value.requestId===requestId)).reverse().slice(0,limit).map(value=>publicOperationalRecordSchema.parse(value));
      return operationalExportSchema.parse({generatedAt:new Date().toISOString(),runtimeId:this.runtimeId,health:this.health(),events,coverage:'Only this authenticated user/workspace metadata and non-sensitive unscoped runtime lifecycle events within bounded rotating files. No messages, source bodies, labels, endpoint URLs, credentials, exception text or peer-private records. Pre-admission anonymous failures require trusted operator inspection. Rotation is retention, not complete historical coverage.'});
    });
  }
  async recheck(scope?:OperationalScope,requestId?:string){
    return this.serial(async()=>{await this.records();await this.append(operationalRecordSchema.parse({at:new Date().toISOString(),runtimeId:this.runtimeId,source:this.source,event:'recovery.checked',level:'info',code:'OFE_LOG_READY',category:'Runtime',scope,requestId}));this.degraded=false;return this.health();});
  }
  async flush(){await this.tail;}
}
