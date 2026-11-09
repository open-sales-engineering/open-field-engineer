import {createHash,randomUUID} from 'node:crypto';
import {mkdir,lstat,readFile,writeFile,readdir,rename,rm} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {join,extname} from 'node:path';
import {BaseFetcher,Updater,type TargetFile} from 'tuf-js';
import {DownloadHTTPError} from 'tuf-js/dist/error.js';
import {Metadata,MetadataKind} from '@tufjs/models';
import {z} from 'zod';
import {updatePolicySchema,updateTargetSchema,updatePreviewSchema,updateStateSchema,compareAppVersions,type UpdatePolicy,type UpdatePreview,type UpdateState} from '@ofe/contracts/domain';
import {NativeError} from './native-files.js';
import tufPackage from 'tuf-js/package.json' with {type:'json'};
import {ApplicationUpdateError,applicationFilesystemError,type ArchiveProgress} from '../../../packages/platform/src/application-archive.js';
import type {ApplicationInstallation,InstallationRecord} from '../../../packages/platform/src/application-installation.js';

const clockSchema=z.object({lastCheckedAt:z.iso.datetime()}).strict();
const hash=(value:Buffer|string)=>createHash('sha256').update(value).digest('hex');
export const compareNativeVersions=compareAppVersions;
type UpdateRole='root'|'timestamp'|'snapshot'|'targets'|'native'|'unknown';
class UpdateFetcher extends BaseFetcher{
  constructor(readonly signal:AbortSignal,readonly origins:Set<string>,readonly loopback:boolean,readonly report:(role:UpdateRole)=>void,readonly bytes?:(url:URL,count:number)=>void){super();}
  async fetch(value:string){
    const url=new URL(value);
    this.report(url.pathname.endsWith('.root.json')?'root':url.pathname.endsWith('timestamp.json')?'timestamp':url.pathname.endsWith('.snapshot.json')?'snapshot':url.pathname.endsWith('.targets.json')?'targets':'unknown');
    if(url.username||url.password||!this.origins.has(url.origin)||url.protocol!=='https:'&&!(this.loopback&&url.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(url.hostname)))throw new NativeError('OFE_UPDATE_URL','Update delivery escaped its baked authenticated source policy.');
    const response=await fetch(url,{headers:{'User-Agent':'Open-Field-Engineer native TUF client'},credentials:'omit',cache:'no-store',redirect:'error',signal:AbortSignal.any([this.signal,AbortSignal.timeout(120_000)])});
    if(!response.ok||!response.body){await response.body?.cancel();throw new DownloadHTTPError('Native update delivery failed',response.status);}
    return response.body.pipeThrough(new TransformStream<Uint8Array<ArrayBuffer>,Uint8Array<ArrayBuffer>>({transform:(chunk,controller)=>{this.bytes?.(url,chunk.byteLength);controller.enqueue(chunk);}}));
  }
}
export interface UpdateDependencies{
  version:string;platform:string;arch:string;packaged:boolean;
  verifyCurrent(policy:UpdatePolicy,signal:AbortSignal):Promise<void>;
  verify(file:string,policy:UpdatePolicy,signal:AbortSignal):Promise<void>;
  confirm(preview:UpdatePreview):Promise<boolean>;
  open(file:string):Promise<string>;
  allowLoopback?:boolean;
  installation?:ApplicationInstallation;
  launchInstallation?(record:InstallationRecord,mode:'apply'|'rollback',signal:AbortSignal):Promise<void>;
  restartContext?():NonNullable<InstallationRecord['restart']>;
  confirmRecovery?(record:InstallationRecord):Promise<boolean>;
}
export class NativeUpdates{
  private policy?:UpdatePolicy;
  private state:UpdateState;
  private selected?:{preview:UpdatePreview;target:TargetFile;file?:string;installationId?:string;consumed:boolean};
  private controller?:AbortController;
  private busy=false;
  private role:UpdateRole='unknown';
  constructor(readonly directory:string,policy:unknown,readonly bootstrap:Buffer|undefined,readonly dependencies:UpdateDependencies){
    if(policy!==undefined)this.policy=updatePolicySchema.parse(policy);
    if(this.policy&&!bootstrap)throw new NativeError('OFE_UPDATE_BOOTSTRAP','A configured publisher policy is missing its authenticated bundled trust root.');
    this.state=updateStateSchema.parse({configured:Boolean(this.policy&&bootstrap),stage:this.policy?'ready':'unconfigured',currentVersion:dependencies.version,trust:{client:`tuf-js/${tufPackage.version}`,specification:'1.0'},message:this.policy?'Publisher trust is configured. Checking does not download or install an application.':'This build has no publisher-bootstrapped TUF root/policy. Updates are unavailable; never trust a root supplied by a mirror.'});
  }
  status(){return updateStateSchema.parse(this.state);}
  cancel(){
    if(this.state.stage==='restarting'){this.state={...this.state,message:'An exact owned helper already accepted restart coordination. It cannot be blindly cancelled or replayed; inspect the retained installation journal if startup fails.'};return;}
    this.controller?.abort(new NativeError('OFE_UPDATE_CANCELLED','Native update verification/download was cancelled. No installer replay was performed.'));
  }
  progress(phase:'extract'|'stage'|'helper',value:ArchiveProgress){
    this.state={...this.state,stage:phase==='extract'?'extracting':'staging',progress:{phase,completed:value.completed,total:value.total,unit:'files'},message:phase==='extract'?'Preflighting and extracting the exact authenticated archive into bounded private staging...':phase==='helper'?'Preparing the exact isolated trusted updater runtime; installed app files remain unchanged...':'Staging the verified app on its installation volume; the current client has not quit...'};
  }
  async inspect(){
    const record=await this.dependencies.installation?.status();
    if(!record)return this.status();
    this.state={...this.state,installation:{id:record.id,version:record.version,previousVersion:record.previousVersion,state:record.state,restartConfirmed:Boolean(record.restartConfirmedAt),failureCode:record.failureCode}};
    if(!this.busy&&!this.selected){
      if(record.state==='accepted')this.state={...this.state,stage:'current',message:'The exact updated app acknowledged healthy startup. Its unchanged previous application and trusted update metadata remain retained.'};
      else if(record.state==='rolled-back')this.state={...this.state,stage:'recovered',message:record.restartConfirmedAt?'The exact previous app acknowledged recovery startup. No update, provider action or server job was replayed.':'The previous application files were preserved/restored. Restart confirmation is still pending; this is not proof of a healthy process.'};
      else this.state={...this.state,stage:'recovery-required',message:'A retained installation attempt needs a fresh authenticated recheck or explicit recovery. No interrupted replacement, source action or trust reset was replayed.'};
    }
    return this.status();
  }
  async acknowledgeStartup(id:string,restored=false){
    const installation=this.dependencies.installation;
    if(!installation)throw new NativeError('OFE_UPDATE_RECOVERY','This client cannot acknowledge the retained installation protocol.');
    if(restored)await installation.acknowledgeRestored(id);else await installation.acknowledge(id);
    return this.inspect();
  }
  private async regular(path:string,max:number){
    const info=await lstat(path);if(!info.isFile()||info.isSymbolicLink()||info.nlink!==1||info.size>max)throw new NativeError('OFE_UPDATE_STORAGE','Update trust/cache files must remain bounded regular non-linked files.');return info;
  }
  private async prepare(signal:AbortSignal){
    const policy=this.policy;
    if(!policy||!this.bootstrap)throw new NativeError('OFE_UPDATE_UNCONFIGURED','No authenticated publisher bootstrap is installed.');
    if(!this.dependencies.packaged&&!this.dependencies.allowLoopback)throw new NativeError('OFE_UPDATE_DEVELOPMENT','Install/update actions are unavailable in an unsigned development client.');
    if(policy.platform!==this.dependencies.platform||policy.arch!==this.dependencies.arch)throw new NativeError('OFE_UPDATE_PLATFORM','The baked update target does not belong to this installed platform/architecture.');
    if(!this.dependencies.allowLoopback&&[policy.metadataUrl,policy.targetsUrl].some(value=>new URL(value).protocol!=='https:'))throw new NativeError('OFE_UPDATE_URL','Production update repositories must use HTTPS.');
    this.role='native';await this.dependencies.verifyCurrent(policy,signal);this.role='root';
    if(hash(this.bootstrap)!==policy.bootstrapSha256)throw new NativeError('OFE_UPDATE_BOOTSTRAP','The bundled trust root differs from its authenticated package policy.');
    const root=Metadata.fromJSON(MetadataKind.Root,z.record(z.string(),z.json()).parse(JSON.parse(this.bootstrap.toString('utf8'))));root.verifyDelegate('root',root);
    await mkdir(this.directory,{recursive:true,mode:0o700});const top=await lstat(this.directory);if(top.isSymbolicLink()||!top.isDirectory())throw new NativeError('OFE_UPDATE_STORAGE','Update storage must be a dedicated real directory.');
    const metadata=join(this.directory,'metadata'),targets=join(this.directory,'targets');await mkdir(metadata,{recursive:true,mode:0o700});await mkdir(targets,{recursive:true,mode:0o700});
    for(const dir of[metadata,targets])if((await lstat(dir)).isSymbolicLink())throw new NativeError('OFE_UPDATE_STORAGE','Update trust/cache directories cannot be linked.');
    const names=await readdir(metadata),rootPath=join(metadata,'root.json');
    let clock:z.infer<typeof clockSchema>|undefined;try{await this.regular(join(this.directory,'clock.json'),1024);clock=clockSchema.parse(JSON.parse(await readFile(join(this.directory,'clock.json'),'utf8')));}catch(error){if(!error||typeof error!=='object'||!('code'in error)||error.code!=='ENOENT')throw error;}
    if(clock&&Date.now()<Date.parse(clock.lastCheckedAt)-300_000)throw new NativeError('OFE_UPDATE_CLOCK','The update clock moved backwards. Trusted metadata was not reset; correct the clock or use authenticated operator recovery.');
    if(!names.includes('root.json')){
      if(names.length||clock)throw new NativeError('OFE_UPDATE_TRUST_LOST','Trusted update state lost its root. Do not clear the cache to bypass rollback protection; authenticated recovery is required.');
      await writeFile(rootPath,this.bootstrap,{flag:'wx',mode:0o600});
    }
    for(const name of names){if(!/^[A-Za-z0-9_.%/-]+\.json$/.test(name)||name.includes('/')||name.includes('..'))throw new NativeError('OFE_UPDATE_STORAGE','Unexpected trusted metadata entries require authenticated inspection.');await this.regular(join(metadata,name),2_097_152);}
    const updater=new Updater({metadataDir:metadata,metadataBaseUrl:policy.metadataUrl,targetDir:targets,targetBaseUrl:policy.targetsUrl,fetcher:new UpdateFetcher(signal,new Set([new URL(policy.metadataUrl).origin,new URL(policy.targetsUrl).origin]),Boolean(this.dependencies.allowLoopback),role=>{this.role=role;},(url,count)=>{
      if(this.state.stage!=='downloading'||url.pathname.endsWith('.json')||!this.state.preview)return;
      const completed=(this.state.progress?.phase==='download'?this.state.progress.completed:0)+count,total=this.state.preview.bytes;
      if(completed>total)throw new NativeError('OFE_UPDATE_TARGET','The target stream exceeded its exact authenticated byte length.');
      this.state={...this.state,progress:{phase:'download',completed,total,unit:'bytes'}};
    }),config:{maxRootRotations:32,maxDelegations:16,rootMaxLength:262144,timestampMaxLength:65536,snapshotMaxLength:524288,targetsMaxLength:1048576,fetchRetries:0,fetchRetry:false}});
    const trustedRoot=Metadata.fromJSON(MetadataKind.Root,z.record(z.string(),z.json()).parse(JSON.parse(await readFile(rootPath,'utf8'))));this.state={...this.state,trust:{client:`tuf-js/${tufPackage.version}`,specification:'1.0',rootVersion:trustedRoot.signed.version}};
    await updater.refresh();signal.throwIfAborted();const refreshedRoot=Metadata.fromJSON(MetadataKind.Root,z.record(z.string(),z.json()).parse(JSON.parse(await readFile(rootPath,'utf8'))));this.state={...this.state,trust:{client:`tuf-js/${tufPackage.version}`,specification:'1.0',rootVersion:refreshedRoot.signed.version}};const target=await updater.getTargetInfo(policy.targetPath);
    if(!target||target.length<1||target.length>536_870_912||!target.hashes.sha256||!/^[a-f0-9]{64}$/.test(target.hashes.sha256))throw new NativeError('OFE_UPDATE_TARGET','No exact authorized bounded SHA-256 target exists for this configured application.');
    const custom=updateTargetSchema.parse(target.custom);
    if(custom.appId!==policy.appId||custom.channel!==policy.channel||custom.platform!==policy.platform||custom.arch!==policy.arch||policy.channel==='stable'&&custom.appVersion.split('+')[0]!.includes('-'))throw new NativeError('OFE_UPDATE_TARGET','Authenticated target metadata has a different application, channel, platform or architecture.');
    if((policy.delivery==='archive')!==Boolean(custom.archive))throw new NativeError('OFE_UPDATE_TARGET','The authenticated target delivery/layout differs from the baked publisher policy.');
    const temporary=join(this.directory,`.clock-${randomUUID()}.tmp`);try{await writeFile(temporary,JSON.stringify({lastCheckedAt:new Date().toISOString()}),{flag:'wx',mode:0o600});await rename(temporary,join(this.directory,'clock.json'));}finally{await rm(temporary,{force:true});}
    return{policy,updater,target,custom};
  }
  private async operation<T>(action:(signal:AbortSignal)=>Promise<T>){
    if(this.busy)throw new NativeError('OFE_UPDATE_BUSY','A native update operation is already active. Wait or cancel it first.');
    this.busy=true;const controller=new AbortController(),signal=AbortSignal.any([controller.signal,AbortSignal.timeout(600_000)]);this.controller=controller;
    try{return await action(signal);}
    catch(error){let failure=signal.aborted&&this.state.stage!=='unknown'?signal.reason:applicationFilesystemError(error)??error;if(failure instanceof ApplicationUpdateError)failure=new NativeError(failure.code,failure.message);if(failure instanceof Error&&failure.name==='TimeoutError')failure=new NativeError('OFE_UPDATE_TIMEOUT','The bounded native update operation timed out. No trust reset or installer retry was performed.');controller.abort();this.state={...this.state,stage:this.state.stage==='unknown'?'unknown':'failed',trust:{client:`tuf-js/${tufPackage.version}`,specification:'1.0',...this.state.trust,failedRole:this.role},message:failure instanceof NativeError?failure.message:'TUF metadata, artifact integrity or native signature verification failed. No trust reset, mirror fallback or installer retry was used.'};if(failure instanceof NativeError)throw failure;throw new NativeError('OFE_UPDATE_VERIFY',this.state.message);}
    finally{this.busy=false;this.controller=undefined;}
  }
  check(){return this.operation(async signal=>{
    this.state={...this.state,stage:'checking',message:'Verifying sequential root, timestamp, snapshot and exact target authorization...'};this.selected=undefined;
    const verified=await this.prepare(signal);
    if(compareNativeVersions(verified.custom.appVersion,this.dependencies.version)<=0){this.state={configured:true,stage:'current',currentVersion:this.dependencies.version,trust:this.state.trust,message:'Authenticated metadata has no newer permitted release. No downgrade or installer action was taken.'};return this.status();}
    const preview=updatePreviewSchema.parse({id:randomUUID(),version:verified.custom.appVersion,targetPath:verified.policy.targetPath,bytes:verified.target.length,sha256:verified.target.hashes.sha256,checkedAt:new Date().toISOString(),expiresAt:new Date(Date.now()+3600_000).toISOString(),channel:verified.policy.channel,delivery:verified.policy.delivery??'installer'});
    this.selected={preview,target:verified.target,consumed:false};this.state={configured:true,stage:'available',currentVersion:this.dependencies.version,preview,trust:this.state.trust,message:verified.policy.unsignedDevelopment?'TUF-authorized preview archive available under the explicit unsigned development policy. Exact bytes, bounded extraction and embedded identity still require verification.':'TUF-authorized release available. Exact bytes and the required native publisher policy still need verification.'};return this.status();
  });}
  private current(id:string){const value=this.selected;if(!value||value.preview.id!==id||value.consumed||Date.parse(value.preview.expiresAt)<=Date.now())throw new NativeError('OFE_UPDATE_STALE','This update preview expired, changed or was consumed. Recheck authenticated metadata; do not replay an installer request.');return value;}
  private async revalidate(id:string,signal:AbortSignal){
    const selected=this.current(id),verified=await this.prepare(signal);
    if(verified.target.length!==selected.preview.bytes||verified.target.hashes.sha256!==selected.preview.sha256||verified.custom.appVersion!==selected.preview.version)throw new NativeError('OFE_UPDATE_STALE','Authenticated release metadata changed after review. No substitute artifact was used.');
    return{selected,...verified};
  }
  download(id:string){return this.operation(async signal=>{
    const verified=await this.revalidate(id,signal);this.state={...this.state,stage:'downloading',progress:{phase:'download',completed:0,total:verified.target.length,unit:'bytes'},message:'Downloading the exact authorized bytes without cookies or source credentials...'};
    const extension=extname(verified.policy.targetPath),allowed=verified.policy.delivery==='archive'?['.zip']:verified.policy.platform==='darwin'?['.dmg','.pkg']:verified.policy.platform==='win32'?['.exe','.msi']:['.AppImage','.deb','.rpm'];
    if(!allowed.includes(extension))throw new NativeError('OFE_UPDATE_INSTALLER','The authorized target is not an allowed native installer format.');
    const path=join(this.directory,'targets',`${verified.selected.preview.sha256}${extension}`);
    try{await this.regular(path,536_870_912);await verified.target.verify(createReadStream(path));}catch(error){
      if(error&&typeof error==='object'&&'code'in error&&error.code==='ENOENT'){
        try{await verified.updater.downloadTarget(verified.target,path);}catch(downloadError){await rm(path,{force:true});throw downloadError;}
      }else throw error;
    }
    await this.regular(path,536_870_912);await verified.target.verify(createReadStream(path));this.role='native';
    this.state={...this.state,progress:{phase:'download',completed:verified.target.length,total:verified.target.length,unit:'bytes'}};
    if(verified.policy.delivery==='archive'){
      const installation=this.dependencies.installation,archive=verified.custom.archive;
      if(!installation||!archive)throw new NativeError('OFE_UPDATE_UNAVAILABLE','This authenticated archive has no supported installation adapter. No installer fallback was used.');
      this.state={...this.state,stage:'extracting',message:'Verifying the complete archive inventory, bounded extraction and real embedded app version...'};
      const record=await installation.prepare(path,{version:verified.custom.appVersion,sha256:verified.selected.preview.sha256,bytes:verified.target.length,archive,policy:verified.policy},signal);
      verified.selected.installationId=record.id;
      this.state={...this.state,installation:{id:record.id,version:record.version,previousVersion:record.previousVersion,state:record.state,restartConfirmed:false}};
    }else await this.dependencies.verify(path,verified.policy,signal);
    signal.throwIfAborted();
    verified.selected.file=path;this.state={...this.state,stage:'verified',message:verified.policy.delivery==='archive'?'The exact TUF-authorized archive, bounded layout, real embedded version and required publisher policy verified. The installed app remains unchanged; replacement/restart still need exact native confirmation.':'Exact length/hash and native publisher/signature policy verified. Installation is not automatic and still needs an exact native confirmation.'};return this.status();
  });}
  install(id:string,sha256:string){return this.operation(async signal=>{
    let verified=await this.revalidate(id,signal);const file=verified.selected.file;
    if(!file||verified.selected.preview.sha256!==sha256)throw new NativeError('OFE_UPDATE_STALE','Download and verify the exact reviewed artifact before installation.');
    await this.regular(file,536_870_912);await verified.target.verify(createReadStream(file));this.role='native';
    if(verified.policy.delivery!=='archive')await this.dependencies.verify(file,verified.policy,signal);
    if(!await this.dependencies.confirm(verified.selected.preview)){this.state={...this.state,stage:'verified',message:'Native installation confirmation was declined. No installer was opened.'};return this.status();}
    verified=await this.revalidate(id,signal);await verified.target.verify(createReadStream(file));
    if(verified.policy.delivery==='archive'){
      const installation=this.dependencies.installation,attempt=verified.selected.installationId,restart=this.dependencies.restartContext?.();
      if(!installation||!attempt||!restart||!this.dependencies.launchInstallation)throw new NativeError('OFE_UPDATE_UNAVAILABLE','The exact archive restart/installation adapter is unavailable. No OS installer fallback was used.');
      signal.throwIfAborted();verified.selected.consumed=true;this.state={...this.state,stage:'staging',message:'Staging only the exact verified application; server jobs and profile data remain independent...'};
      const record=await installation.stage(attempt,restart,signal);await this.dependencies.launchInstallation(record,'apply',signal);
      this.state={...this.state,stage:'restarting',installation:{id:record.id,version:record.version,previousVersion:record.previousVersion,state:record.state,restartConfirmed:false},message:'The exact owned updater acknowledged readiness. This client will quit and restart; healthy startup or verified recovery must still be acknowledged. No server job or credential action was replayed.'};
      return this.status();
    }
    await this.dependencies.verify(file,verified.policy,signal);signal.throwIfAborted();verified.selected.consumed=true;
    this.state={...this.state,stage:'unknown',message:'An exact installer request is being handed to the operating system. Review its outcome before any new request.'};
    let error:string;try{error=await this.dependencies.open(file);}catch{throw new NativeError('OFE_UPDATE_UNKNOWN','The OS installer outcome is uncertain. This request was consumed and will not be replayed automatically.');}
    if(error)throw new NativeError('OFE_UPDATE_UNKNOWN','The OS did not confirm opening the installer. Inspect the outcome before rechecking; no automatic retry occurred.');
    this.state={...this.state,stage:'install-requested',message:'The operating system accepted the verified installer request. Finish installation manually; this is not proof of installation. Server jobs were not stopped and the client did not self-replace.'};return this.status();
  });}
  recover(id:string){return this.operation(async signal=>{
    this.role='native';const installation=this.dependencies.installation,record=await installation?.status();
    if(!installation||!record||record.id!==id||!this.dependencies.confirmRecovery||!this.dependencies.launchInstallation||!this.dependencies.restartContext)throw new NativeError('OFE_UPDATE_RECOVERY','The exact retained recovery attempt or native recovery adapter is unavailable. Preserve its journal; no guessed path or trust reset was used.');
    if(['accepted','rolled-back'].includes(record.state))throw new NativeError('OFE_UPDATE_STALE','This installation attempt is already complete and cannot be replayed as recovery.');
    if(!await this.dependencies.confirmRecovery(record))return this.inspect();
    await installation.bindRestart(id,this.dependencies.restartContext());
    const current=await installation.status();if(!current)throw new NativeError('OFE_UPDATE_STALE','The recovery journal changed after confirmation.');
    await this.dependencies.launchInstallation(current,'rollback',signal);
    this.selected=undefined;this.state={...this.state,stage:'restarting',message:'The exact owned recovery helper is ready. This client will close before restoring or preserving the pinned previous app. Actual startup must still be acknowledged; no trust reset or external-action replay was used.'};return this.status();
  });}
}
