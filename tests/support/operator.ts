import {mkdtemp,mkdir,readFile,writeFile,rm,realpath} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {OperatorService} from '../../apps/server/src/operator/service';
import {operatorConfigSchema} from '../../apps/server/src/operator/config';
import {recoveryMigrations} from '../../apps/server/src/operator/recovery';
import type {OperatorCommand} from '../../apps/server/src/operator/commands';
import {StorageError} from '../../packages/platform/src/protected-storage';

const mountSchema=z.object({source:z.string(),target:z.string(),read_only:z.boolean(),bind:z.object({create_host_path:z.literal(false)})});
const serviceSchema=z.object({image:z.string(),labels:z.record(z.string(),z.string()),volumes:z.array(mountSchema),network_mode:z.string().optional(),logging:z.object({driver:z.literal('none')})});
type FixtureContainer={Id:string;State:{Running:boolean;Paused:boolean;Restarting:boolean};Config:{Labels:Record<string,string>};Mounts:{Type:string;Source:string;Destination:string;RW:boolean}[];};
export async function operatorFixture(options:{sql?:(sql:string)=>Promise<string>}={}){
  const created=await mkdtemp(join(tmpdir(),'ofe-operator-fixture-')),root=await realpath(created),storage=join(root,'encrypted-fixture'),archives=join(root,'encrypted-archives'),uid=process.getuid?.()??0,gid=process.getgid?.()??0;
  await mkdir(storage,{mode:0o700});
  const config=operatorConfigSchema.parse({version:1,storage:{mountDirectory:storage,mapperName:'ofe-synthetic',luksUuid:randomUUID()},backupDirectory:archives,project:'ofe-synthetic',serverImage:'open-field-engineer-server:synthetic',postgresImage:'postgres:18-bookworm',publicUrl:'http://127.0.0.1:4310',bootstrap:{email:'owner@example.test',password:'Synthetic operator bootstrap password 42!'}});
  const commands:{executable:string;args:string[]}[]=[],services=new Map<string,FixtureContainer>(),foreign:FixtureContainer[]=[];
  let sequence=1,available=true,dirty=false,probeFailure=false;
  const makeContainer=(name:string,service:z.infer<typeof serviceSchema>)=>{
    const Id=(sequence++).toString(16).padStart(64,'0'),container={Id,State:{Running:true,Paused:false,Restarting:false},Config:{Labels:{...service.labels,'com.docker.compose.project':config.project,'com.docker.compose.service':name}},Mounts:service.volumes.map(mount=>({Type:'bind',Source:mount.source,Destination:mount.target,RW:!mount.read_only}))};services.set(name,container);return container;
  };
  const run:OperatorCommand=async(executable,args,operation={})=>{
    commands.push({executable,args:[...args]});
    if(executable!=='/usr/bin/docker'||args[0]!=='--host'||args[1]!=='unix:///var/run/docker.sock')throw new Error('Synthetic operator refuses real system commands or a remote Docker context.');
    const rest=args.slice(2);
    if(rest[0]==='ps')return[...services.values(),...foreign].map(container=>container.Id).join('\n');
    if(rest[0]==='inspect')return JSON.stringify([...services.values(),...foreign]);
    if(rest[0]==='image'){
      if(!available)throw new StorageError('OFE_SYNTHETIC_IMAGE','The exact synthetic recovery image was removed.');
      const name=rest.at(-1)!;return name.startsWith('sha256:')?name:`sha256:${(name.includes('postgres')?'a':'b').repeat(64)}`;
    }
    if(rest[0]==='stop'){for(const container of services.values())if(rest.includes(container.Id))container.State.Running=false;return'';}
    if(rest[0]!=='compose')throw new Error(`Unsupported synthetic Docker verb ${rest[0]}.`);
    const path=rest[rest.indexOf('--file')+1]!,document=z.object({services:z.record(z.string(),serviceSchema)}).parse(JSON.parse(await readFile(path,'utf8')));
    const command=rest.slice(rest.indexOf('--file')+2),pg=document.services.postgres!;
    if(command[0]==='up'){
      const target=command.at(-1)!;
      if(target==='server'){
        for(const name of['postgres','server'])makeContainer(name,document.services[name]!);
      }else if(target==='postgres'){if(pg.network_mode!=='none')throw new Error('Isolated maintenance must have no network.');makeContainer('postgres',pg);}
      else throw new Error('Unexpected synthetic Compose target.');
      const volume=pg.volumes.find(mount=>mount.target==='/var/lib/postgresql')!,directory=join(volume.source,'18/docker');await mkdir(join(directory,'global'),{recursive:true,mode:0o700});
      try{await writeFile(join(directory,'PG_VERSION'),'18\n',{flag:'wx',mode:0o600});await writeFile(join(directory,'global/pg_control'),'Synthetic full physical cluster control bytes',{flag:'wx',mode:0o600});}catch(error){if(!error||typeof error!=='object'||!('code'in error)||error.code!=='EEXIST')throw error;}
      return'';
    }
    if(command[0]==='run'&&command.includes('pg_controldata'))return`Database cluster state: ${dirty?'in production':'shut down'}\n`;
    if(command[0]==='exec'){
      const sql=operation.input??'';
      if(sql.includes("'otherDatabases'"))return JSON.stringify({database:'ofe',major:18,otherDatabases:0,tablespaces:0,directory:'/var/lib/postgresql/18/docker'});
      if(options.sql)return options.sql(sql);
      if(!sql.includes('pg_try_advisory_xact_lock')||!sql.includes('schema_migrations'))throw new Error('Actual recovery SQL must guard the exact schema and runtime fence.');
      return'{"automaticReplay":false}';
    }
    throw new Error('Unimplemented synthetic local Docker command.');
  };
  const probe={verify:async()=>{if(probeFailure)throw new StorageError('OFE_SYNTHETIC_MOUNT','The synthetic encrypted mount proof expired.');return{luksUuid:config.storage.luksUuid,mountId:401,device:'253:8',checkedAt:new Date().toISOString()};}};
  const dependencies={probe,run,migrations:await recoveryMigrations(new URL('../../apps/server/migrations/',import.meta.url)),archiveLimits:{maxBytes:16_777_216,maxEntries:1000,owners:new Set([`${uid}:${gid}`])},owners:{postgres:{uid,gid},runtime:{uid,gid},operator:{uid,gid}}};
  const service=await new OperatorService(config,dependencies).open();
  return{
    service,config,commands,dependencies,root,storage,archives,
    proofFails:(value:boolean)=>{probeFailure=value;},imagesAvailable:(value:boolean)=>{available=value;},dirtyDatabase:(value:boolean)=>{dirty=value;},
    addForeignWriter:(options:{project?:string;running?:boolean;inside?:boolean}={})=>{const container:FixtureContainer={Id:'f'.repeat(64),State:{Running:options.running??true,Paused:false,Restarting:false},Config:{Labels:{'com.docker.compose.project':options.project??'another-synthetic-project'}},Mounts:[{Type:'bind',Source:options.inside===false?join(root,'unrelated'):resolve(storage,'generations'),Destination:'/foreign',RW:true}]};foreign.push(container);return container;},
    active:async()=>z.object({generationId:z.uuid(),needsReview:z.boolean()}).parse(JSON.parse(await readFile(join(storage,'control/active.json'),'utf8'))),
    generation:(id:string)=>join(storage,'generations',id),
    close:async()=>{probeFailure=false;try{await service.close();}finally{await rm(root,{recursive:true,force:true});}},
  };
}
