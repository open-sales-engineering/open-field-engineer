import {spawn,type ChildProcess} from 'node:child_process';
import {constants,lstatSync,openSync,fstatSync,readSync,closeSync,realpathSync} from 'node:fs';
import {lstat,mkdtemp,mkdir} from 'node:fs/promises';
import {join,dirname,basename,win32,isAbsolute} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {z} from 'zod';
import {nativeArchiveLayout} from '@ofe/contracts/domain';
import {ApplicationInstallation,readInstallationRecord,runInstallationLifecycle,copyApplicationTree,installationLockPath,installationLeaseSchema,type InstallationRecord,type InstallationChild} from '../../../packages/platform/src/application-installation.js';
import {ApplicationUpdateError,applicationFilesystemError,assertPrivateUpdateDirectory,hashApplicationTree,readApplicationVersion,type ArchiveProgress} from '../../../packages/platform/src/application-archive.js';
import {PlatformUpdateVerifier} from './update-platform.js';

type NativePlatform='darwin'|'win32'|'linux';
export function nativeApplicationDirectory(executable:string,platform:string){
  if(platform==='darwin'){const index=executable.lastIndexOf('.app/');return index<0?undefined:executable.slice(0,index+4);}
  if(platform==='win32')return win32.dirname(executable);
  if(platform==='linux')return dirname(executable);
}
const active=(pid:number)=>{try{process.kill(pid,0);return true;}catch(error){return!error||typeof error!=='object'||!('code'in error)||error.code!=='ESRCH';}};
export function installationStartupState(application:string,acknowledgement?:string):'clear'|'blocked'|'recovery'{
  const canonical=join(realpathSync(dirname(application)),basename(application)),path=installationLockPath(canonical);
  let info;try{info=lstatSync(path);}catch(error){if(error&&typeof error==='object'&&'code'in error&&error.code==='ENOENT')return'clear';throw error;}
  if(info.isSymbolicLink()||!info.isFile()||info.nlink!==1||info.size>8192||process.platform!=='win32'&&((info.mode&0o077)!==0||info.uid!==process.getuid?.()))throw new ApplicationUpdateError('OFE_UPDATE_RECOVERY','The installation guard is not a private regular owned file. No updater lock was reset.');
  const handle=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW);let value:unknown;
  try{
    const current=fstatSync(handle);if(current.dev!==info.dev||current.ino!==info.ino||current.size!==info.size)throw new ApplicationUpdateError('OFE_UPDATE_RECOVERY','The installation guard changed during startup.');
    const bytes=Buffer.alloc(info.size+1),length=readSync(handle,bytes,0,bytes.length,0);
    if(length!==info.size)throw new ApplicationUpdateError('OFE_UPDATE_RECOVERY','The installation guard changed during its bounded startup read.');
    try{value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(0,length)));}
    catch(error){throw new ApplicationUpdateError('OFE_UPDATE_RECOVERY','The installation guard is malformed. Preserve the recovery journal.',{cause:error});}
  }finally{closeSync(handle);}
  const parsed=installationLeaseSchema.safeParse(value);
  if(!parsed.success)throw new ApplicationUpdateError('OFE_UPDATE_RECOVERY','The installation guard has an unsupported format. It was preserved.');
  if(acknowledgement===parsed.data.id)return'clear';
  return active(parsed.data.pid)?'blocked':'recovery';
}
export function nativeUpdateChildEnvironment(){
  const result:NodeJS.ProcessEnv={};
  for(const name of['PATH','HOME','TMP','TEMP','TMPDIR','SystemRoot','USERPROFILE','APPDATA','LOCALAPPDATA','LANG','DISPLAY','XAUTHORITY','NODE_EXTRA_CA_CERTS'])if(process.env[name])result[name]=process.env[name];
  return result;
}
async function started(child:ChildProcess):Promise<InstallationChild>{
  await new Promise<void>((resolve,reject)=>{child.once('spawn',resolve);child.once('error',reject);});
  if(!child.pid)throw new ApplicationUpdateError('OFE_UPDATE_RESTART','The operating system did not return an owned client process identity.');
  child.unref();return{pid:child.pid,exited:()=>child.exitCode!==null||child.signalCode!==null};
}
export async function executeUpdateHelper(directory:string,id:string,mode:'apply'|'rollback',ready:(record:InstallationRecord)=>Promise<void>,manualRecovery=false){
  if(!isAbsolute(directory)||!z.uuid().safeParse(id).success)throw new ApplicationUpdateError('OFE_UPDATE_INPUT','The owned helper requires an absolute private journal directory and exact attempt identifier.');
  const record=await readInstallationRecord(directory);
  if(!record||record.id!==id||record.platform!==process.platform||record.policy.arch!==process.arch||!record.restart)throw new ApplicationUpdateError('OFE_UPDATE_STALE','The helper attempt, platform, architecture or fixed restart context does not match this runtime.');
  const verifier=new PlatformUpdateVerifier(record.platform,process.execPath,true);
  const installation=new ApplicationInstallation({directory,application:record.application,platform:record.platform,version:record.previousVersion,verify:(path,policy,signal)=>verifier.verifyApplication(path,policy,signal),ensureUnused:(path,pids,signal)=>verifier.ensureUnused(path,pids,signal)});
  try{
    return await runInstallationLifecycle(installation,id,mode,{
      ready,
      waitForParent:async(value,signal)=>{
        if(manualRecovery)return;
        const restart=value.restart;if(!restart)throw new ApplicationUpdateError('OFE_UPDATE_STALE','The fixed original client restart context disappeared.');
        const deadline=performance.now()+120_000;
        while(restart.ownedPids.some(active)){
          signal.throwIfAborted();
          if(performance.now()>=deadline||restart.authorizationExpiresAt&&Date.now()>Date.parse(restart.authorizationExpiresAt))throw new ApplicationUpdateError('OFE_UPDATE_BUSY','The exact owned client processes did not exit within the installation deadline. None were terminated or replaced.');
          await delay(50,undefined,{signal});
        }
      },
      launch:async(value,restored)=>{
        const restart=value.restart;if(!restart)throw new ApplicationUpdateError('OFE_UPDATE_RESTART','The fixed original profile/server restart context is unavailable.');
        const layout=nativeArchiveLayout(value.platform),environment=nativeUpdateChildEnvironment();
        environment.OFE_SERVER_URL=restart.origin;environment.OFE_CLIENT_PROFILE_DIR=restart.profile;
        if(restart.automation)environment.OFE_CLIENT_AUTOMATION='1';
        const args=[`--ofe-server-url=${restart.origin}`,`--ofe-profile-dir=${restart.profile}`,`${restored?'--ofe-update-restored':'--ofe-update-ack'}=${value.id}`];
        if(restart.automation&&restart.testNoSandbox&&value.platform==='linux')args.unshift('--no-sandbox');
        return started(spawn(join(value.application,...layout.executable.split('/')),args,{env:environment,stdio:'ignore',detached:true,shell:false}));
      },
    });
  }catch(error){
    const failure=applicationFilesystemError(error)??error;
    const current=await installation.status();
    if(current&&current.id===id&&!['accepted','rolled-back'].includes(current.state))try{await installation.requireRecovery(id,failure instanceof ApplicationUpdateError?failure.code:'OFE_UPDATE_HELPER');}
    catch(stateError){throw new ApplicationUpdateError('OFE_UPDATE_RECOVERY','The helper failed and its exact recovery status could not be persisted. Preserve both app copies and the private journal.',{cause:new AggregateError([failure,stateError],'Updater and recovery-state persistence failed.',{cause:stateError})});}
    throw failure;
  }
}
export async function launchUpdateHelper(record:InstallationRecord,mode:'apply'|'rollback',signal:AbortSignal,progress?:(value:ArchiveProgress)=>void){
  if(!record.restart)throw new ApplicationUpdateError('OFE_UPDATE_RESTART','No fixed original profile/server restart context exists for this exact update.');
  const directory=await assertPrivateUpdateDirectory(dirname(record.staging)),outer=await mkdtemp(join(directory,`.runner-${record.id}-`)),root=join(outer,nativeArchiveLayout(record.platform).root);
  await mkdir(root,{mode:0o700});
  const source=await hashApplicationTree(record.application,signal);
  if(![record.previous.sha256,record.payload.sha256].includes(source.sha256))throw new ApplicationUpdateError('OFE_UPDATE_STALE','The source client changed before creating its isolated updater runtime. The app was not restarted.');
  const copy=await copyApplicationTree(record.application,root,signal,progress);
  if(copy.sha256!==source.sha256)throw new ApplicationUpdateError('OFE_UPDATE_STALE','The isolated updater runtime differs from this exact installed client.');
  if(![record.previousVersion,record.version].includes(await readApplicationVersion(root,record.platform)))throw new ApplicationUpdateError('OFE_UPDATE_STALE','The isolated updater runtime belongs to a different application version.');
  const verifier=new PlatformUpdateVerifier(record.platform,process.execPath,true);await verifier.verifyApplication(root,record.policy,signal);
  const resources=record.platform==='darwin'?'Contents/Resources':'resources',helper=join(root,resources,'update-helper.cjs'),info=await lstat(helper);
  if(info.isSymbolicLink()||!info.isFile()||info.nlink!==1||info.size<1||info.size>16_777_216)throw new ApplicationUpdateError('OFE_UPDATE_HELPER','This package has no bounded bundled update helper. No alternate executable or shell command was used.');
  const environment=nativeUpdateChildEnvironment();environment.ELECTRON_RUN_AS_NODE='1';
  const executable=join(root,...nativeArchiveLayout(record.platform).executable.split('/'));
  const installation=new ApplicationInstallation({directory,application:record.application,platform:record.platform,version:await readApplicationVersion(record.application,record.platform),verify:(path,policy,requestSignal)=>verifier.verifyApplication(path,policy,requestSignal),ensureUnused:(path,pids,requestSignal)=>verifier.ensureUnused(path,pids,requestSignal)});
  await installation.registerRecoveryRuntime(record.id,{root,executable,helper,sourceSha256:source.sha256});
  const child=spawn(executable,[helper,directory,record.id,mode],{env:environment,stdio:['ignore','pipe','pipe'],detached:true,shell:false});
  await new Promise<void>((resolve,reject)=>{
    let output='',errors='',done=false;
    const finish=(error?:Error)=>{
      if(done)return;done=true;clearTimeout(timer);signal.removeEventListener('abort',cancel);
      child.stdout?.off('data',read);child.off('error',failed);child.off('close',closed);
      if(error){if(child.exitCode===null&&child.signalCode===null)child.kill('SIGTERM');reject(error);}
      else{child.stdout?.resume();child.stderr?.resume();child.unref();resolve();}
    };
    const failed=()=>finish(new ApplicationUpdateError('OFE_UPDATE_HELPER','The owned updater runtime could not start. The current client was not quit and no replacement was authorized.'));
    const closed=()=>finish(new ApplicationUpdateError('OFE_UPDATE_HELPER',`The owned updater did not confirm readiness${errors.includes('OFE_UPDATE_BUSY')?' because another client still uses the app':''}. Current app files remain unchanged; inspect recovery status before retrying.`));
    const cancel=()=>finish(new ApplicationUpdateError('OFE_UPDATE_CANCELLED','Updater startup was cancelled before this client quit. No installed app was replaced.'));
    const read=(chunk:Buffer)=>{
      output+=chunk.toString('utf8');if(output.length>4096){finish(new ApplicationUpdateError('OFE_UPDATE_HELPER','Updater readiness output exceeded its exact budget.'));return;}
      const line=output.split('\n').slice(0,-1).find(value=>value.startsWith('{'));if(!line)return;
      try{const parsed=z.object({ready:z.literal(record.id),pid:z.number().int().positive()}).strict().parse(JSON.parse(line));if(parsed.pid!==child.pid)throw new Error('Wrong helper identity.');finish();}
      catch(error){finish(new ApplicationUpdateError('OFE_UPDATE_HELPER','The updater readiness receipt differs from the exact owned helper.',{cause:error}));}
    };
    const timer=setTimeout(()=>finish(new ApplicationUpdateError('OFE_UPDATE_HELPER','The owned updater did not become ready within two minutes. This client was not quit.')),120_000);
    child.stdout?.on('data',read);child.stderr?.on('data',(chunk:Buffer)=>{errors=(errors+chunk.toString('utf8')).slice(-4096);});
    child.once('error',failed);child.once('close',closed);signal.addEventListener('abort',cancel,{once:true});if(signal.aborted)cancel();
  });
  return{runner:outer,pid:child.pid};
}
export function supportedUpdatePlatform(value:string):NativePlatform|undefined{return value==='darwin'||value==='win32'||value==='linux'?value:undefined;}
