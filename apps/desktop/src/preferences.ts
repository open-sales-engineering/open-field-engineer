import {randomUUID,createHash} from 'node:crypto';
import {constants} from 'node:fs';
import {lstat,open,rename,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {z} from 'zod';
import {desktopPreferencesSchema,desktopPreferencesInputSchema,desktopPreferencesStateSchema,operationalLogOptionsSchema,type DesktopPreferences} from '@ofe/contracts/domain';
import {operationalLogDirectory,OperationalLogError} from '../../../packages/platform/src/operational-log.js';
import {NativeError} from './native-files.js';

const disk=z.object({version:z.number().int().positive(),settings:desktopPreferencesSchema}).strict();
export interface PreferencePlatform{
  launchSupported:boolean;
  launchStatus():boolean;
  setLaunch(enabled:boolean):void;
  setTray(enabled:boolean):void;
}
const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export function nativeLogConfiguration(base:string,settings:DesktopPreferences,environment:NodeJS.ProcessEnv=process.env){
  const logging=settings.logging;
  const number=(name:string,fallback:number|undefined)=>environment[name]===undefined?fallback:Number(environment[name]);
  const options=operationalLogOptionsSchema.safeParse({
    maxBytes:number('OFE_CLIENT_LOG_MAX_BYTES',logging?.maxBytes),
    retentionDays:number('OFE_CLIENT_LOG_RETENTION_DAYS',logging?.retentionDays),
    maxQueuedRecords:number('OFE_CLIENT_LOG_MAX_QUEUED_RECORDS',undefined),
    ...(environment.OFE_CLIENT_LOG_FILE_LIMIT!==undefined?{files:number('OFE_CLIENT_LOG_FILE_LIMIT',undefined)}:{}),
  });
  if(!options.success)throw new OperationalLogError('OFE_LOG_CONFIG','Native log size, retention, queue or file-limit configuration is invalid. No default-directory fallback was used.');
  return{directory:operationalLogDirectory(base,environment.OFE_CLIENT_LOG_DIR??logging?.directory),options:options.data};
}
export class NativePreferences{
  private tail:Promise<void>=Promise.resolve();
  constructor(readonly directory:string,readonly platform:PreferencePlatform){}
  private async load(){
    const path=join(this.directory,'native-preferences.json');
    let info;try{info=await lstat(path);}catch(error){if(error&&typeof error==='object'&&'code'in error&&error.code==='ENOENT')return{version:0,settings:{tray:false,closeToTray:false,launchAtLogin:false}};throw error;}
    if(info.isSymbolicLink()||!info.isFile()||info.nlink!==1||info.size>4096||process.platform!=='win32'&&(info.mode&0o077)!==0)throw new NativeError('OFE_NATIVE_PREFS_STORAGE','Native preference storage must be a private regular small file.');
    const handle=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW);try{
      const current=await handle.stat();if(current.dev!==info.dev||current.ino!==info.ino||current.size!==info.size)throw new NativeError('OFE_NATIVE_PREFS_CONFLICT','Native preferences changed while being read.');
      const content=await handle.readFile('utf8');if(Buffer.byteLength(content)>4096)throw new NativeError('OFE_NATIVE_PREFS_STORAGE','Native preferences exceed the supported budget.');
      let value:unknown;try{value=JSON.parse(content);}catch{throw new NativeError('OFE_NATIVE_PREFS_STORAGE','Native preferences are malformed. Preserve the file and inspect storage.');}
      const parsed=disk.safeParse(value);if(!parsed.success)throw new NativeError('OFE_NATIVE_PREFS_STORAGE','Native preferences do not match this client.');return parsed.data;
    }finally{await handle.close();}
  }
  private state(value:Awaited<ReturnType<NativePreferences['load']>>){
    return desktopPreferencesStateSchema.parse({...value,launchSupported:this.platform.launchSupported,launchObserved:this.platform.launchSupported?this.platform.launchStatus():null,support:this.platform.launchSupported?'Launch-at-login uses the installed app and fixed original-server/profile arguments; OS status is read back.':'Launch-at-login requires a packaged macOS/Windows app. Development clients and unsupported platforms never edit login items.'});
  }
  async get(){await this.tail;return this.state(await this.load());}
  async applyStartup(){const current=await this.get();this.platform.setTray(current.settings.tray);return current;}
  save(input:unknown){
    const parsed=desktopPreferencesInputSchema.parse(input);
    const operation=this.tail.then(async()=>{
      const before=await this.load();if(before.version!==parsed.expectedVersion)throw new NativeError('OFE_NATIVE_PREFS_CONFLICT','Native preferences changed. Reload before saving.');
      if(parsed.settings.launchAtLogin&&!this.platform.launchSupported)throw new NativeError('OFE_NATIVE_LOGIN_UNSUPPORTED','Launch-at-login is available only in an installed packaged macOS/Windows client.');
      const previousLaunch=this.platform.launchSupported?this.platform.launchStatus():false,updated={version:before.version+1,settings:parsed.settings},temporary=join(this.directory,`.native-prefs-${randomUUID()}.tmp`);
      let launchChanged=false,trayChanged=false;
      try{
        const content=JSON.stringify(updated);if(Buffer.byteLength(content)>4096)throw new NativeError('OFE_NATIVE_PREFS_STORAGE','These native preferences exceed the supported private-file byte budget. Shorten the log-directory setting; no preference or OS change was committed.');
        const handle=await open(temporary,'wx',0o600);try{await handle.writeFile(content,'utf8');await handle.sync();}finally{await handle.close();}
        if(hash(await this.load())!==hash(before))throw new NativeError('OFE_NATIVE_PREFS_CONFLICT','A newer external preference version was preserved.');
        if(this.platform.launchSupported&&previousLaunch!==parsed.settings.launchAtLogin){launchChanged=true;this.platform.setLaunch(parsed.settings.launchAtLogin);if(this.platform.launchStatus()!==parsed.settings.launchAtLogin)throw new NativeError('OFE_NATIVE_LOGIN_VERIFY','The operating system did not confirm the requested login preference. No preference file was committed.');}
        trayChanged=true;this.platform.setTray(parsed.settings.tray);
        if(hash(await this.load())!==hash(before))throw new NativeError('OFE_NATIVE_PREFS_CONFLICT','Native preferences changed during the OS operation. The external version was preserved.');
        const result=this.state(updated);await rename(temporary,join(this.directory,'native-preferences.json'));return result;
      }catch(error){
        let rollbackFailed=false;
        try{if(trayChanged)this.platform.setTray(before.settings.tray);if(launchChanged){this.platform.setLaunch(previousLaunch);if(this.platform.launchStatus()!==previousLaunch)rollbackFailed=true;}}catch{rollbackFailed=true;}
        if(rollbackFailed)throw new NativeError('OFE_NATIVE_PREFS_UNCERTAIN','The native preference operation failed and OS rollback could not be verified. Inspect system login/tray settings before retrying; no blind retry was performed.');
        throw error;
      }finally{await rm(temporary,{force:true});}
    });
    this.tail=operation.then(()=>undefined,()=>undefined);return operation;
  }
  canCloseToTray(settings:DesktopPreferences,trayAvailable:boolean,quitting:boolean){return settings.tray&&settings.closeToTray&&trayAvailable&&!quitting;}
}
