import {createHash,createPrivateKey,generateKeyPairSync,randomBytes,randomUUID} from 'node:crypto';
import {lstat,mkdir,readFile,writeFile,rename,rm,readdir,realpath,chown,chmod,link,open} from 'node:fs/promises';
import {join,dirname,resolve} from 'node:path';
import {z} from 'zod';
import {operatorBackupSchema,operatorExecutionSchema,operatorPlanRequestSchema,operatorPlanSchema,operatorStatusSchema,type OperatorAction,type OperatorBackup,type OperatorPlan} from '@ofe/contracts/domain';
import {StorageError,storagePolicySchema,storageKeyFingerprint,signStorageReceipt,type StoragePolicy} from '../../../../packages/platform/src/protected-storage.js';
import {readConfig} from '../config.js';
import {operatorCommand,type OperatorCommand} from './commands.js';
import {LinuxStorageProbe,type StorageProbe} from './linux-storage.js';
import {operatorConfigSchema,type OperatorConfig} from './config.js';
import {archiveManifestSchema,encryptFullArchive,decryptFullArchive,fileDigest,productionArchiveLimits,type ArchiveLimits} from './archive.js';
import {protectedCompose,type ProtectedImages} from './compose.js';
import {recoverySql} from './recovery.js';

const image=z.string().regex(/^sha256:[a-f0-9]{64}$/);
const generationSchema=z.object({
  format:z.literal('open-field-engineer-installation'),version:z.literal(1),installationId:z.uuid(),publicKey:z.string().min(60).max(2048),
  postgresImage:image,serverImage:image,architecture:z.enum(['x64','arm64']),databaseMajor:z.literal(18),createdAt:z.iso.datetime(),
}).strict();
type Generation=z.infer<typeof generationSchema>;
const activeSchema=z.object({generationId:z.uuid(),needsReview:z.boolean()}).strict();
const operationSchema=z.object({id:z.uuid(),action:z.enum(['initialize','start','stop','backup','restore','activate']),at:z.iso.datetime(),outcome:z.enum(['running','completed','uncertain']),message:z.string().max(1000)}).strict();
const containerSchema=z.object({
  Id:z.string().regex(/^[a-f0-9]{64}$/),State:z.object({Running:z.boolean(),Paused:z.boolean().default(false),Restarting:z.boolean().default(false)}),
  Config:z.object({Labels:z.record(z.string(),z.string()).nullable()}),Mounts:z.array(z.object({Type:z.string(),Source:z.string(),Destination:z.string(),RW:z.boolean()})),
});
type Container=z.infer<typeof containerSchema>;
export interface OperatorDependencies{
  probe?:StorageProbe;run?:OperatorCommand;archiveLimits?:ArchiveLimits;
  owners?:{postgres:{uid:number;gid:number};runtime:{uid:number;gid:number};operator:{uid:number;gid:number}};
  migrations:{version:string;checksum:string}[];
}
const within=(root:string,path:string)=>path===root||path.startsWith(`${root}/`);
const digest=(input:unknown)=>createHash('sha256').update(JSON.stringify(input)).digest('hex');
function absent(error:unknown){return Boolean(error&&typeof error==='object'&&'code'in error&&error.code==='ENOENT');}
export class OperatorService{
  readonly config:OperatorConfig;
  private readonly probe:StorageProbe;
  private readonly run:OperatorCommand;
  private readonly limits:ArchiveLimits;
  private readonly owners:NonNullable<OperatorDependencies['owners']>;
  private readonly control:string;
  private readonly publicDirectory:string;
  private readonly plans=new Map<string,{preview:OperatorPlan;revision:string}>();
  private policy?:StoragePolicy;
  private receiptState:'protected'|'maintenance'='maintenance';
  private timer?:ReturnType<typeof setInterval>;
  private busy=false;
  private closing=false;
  private idle?:ReturnType<typeof Promise.withResolvers<void>>;
  private locked=false;
  private lastFailure?:string;
  private lockId=randomUUID();
  private receiptTail:Promise<void>=Promise.resolve();
  constructor(config:OperatorConfig,readonly dependencies:OperatorDependencies){
    this.config=operatorConfigSchema.parse(config);this.probe=dependencies.probe??new LinuxStorageProbe(config.storage);this.run=dependencies.run??operatorCommand;this.limits=dependencies.archiveLimits??productionArchiveLimits;
    this.owners=dependencies.owners??{postgres:{uid:999,gid:999},runtime:{uid:1000,gid:1000},operator:{uid:0,gid:0}};
    this.control=join(config.storage.mountDirectory,'control');this.publicDirectory=join(this.control,'public');
  }
  private generation(id:string){return join(this.config.storage.mountDirectory,'generations',z.uuid().parse(id));}
  private async privateJson(path:string,max=65536){
    const info=await lstat(path);
    if(!info.isFile()||info.isSymbolicLink()||info.nlink!==1||info.size>max||(info.mode&0o077)!==0)throw new StorageError('OFE_OPERATOR_FILE','Operator state/secrets must remain bounded private regular files.');
    return JSON.parse(await readFile(path,'utf8'));
  }
  private async optionalJson(path:string){try{return await this.privateJson(path);}catch(error){if(absent(error))return undefined;throw error;}}
  private async atomic(path:string,value:unknown,publicFile=false){
    const temporary=join(dirname(path),`.${randomUUID()}.tmp`);
    try{
      const handle=await open(temporary,'wx',publicFile?0o644:0o600);try{await handle.chmod(publicFile?0o644:0o600);await handle.writeFile(JSON.stringify(value)+'\n');await handle.sync();}finally{await handle.close();}
      await rename(temporary,path);const directory=await open(dirname(path),'r');try{await directory.sync();}finally{await directory.close();}
    }finally{await rm(temporary,{force:true});}
  }
  async open(){
    await this.probe.verify();
    for(const [path,mode]of[[this.control,0o700],[join(this.config.storage.mountDirectory,'generations'),0o700],[this.publicDirectory,0o755],[this.config.backupDirectory,0o700]]as const){
      const created=await mkdir(path,{mode,recursive:true});if(created!==undefined)await chmod(path,mode);const info=await lstat(path);
      if(!info.isDirectory()||info.isSymbolicLink()||await realpath(path)!==path||info.uid!==this.owners.operator.uid||(info.mode&0o077)!==(mode&0o077))throw new StorageError('OFE_OPERATOR_DIRECTORY','Operator storage/backup paths must remain canonical owned private directories; public receipts alone use a read-only public directory.');
    }
    const lock=join(this.control,'operator.lock');
    try{await writeFile(lock,JSON.stringify({id:this.lockId,pid:process.pid,startedAt:new Date().toISOString()}),{flag:'wx',mode:0o600});this.locked=true;}
    catch(error){if(error&&typeof error==='object'&&'code'in error&&error.code==='EEXIST')throw new StorageError('OFE_OPERATOR_LOCK','Another operator or an interrupted lock owns this storage. Verify its exact PID/start identity before manually recovering the named lock; no automatic lock stealing occurred.');throw error;}
    this.timer=setInterval(()=>{if(!this.policy)return;void this.refreshReceipt().catch(error=>{const code=error instanceof StorageError?error.code:'OFE_STORAGE_RECEIPT';if(this.lastFailure!==code)console.error(`[${code}] Protected storage refresh failed; no fresh protected receipt or fallback was issued.`);this.lastFailure=code;this.receiptState='maintenance';});},2000);this.timer.unref();
    return this;
  }
  async close(){
    this.closing=true;await this.idle?.promise;
    if(this.timer)clearInterval(this.timer);
    this.receiptState='maintenance';
    const failures:unknown[]=[];
    try{if(this.policy)await this.refreshReceipt();}catch(error){failures.push(error);}
    try{if(this.locked){const current=z.object({id:z.uuid()}).parse(await this.privateJson(join(this.control,'operator.lock')));if(current.id!==this.lockId)throw new StorageError('OFE_OPERATOR_LOCK','Operator lock identity changed; it was preserved.');await rm(join(this.control,'operator.lock'));this.locked=false;}}catch(error){failures.push(error);}
    if(failures.length)throw new AggregateError(failures,'Operator shutdown could not finish storage admission/lock cleanup. Inspect both before restarting.');
  }
  private async active(){const value=await this.optionalJson(join(this.control,'active.json'));return value?activeSchema.parse(value):undefined;}
  private async metadata(id:string){return generationSchema.parse(await this.privateJson(join(this.generation(id),'secrets/installation.json')));}
  private async containers(){
    const output=(await this.run('/usr/bin/docker',['--host','unix:///var/run/docker.sock','ps','--all','--quiet','--no-trunc'])).trim();
    if(!output)return[];
    const ids=output.split(/\s+/);if(ids.length>256||ids.some(id=>!/^[a-f0-9]{64}$/.test(id)))throw new StorageError('OFE_OPERATOR_CONTAINERS','The local container inventory exceeds the bounded dedicated-deployment policy.');
    return z.array(containerSchema).max(256).parse(JSON.parse(await this.run('/usr/bin/docker',['--host','unix:///var/run/docker.sock','inspect','--type','container',...ids],{maxBytes:8_388_608})));
  }
  private mounted(container:Container){return container.Mounts.some(mount=>mount.Type==='bind'&&within(this.config.storage.mountDirectory,resolve(mount.Source)));}
  private live(container:Container){return container.State.Running||container.State.Paused||container.State.Restarting;}
  private async backups(){
    const records:OperatorBackup[]=[];
    for(const name of(await readdir(this.config.backupDirectory)).sort()){
      if(!/^[a-f0-9-]{36}\.json$/.test(name))continue;
      const record=operatorBackupSchema.parse(await this.privateJson(join(this.config.backupDirectory,name))),path=join(this.config.backupDirectory,`${record.id}.ofebkp`),info=await lstat(path);
      if(name!==`${record.id}.json`||records.some(prior=>prior.id===record.id)||!info.isFile()||info.isSymbolicLink()||info.nlink!==1||info.size!==record.bytes||info.size>this.limits.maxBytes+this.limits.maxEntries*65536||(info.mode&0o077)!==0)throw new StorageError('OFE_BACKUP_CATALOG','An encrypted archive record/file no longer matches. No empty catalog or substitute archive is used.');
      records.push(record);if(records.length>100)throw new StorageError('OFE_BACKUP_CATALOG','The operator catalog exceeds 100 archives. Move older encrypted copies to independently managed retention storage before continuing.');
    }
    return records.reverse();
  }
  async status(){
    const proof=await this.probe.verify(),active=await this.active(),metadata=active?await this.metadata(active.generationId):undefined,containers=await this.containers(),backups=await this.backups(),operation=operationSchema.optional().parse(await this.optionalJson(join(this.control,'operation.json')));
    const revision=digest({mount:{device:proof.device,mountId:proof.mountId,luksUuid:proof.luksUuid},active,metadata,containers:containers.filter(container=>this.mounted(container)||container.Config.Labels?.['com.docker.compose.project']===this.config.project).map(container=>({id:container.Id,state:container.State})),backups,operation});
    return operatorStatusSchema.parse({revision,storage:{state:'verified',...proof},initialized:Boolean(active),installationId:metadata?.installationId,generationId:active?.generationId,needsReview:active?.needsReview??false,running:containers.some(container=>this.mounted(container)&&this.live(container)),busy:this.busy,backups,lastOutcome:this.lastFailure?`${this.lastFailure}: encrypted storage admission is degraded; inspect before restarting.`:operation?`${operation.outcome}: ${operation.message}`:'No operator action has run.',coverage:'Root-only Linux/LUKS2 + dedicated local Docker Compose. Full archives include the entire stopped PostgreSQL cluster, every server-owned business file, logs, configuration and original keys/UIDs. Browser/native local caches are separate. No real disk formatting, automatic replay or ordinary workspace admin access.',maximumPlaintextBytes:this.limits.maxBytes,maximumEntries:this.limits.maxEntries});
  }
  async plan(input:unknown){
    if(this.busy||this.closing)throw new StorageError('OFE_OPERATOR_BUSY','An operator action is running or the console is closing. Inspect its outcome before another request.');
    const request=operatorPlanRequestSchema.parse(input),status=await this.status();
    if(request.expectedRevision!==status.revision)throw new StorageError('OFE_OPERATOR_STALE','Storage, services, generation or backup inventory changed. Refresh and review a new exact plan.');
    if(request.action==='initialize'&&status.initialized||request.action!=='initialize'&&request.action!=='restore'&&!status.initialized)throw new StorageError('OFE_OPERATOR_STATE','This action does not match the current installation state.');
    if(status.needsReview&&['start','backup'].includes(request.action)||request.action==='activate'&&!status.needsReview)throw new StorageError('OFE_RESTORE_REVIEW','The restored generation must be reviewed and explicitly activated before normal services or a new backup.');
    if(request.action==='initialize'&&!this.config.bootstrap)throw new StorageError('OFE_OPERATOR_BOOTSTRAP','First initialization requires explicit private bootstrap credentials in the operator configuration.');
    const backup=request.action==='restore'?status.backups.find(backup=>backup.id===request.backupId):undefined;
    if(request.action==='restore'&&!backup)throw new StorageError('OFE_BACKUP_NOT_FOUND','Select an exact existing encrypted full-state archive.');
    if(backup&&await fileDigest(join(this.config.backupDirectory,`${backup.id}.ofebkp`))!==backup.sha256)throw new StorageError('OFE_BACKUP_INTEGRITY','The selected encrypted archive digest changed. No restore plan was admitted.');
    const effects:Record<OperatorAction,string[]>={
      initialize:['Create a new encrypted generation with independent database/runtime/master/operator keys. Never format, mount or overwrite an existing filesystem.','Pin the already-built local PostgreSQL/server image IDs. Services do not start until separately confirmed.'],
      start:['Stop only verified containers owned by this exact project/mount, then start the pinned protected database, migration and HTTP services.','Require fresh signed operator receipts, original installation identity and runtime maintenance fences. No unencrypted or remote Docker fallback.'],
      stop:['Fence new work, drain and stop only this verified deployment. No unrelated process/container is terminated.'],
      backup:['Fence and stop this entire deployment; inspect only isolated PostgreSQL installation/schema/topology, then confirm no running container retains storage and PostgreSQL is cleanly shut down.','Stream every database/business/key file and original UID/GID into an authenticated encrypted archive outside the live tree. The independent passphrase is never retained.','Leave services stopped. Starting them is a separate reviewed action.'],
      restore:['Stop this deployment and authenticate the exact archive into a new private encrypted generation. Keep the existing generation unchanged.','Use only the original pinned images. Start only network-isolated PostgreSQL to invalidate sessions/OAuth/approvals, stop jobs, disable schedules and retain uncertain write outcomes.','Leave the new generation quarantined/stopped. Separately attest original-source fencing, review and activate; no normal HTTP/provider/job startup is automatic.'],
      activate:['Require explicit original-source fencing and review of disabled schedules, invalidated sessions and uncertain external actions.','Clear only completed recovery quarantine in network-isolated PostgreSQL, then stop it. Starting normal services remains a separate confirmation.'],
    };
    const preview=operatorPlanSchema.parse({id:randomUUID(),action:request.action,expiresAt:new Date(Date.now()+300_000).toISOString(),confirmation:`${request.action.toUpperCase()} ${backup?.id??status.generationId??this.config.project}`,installationId:backup?.installationId??status.installationId,generationId:status.generationId,backupId:backup?.id,sha256:backup?.sha256,bytes:backup?.bytes,effects:effects[request.action],requiresPassphrase:['backup','restore'].includes(request.action),requiresSourceFenced:['restore','activate'].includes(request.action)});
    for(const[id,plan]of this.plans)if(Date.parse(plan.preview.expiresAt)<=Date.now())this.plans.delete(id);
    if(this.plans.size>=5)throw new StorageError('OFE_OPERATOR_PLAN_LIMIT','Too many active operator previews. Let unused plans expire before preparing another.');
    this.plans.set(preview.id,{preview,revision:status.revision});return preview;
  }
  async execute(input:unknown){
    if(this.busy||this.closing)throw new StorageError('OFE_OPERATOR_BUSY','An operator action is running or the console is closing.');
    const request=operatorExecutionSchema.parse(input),selected=this.plans.get(request.planId);
    if(!selected||Date.parse(selected.preview.expiresAt)<=Date.now()||request.confirmation!==selected.preview.confirmation||selected.preview.requiresPassphrase&&!request.passphrase||selected.preview.requiresSourceFenced&&!request.sourceFenced)throw new StorageError('OFE_OPERATOR_APPROVAL','The exact current plan, confirmation, independent passphrase and source-fencing acknowledgement are required.');
    this.busy=true;this.idle=Promise.withResolvers<void>();this.plans.delete(request.planId);
    const operation={id:selected.preview.id,action:selected.preview.action,at:new Date().toISOString()};
    try{
      if((await this.status()).revision!==selected.revision)throw new StorageError('OFE_OPERATOR_STALE','The deployment changed after review. This consumed plan cannot execute or retry.');
      await this.atomic(join(this.control,'operation.json'),{...operation,outcome:'running',message:'An exact operator action was admitted. Inspect any interrupted outcome; it will never replay automatically.'});
      const action=selected.preview.action;
      if(action==='initialize')await this.initialize();
      else if(action==='start')await this.start();
      else if(action==='stop')await this.stop();
      else if(action==='backup')await this.backup(request.passphrase!);
      else if(action==='restore')await this.restore(selected.preview,request.passphrase!);
      else await this.activate();
      await this.atomic(join(this.control,'operation.json'),{...operation,outcome:'completed',message:`${action} completed. Services are ${action==='start'?'explicitly started under fresh protection':'not automatically started'}; no uncertain external action was replayed.`});
      this.lastFailure=undefined;
    }catch(error){
      this.receiptState='maintenance';
      if(this.policy)try{await this.refreshReceipt();}catch{console.error('[OFE_STORAGE_RECEIPT] Failed action could not publish maintenance; the old bounded receipt will expire without renewal.');}
      await this.atomic(join(this.control,'operation.json'),{...operation,outcome:'uncertain',message:'The consumed action did not complete cleanly. Inspect containers, generations and archives before preparing any new action; no automatic retry occurred.'});
      throw error;
    }finally{this.busy=false;this.idle?.resolve();this.idle=undefined;}
    return this.status();
  }
  private async images():Promise<ProtectedImages>{
    const identify=async(name:string)=>image.parse((await this.run('/usr/bin/docker',['--host','unix:///var/run/docker.sock','image','inspect','--format','{{.Id}}',name])).trim());
    return{postgresImage:await identify(this.config.postgresImage),serverImage:await identify(this.config.serverImage)};
  }
  private async requireImages(metadata:Generation){
    for(const id of[metadata.postgresImage,metadata.serverImage])if((await this.run('/usr/bin/docker',['--host','unix:///var/run/docker.sock','image','inspect','--format','{{.Id}}',id])).trim()!==id)throw new StorageError('OFE_RESTORE_IMAGE','The exact original recovery images are unavailable locally. No new tag, remote pull or substitute binary was used.');
    if(metadata.architecture!==process.arch)throw new StorageError('OFE_RESTORE_PLATFORM','Physical PostgreSQL recovery requires the original host architecture and pinned image.');
  }
  private async initialize(){
    await this.assertOffline();
    if(await this.active())throw new StorageError('OFE_OPERATOR_STATE','An active generation already exists.');
    if((await readdir(join(this.config.storage.mountDirectory,'generations'))).some(name=>z.uuid().safeParse(name).success)||(await this.containers()).some(container=>container.Config.Labels?.['com.docker.compose.project']===this.config.project))throw new StorageError('OFE_OPERATOR_STATE','Existing generations or project containers require explicit recovery, not a fresh installation that bypasses lost state.');
    const images=await this.images(),id=randomUUID(),installationId=randomUUID(),directory=this.generation(id),keys=generateKeyPairSync('ed25519'),publicKey=keys.publicKey.export({format:'pem',type:'spki'}).toString(),metadata=generationSchema.parse({format:'open-field-engineer-installation',version:1,installationId,publicKey,...images,architecture:process.arch,databaseMajor:18,createdAt:new Date().toISOString()});
    await mkdir(directory,{mode:0o700});
    for(const name of['postgres','business','secrets'])await mkdir(join(directory,name),{mode:0o700});
    await chown(join(directory,'postgres'),this.owners.postgres.uid,this.owners.postgres.gid);await chown(join(directory,'business'),this.owners.runtime.uid,this.owners.runtime.gid);
    const rootPassword=randomBytes(32).toString('base64url'),runtimePassword=randomBytes(32).toString('base64url'),masterKey=randomBytes(32).toString('base64');
    const environment={...this.config.initialEnvironment,NODE_ENV:'production',DATABASE_URL:`postgres://ofe_app:${runtimePassword}@postgres:5432/ofe`,OFE_MASTER_KEY:masterKey,OFE_PUBLIC_URL:this.config.publicUrl,OFE_HOST:'0.0.0.0',OFE_PORT:'4310',OFE_DATA_DIR:'/data',OFE_STORAGE_POLICY_FILE:'/run/ofe/storage-policy.json',OFE_BOOTSTRAP_EMAIL:this.config.bootstrap!.email,OFE_BOOTSTRAP_PASSWORD:this.config.bootstrap!.password};
    readConfig(environment);
    const secret=async(name:string,value:string,owner:{uid:number;gid:number},mode=0o400)=>{const path=join(directory,'secrets',name);await writeFile(path,value,{flag:'wx',mode});await chown(path,owner.uid,owner.gid);};
    await secret('runtime.json',JSON.stringify(environment),this.owners.runtime);
    await secret('migration.json',JSON.stringify({...environment,MIGRATION_DATABASE_URL:`postgres://ofe:${rootPassword}@postgres:5432/ofe`,OFE_RUNTIME_DB_PASSWORD:runtimePassword,OFE_PROTECTED_INSTALLATION_ID:installationId,OFE_STORAGE_SIGNER_SHA256:storageKeyFingerprint(publicKey)}),this.owners.runtime);
    await secret('postgres-password',rootPassword,this.owners.postgres);
    await secret('operator-key.pem',keys.privateKey.export({format:'pem',type:'pkcs8'}).toString(),this.owners.operator,0o600);
    await secret('installation.json',JSON.stringify(metadata),this.owners.operator,0o600);
    await this.atomic(join(this.control,'active.json'),{generationId:id,needsReview:false});
  }
  private async compose(generationId:string,quarantine=false){
    const metadata=await this.metadata(generationId),path=join(this.control,quarantine?'quarantine-compose.json':'compose.json');
    await this.atomic(path,protectedCompose(this.config,this.generation(generationId),this.publicDirectory,metadata,metadata.installationId,quarantine));
    return['--host','unix:///var/run/docker.sock','compose','--project-name',this.config.project,'--file',path];
  }
  private refreshReceipt(){
    const operation=this.receiptTail.then(()=>this.issueReceipt());this.receiptTail=operation.then(()=>{},()=>{});return operation;
  }
  private async issueReceipt(){
    const policy=this.policy;if(!policy)return;
    const proof=await this.probe.verify(),active=await this.active();
    if(!active||active.generationId!==policy.generationId)throw new StorageError('OFE_STORAGE_SCOPE','The active generation changed under the receipt owner.');
    const metadata=await this.metadata(active.generationId);
    if(metadata.installationId!==policy.installationId||metadata.publicKey!==policy.publicKey)throw new StorageError('OFE_STORAGE_SCOPE','The active operator identity changed.');
    const keyFile=join(this.generation(active.generationId),'secrets/operator-key.pem'),info=await lstat(keyFile);
    if(!info.isFile()||info.isSymbolicLink()||info.nlink!==1||info.size>4096||(info.mode&0o077)!==0)throw new StorageError('OFE_STORAGE_KEY','The private operator receipt identity is unavailable or changed.');
    const key=createPrivateKey(await readFile(keyFile)),{publicKey:_,receiptFile:__,...scope}=policy;void _;void __;
    const now=Date.now();await this.atomic(join(this.publicDirectory,'storage-receipt.json'),signStorageReceipt({...scope,state:this.receiptState,luksUuid:proof.luksUuid,mountId:proof.mountId,device:proof.device,issuedAt:new Date(now).toISOString(),expiresAt:new Date(now+15_000).toISOString()},key),true);
  }
  private async start(){
    const active=await this.active();if(!active||active.needsReview)throw new StorageError('OFE_RESTORE_REVIEW','The active generation is missing or still quarantined.');
    await this.stop();const metadata=await this.metadata(active.generationId);await this.requireImages(metadata);
    this.policy=storagePolicySchema.parse({format:'open-field-engineer-luks2',version:1,installationId:metadata.installationId,generationId:active.generationId,launchId:randomUUID(),publicKey:metadata.publicKey,receiptFile:'/run/ofe/storage-receipt.json',database:'ofe',dataDirectory:'/data'});
    await this.atomic(join(this.publicDirectory,'storage-policy.json'),this.policy,true);this.receiptState='protected';await this.refreshReceipt();
    await this.run('/usr/bin/docker',[...await this.compose(active.generationId),'up','--detach','--wait','--wait-timeout','120','--no-build','--pull','never','server']);
  }
  private async stop(){
    await this.probe.verify();this.receiptState='maintenance';
    if(this.policy)await this.refreshReceipt();
    const containers=await this.containers(),project=containers.filter(container=>container.Config.Labels?.['com.docker.compose.project']===this.config.project),owned=project.filter(container=>this.live(container));
    if(project.some(container=>!this.mounted(container)||!['postgres','server','migrate'].includes(container.Config.Labels?.['com.docker.compose.service']??'')))throw new StorageError('OFE_OPERATOR_OWNERSHIP','A container with this project name is not positively owned by this exact protected deployment. Nothing was stopped or replaced.');
    if(owned.length)await this.run('/usr/bin/docker',['--host','unix:///var/run/docker.sock','stop','--time','120',...owned.map(container=>container.Id)]);
    await this.assertOffline();
  }
  private async assertOffline(){
    await this.probe.verify();
    if((await this.containers()).some(container=>this.mounted(container)&&this.live(container)))throw new StorageError('OFE_BACKUP_WRITERS','A running, paused or restarting container still holds this storage. No snapshot/restore was admitted and no foreign container was stopped.');
  }
  private async cluster(generationId:string,quarantine:boolean,sql:string){
    const command=await this.compose(generationId,quarantine);
    return this.run('/usr/bin/docker',[...command,'exec','--no-TTY','--user','999:999','postgres','psql','--no-psqlrc','--quiet','--tuples-only','--no-align','--username','ofe','--dbname','ofe','--set','ON_ERROR_STOP=1'],{input:sql,maxBytes:65536});
  }
  private async assertDedicated(generationId:string,quarantine:boolean){
    const result=z.object({database:z.literal('ofe'),major:z.literal(18),otherDatabases:z.literal(0),tablespaces:z.literal(0),directory:z.literal('/var/lib/postgresql/18/docker')}).parse(JSON.parse((await this.cluster(generationId,quarantine,"SELECT json_build_object('database',current_database(),'major',current_setting('server_version_num')::integer/10000,'otherDatabases',(SELECT count(*) FROM pg_database WHERE datname NOT IN ('postgres','ofe','template0','template1') AND NOT datistemplate),'tablespaces',(SELECT count(*) FROM pg_tablespace WHERE pg_tablespace_location(oid)<>''),'directory',current_setting('data_directory'));")).trim()));
    return result;
  }
  private async backup(passphrase:string){
    const active=await this.active();if(!active||active.needsReview)throw new StorageError('OFE_RESTORE_REVIEW','Only an admitted non-quarantined generation can be backed up.');
    const metadata=await this.metadata(active.generationId);await this.requireImages(metadata);
    await this.stop();
    let inspecting=true;
    try{
      await this.run('/usr/bin/docker',[...await this.compose(active.generationId,true),'up','--detach','--wait','--wait-timeout','120','--no-build','--pull','never','postgres']);
      await this.assertDedicated(active.generationId,true);
      await this.cluster(active.generationId,true,recoverySql({installationId:metadata.installationId,fingerprint:storageKeyFingerprint(metadata.publicKey),migrations:this.dependencies.migrations},'inspect'));
      await this.stop();inspecting=false;
    }finally{if(inspecting)await this.stop();}
    const directory=this.generation(active.generationId);
    if((await readFile(join(directory,'postgres/18/docker/PG_VERSION'),'utf8')).trim()!=='18')throw new StorageError('OFE_BACKUP_DATABASE','The complete initialized PostgreSQL 18 cluster is missing.');
    try{await lstat(join(directory,'postgres/18/docker/postmaster.pid'));throw new StorageError('OFE_BACKUP_DATABASE','PostgreSQL still has a postmaster identity. Its clean shutdown must be established before a physical snapshot.');}catch(error){if(!absent(error))throw error;}
    const control=await this.run('/usr/bin/docker',[...await this.compose(active.generationId),'run','--rm','--no-deps','--entrypoint','pg_controldata','postgres','/var/lib/postgresql/18/docker']);
    if(!/^Database cluster state:\s+shut down\s*$/m.test(control))throw new StorageError('OFE_BACKUP_DATABASE','PostgreSQL control data does not prove a clean stopped cluster. No crash-inconsistent backup is published.');
    await this.assertOffline();
    const id=randomUUID(),manifest=archiveManifestSchema.parse({format:'open-field-engineer-full-state',version:1,archiveId:id,installationId:metadata.installationId,generationId:active.generationId,createdAt:new Date().toISOString(),postgresImage:metadata.postgresImage,serverImage:metadata.serverImage,architecture:metadata.architecture,databaseMajor:18}),temporary=join(this.config.backupDirectory,`.${id}.tmp`),final=join(this.config.backupDirectory,`${id}.ofebkp`);
    const result=await encryptFullArchive(directory,temporary,passphrase,manifest,this.limits);
    try{
      await this.assertOffline();await link(temporary,final);await rm(temporary);
      await this.atomic(join(this.config.backupDirectory,`${id}.json`),operatorBackupSchema.parse({id,installationId:metadata.installationId,createdAt:manifest.createdAt,...result}));
    }finally{await rm(temporary,{force:true});}
  }
  private async restore(plan:OperatorPlan,passphrase:string){
    if(!plan.backupId||!plan.sha256)throw new StorageError('OFE_OPERATOR_APPROVAL','An exact archive was not selected.');
    await this.stop();const id=randomUUID(),staging=join(this.config.storage.mountDirectory,'generations',`.restore-${id}`),destination=this.generation(id);
    const manifest=await decryptFullArchive(join(this.config.backupDirectory,`${plan.backupId}.ofebkp`),staging,passphrase,plan.sha256,this.limits);
    let committed=false,started=false;
    try{
      const metadata=generationSchema.parse(await this.privateJson(join(staging,'secrets/installation.json')));
      if(manifest.archiveId!==plan.backupId||metadata.installationId!==plan.installationId||metadata.installationId!==manifest.installationId||metadata.postgresImage!==manifest.postgresImage||metadata.serverImage!==manifest.serverImage||metadata.architecture!==manifest.architecture)throw new StorageError('OFE_RESTORE_IDENTITY','Authenticated archive, original keys and installation/image identity do not match the reviewed recovery target.');
      const environment=z.record(z.string(),z.string()).parse(await this.privateJson(join(staging,'secrets/runtime.json'))),runtime=readConfig(environment),database=new URL(runtime.DATABASE_URL);
      if(runtime.publicOrigin!==new URL(this.config.publicUrl).origin||runtime.dataDirectory!=='/data'||runtime.logDirectory!=='/data/logs'||runtime.OFE_STORAGE_POLICY_FILE!=='/run/ofe/storage-policy.json'||['MIGRATION_DATABASE_URL','OFE_RUNTIME_DB_PASSWORD','OFE_PROTECTED_INSTALLATION_ID','OFE_STORAGE_SIGNER_SHA256'].some(name=>name in environment)||database.hostname!=='postgres'||database.username!=='ofe_app'||database.pathname!=='/ofe')throw new StorageError('OFE_RESTORE_CONFIG','Recovery preserves the original public origin, private runtime role and protected file-root bindings. No administrative runtime configuration or automatic origin remapping is admitted.');
      await this.requireImages(metadata);await this.assertOffline();await rename(staging,destination);committed=true;
      const command=await this.compose(id,true);started=true;await this.run('/usr/bin/docker',[...command,'up','--detach','--wait','--wait-timeout','120','--no-build','--pull','never','postgres']);
      await this.assertDedicated(id,true);
      await this.cluster(id,true,recoverySql({installationId:metadata.installationId,fingerprint:storageKeyFingerprint(metadata.publicKey),migrations:this.dependencies.migrations},'quarantine'));
      await this.stop();started=false;this.policy=undefined;this.receiptState='maintenance';
      await this.atomic(join(this.control,'active.json'),{generationId:id,needsReview:true});
    }finally{
      if(started)await this.stop();
      if(!committed)await rm(staging,{recursive:true,force:true});
    }
  }
  private async activate(){
    const active=await this.active();if(!active?.needsReview)throw new StorageError('OFE_RESTORE_REVIEW','No quarantined generation is awaiting review.');
    await this.stop();const metadata=await this.metadata(active.generationId);await this.requireImages(metadata);
    let started=false;
    try{
      const command=await this.compose(active.generationId,true);started=true;await this.run('/usr/bin/docker',[...command,'up','--detach','--wait','--wait-timeout','120','--no-build','--pull','never','postgres']);
      await this.assertDedicated(active.generationId,true);await this.cluster(active.generationId,true,recoverySql({installationId:metadata.installationId,fingerprint:storageKeyFingerprint(metadata.publicKey),migrations:this.dependencies.migrations},'activate'));
      await this.stop();started=false;await this.atomic(join(this.control,'active.json'),{...active,needsReview:false});
    }finally{if(started)await this.stop();}
  }
  async archive(id:string){
    const backup=(await this.backups()).find(backup=>backup.id===z.uuid().parse(id));if(!backup)throw new StorageError('OFE_BACKUP_NOT_FOUND','The selected full encrypted archive is unavailable.');
    const path=join(this.config.backupDirectory,`${backup.id}.ofebkp`);if(await fileDigest(path)!==backup.sha256)throw new StorageError('OFE_BACKUP_INTEGRITY','The selected encrypted archive changed. No download was admitted.');return{path,backup};
  }
}
