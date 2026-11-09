import {randomBytes} from 'node:crypto';
import {lstat,readFile,writeFile} from 'node:fs/promises';
import {resolve,relative,sep} from 'node:path';
import {parseEnv} from 'node:util';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';

export type Environment='development'|'production';
export const environmentProfiles={
  development:{file:'.env.development.local',database:'ofe_development',databasePort:55433,serverPort:4311,publicUrl:'http://127.0.0.1:5173',dataDirectory:'.ofe-data-development',compose:'compose.development.yaml',project:'open-field-engineer-development'},
  production:{file:'.env.production.local',database:'ofe',databasePort:55432,serverPort:4310,publicUrl:'http://127.0.0.1:4310',dataDirectory:'.ofe-data-production',compose:'compose.yaml',project:'open-field-engineer'},
} as const;
const missing=(error:unknown)=>error instanceof Error&&'code'in error&&error.code==='ENOENT';
export async function readEnvironmentFile(path:string):Promise<NodeJS.ProcessEnv|undefined>{
  try{
    const info=await lstat(path);
    if(!info.isFile()||info.isSymbolicLink()||info.nlink!==1||info.size>65_536||process.platform!=='win32'&&(info.mode&0o077)!==0)throw new Error('Environment profiles must be small private regular files, not links.');
    const values=parseEnv(await readFile(path,'utf8'));
    if(Object.keys(values).some(key=>!['NODE_ENV','DATABASE_URL','MIGRATION_DATABASE_URL'].includes(key)&&!/^OFE_[A-Z0-9_]+$/.test(key)))throw new Error('Environment profiles may contain only server configuration, not shell or executable settings.');
    return values;
  }catch(error){if(missing(error))return undefined;throw error;}
}
function databaseTarget(value:string|undefined){
  if(!value)throw new Error('Both runtime and migration database URLs are required.');
  let url:URL;try{url=new URL(value);}catch{throw new Error('Use valid PostgreSQL database URLs.');}
  if(!['postgres:','postgresql:'].includes(url.protocol)||!url.hostname||!url.username||url.pathname.length<2)throw new Error('Use PostgreSQL URLs with an explicit host, role and database name.');
  return{url,name:decodeURIComponent(url.pathname.slice(1)),identity:`${url.hostname.toLowerCase()}:${url.port||'5432'}${url.pathname}`};
}
export function validateEnvironment(environment:Environment,values:NodeJS.ProcessEnv){
  if(values.NODE_ENV!==environment||values.OFE_ENVIRONMENT!==environment)throw new Error('The environment profile does not match the selected development or production command.');
  const runtime=databaseTarget(values.DATABASE_URL),migration=databaseTarget(values.MIGRATION_DATABASE_URL);
  if(runtime.identity!==migration.identity)throw new Error('Runtime and migration roles must point to the same environment database.');
  if(runtime.name!==values.OFE_DATABASE_NAME)throw new Error('The configured database name does not match this profile.');
  if(environment==='development'&&runtime.name!==environmentProfiles.development.database||environment==='production'&&runtime.name===environmentProfiles.development.database)throw new Error('Development and production must use different databases. Development uses ofe_development.');
  if(runtime.url.username===migration.url.username)throw new Error('Runtime and trusted migration database roles must remain separate.');
  if(!values.OFE_MASTER_KEY||Buffer.from(values.OFE_MASTER_KEY,'base64').length!==32||!values.OFE_DATA_DIR)throw new Error('Each environment requires its own encryption key and data directory.');
  return values;
}
function overlaps(left:string,right:string,directory:string){
  const child=relative(resolve(directory,left),resolve(directory,right));
  return child===''||child!=='..'&&!child.startsWith(`..${sep}`)&&!child.startsWith(sep);
}
export function assertEnvironmentSeparation(left:NodeJS.ProcessEnv,right:NodeJS.ProcessEnv,directory=process.cwd()){
  if(databaseTarget(left.DATABASE_URL).identity===databaseTarget(right.DATABASE_URL).identity)throw new Error('Development and production cannot share a database target.');
  if(left.OFE_MASTER_KEY===right.OFE_MASTER_KEY||left.OFE_RUNTIME_DB_PASSWORD===right.OFE_RUNTIME_DB_PASSWORD||left.OFE_DATABASE_PASSWORD===right.OFE_DATABASE_PASSWORD)throw new Error('Development and production must have independent encryption and database credentials.');
  if(left.OFE_DATA_DIR&&right.OFE_DATA_DIR&&(overlaps(left.OFE_DATA_DIR,right.OFE_DATA_DIR,directory)||overlaps(right.OFE_DATA_DIR,left.OFE_DATA_DIR,directory)))throw new Error('Development and production data directories must not overlap.');
}
export async function generateEnvironment(environment:Environment,options:{directory?:string;fromLegacy?:boolean;fromEnvironment?:NodeJS.ProcessEnv;fresh?:boolean}={}){
  const directory=options.directory??process.cwd(),profile=environmentProfiles[environment];
  const filename=resolve(directory,profile.file),existing=await readEnvironmentFile(filename);
  const peer=await readEnvironmentFile(resolve(directory,environmentProfiles[environment==='development'?'production':'development'].file));
  if(existing){
    validateEnvironment(environment,existing);
    if(peer)assertEnvironmentSeparation(existing,peer,directory);
    console.info(`${profile.file} already exists. Its credentials and data target were preserved.`);
    return existing;
  }
  const legacy=resolve(directory,'.env.local');
  if(environment==='production'&&!options.fromLegacy&&!options.fresh){
    try{await lstat(legacy);throw new Error('Legacy .env.local exists. Use prod:config -- --from-legacy to preserve an existing production installation, or --fresh for a new one.');}
    catch(error){if(!missing(error))throw error;}
  }
  if(options.fromLegacy&&environment!=='production')throw new Error('Legacy configuration can only be explicitly adopted as production, never copied into development.');
  const imported=options.fromLegacy?await readEnvironmentFile(legacy):options.fromEnvironment;
  if(options.fromLegacy&&!imported)throw new Error('The legacy production configuration was not found.');
  const databasePassword=randomBytes(24).toString('hex'),runtimePassword=randomBytes(32).toString('hex');
  const values:NodeJS.ProcessEnv={
    NODE_ENV:environment,OFE_ENVIRONMENT:environment,OFE_DATABASE_NAME:profile.database,
    OFE_DATABASE_PASSWORD:databasePassword,OFE_RUNTIME_DB_PASSWORD:runtimePassword,OFE_DATABASE_PORT:String(profile.databasePort),
    DATABASE_URL:`postgres://ofe_app:${runtimePassword}@127.0.0.1:${profile.databasePort}/${profile.database}`,
    MIGRATION_DATABASE_URL:`postgres://ofe:${databasePassword}@127.0.0.1:${profile.databasePort}/${profile.database}`,
    OFE_MASTER_KEY:randomBytes(32).toString('base64'),OFE_PUBLIC_URL:profile.publicUrl,OFE_PORT:String(profile.serverPort),
    OFE_BOOTSTRAP_EMAIL:'admin@example.test',OFE_BOOTSTRAP_PASSWORD:environment==='development'?'admin':randomBytes(24).toString('base64url'),OFE_DATA_DIR:profile.dataDirectory,
  };
  if(imported){
    for(const [key,value]of Object.entries(imported))if(value!==undefined&&(['DATABASE_URL','MIGRATION_DATABASE_URL'].includes(key)||key.startsWith('OFE_')))values[key]=value;
    values.NODE_ENV=environment;values.OFE_ENVIRONMENT=environment;
    const runtime=databaseTarget(values.DATABASE_URL);
    values.OFE_DATABASE_NAME=runtime.name;values.OFE_DATABASE_PORT=runtime.url.port||'5432';
    if(options.fromLegacy&&!imported.MIGRATION_DATABASE_URL){
      values.MIGRATION_DATABASE_URL=values.DATABASE_URL;
      runtime.url.username='ofe_app';runtime.url.password=runtimePassword;
      values.DATABASE_URL=runtime.url.toString();values.OFE_RUNTIME_DB_PASSWORD=runtimePassword;
    }else{
      if(!imported.OFE_RUNTIME_DB_PASSWORD)values.OFE_RUNTIME_DB_PASSWORD=decodeURIComponent(runtime.url.password);
    }
    if(!imported.OFE_DATABASE_PASSWORD)values.OFE_DATABASE_PASSWORD=decodeURIComponent(databaseTarget(values.MIGRATION_DATABASE_URL).url.password);
  }
  validateEnvironment(environment,values);
  if(peer)assertEnvironmentSeparation(values,peer,directory);
  const original=options.fromLegacy?await readFile(legacy,'utf8'):'';
  const additions=Object.entries(values).filter(([key,value])=>!options.fromLegacy||imported?.[key]!==value).map(([key,value])=>{
    if(value===undefined)throw new Error(`Environment value ${key} is missing.`);
    const quote=value.includes("'")?'"':"'";
    if(value.includes(quote))throw new Error(`Environment value ${key} needs explicit private-file configuration; it cannot be encoded without changing its contents.`);
    return`${key}=${quote}${value}${quote}`;
  }).join('\n');
  await writeFile(filename,original+(original&&!original.endsWith('\n')?'\n':'')+additions+'\n',{mode:0o600,flag:'wx'});
  console.info(`Created private ${profile.file} for ${environment}. No database or existing data was changed. Read its login credentials locally.`);
  return values;
}

export type CommandEnvironment=Environment|'test';
const inheritedEnvironment=(environment:NodeJS.ProcessEnv,test=false)=>Object.fromEntries(Object.entries(environment).filter(([key])=>
  !['DATABASE_URL','MIGRATION_DATABASE_URL','NODE_ENV'].includes(key)&&(!key.startsWith('OFE_')||test&&/^OFE_(?:CAPTURE_|TEST_|CLIENT_AUTOMATION)/.test(key)),
));
export async function loadEnvironment(environment:CommandEnvironment,directory=process.cwd(),inherited:NodeJS.ProcessEnv=process.env):Promise<NodeJS.ProcessEnv>{
  if(environment==='test'){
    const test=await readEnvironmentFile(resolve(directory,'.env.test.local'));
    const development=await readEnvironmentFile(resolve(directory,environmentProfiles.development.file));
    const values:NodeJS.ProcessEnv={...inheritedEnvironment(inherited,true),...(test??development),NODE_ENV:'test',OFE_ENVIRONMENT:'development'};
    if((inherited.CI==='true'||inherited.CI==='1')&&inherited.DATABASE_URL&&inherited.MIGRATION_DATABASE_URL){
      for(const key of['DATABASE_URL','MIGRATION_DATABASE_URL','OFE_RUNTIME_DB_PASSWORD','OFE_MASTER_KEY'])if(inherited[key])values[key]=inherited[key];
    }
    if(values.DATABASE_URL||values.MIGRATION_DATABASE_URL){
      const runtime=databaseTarget(values.DATABASE_URL),migration=databaseTarget(values.MIGRATION_DATABASE_URL);
      if(runtime.identity!==migration.identity||![runtime,migration].every(target=>['localhost','127.0.0.1','[::1]'].includes(target.url.hostname)))throw new Error('Tests require one explicit loopback database setup. Production profiles are never loaded by tests.');
      if(runtime.name!==environmentProfiles.development.database&&!/^ofe_test_[a-z0-9_]+$/.test(runtime.name))throw new Error('Tests use the development database or a dedicated ofe_test_ database, never production.');
      values.OFE_DATABASE_NAME=runtime.name;
    }
    return values;
  }
  const profile=environmentProfiles[environment],values=await readEnvironmentFile(resolve(directory,profile.file));
  if(!values)throw new Error(`Missing ${profile.file}. Run npm run ${environment==='development'?'dev':'prod'}:config; this command never falls back to .env.local or the other environment.`);
  validateEnvironment(environment,values);
  const peer=await readEnvironmentFile(resolve(directory,environmentProfiles[environment==='development'?'production':'development'].file));
  if(peer)assertEnvironmentSeparation(values,peer,directory);
  return{...inheritedEnvironment(inherited),...values,NODE_ENV:environment};
}
const administrativeKeys=['MIGRATION_DATABASE_URL','OFE_RUNTIME_DB_PASSWORD','OFE_DATABASE_PASSWORD','OFE_PROTECTED_INSTALLATION_ID','OFE_STORAGE_SIGNER_SHA256'];
export async function prepareClientTestRuntime(resolveBinary:()=>unknown=()=>createRequire(import.meta.url)('electron')){
  const executable=resolveBinary();
  if(typeof executable!=='string')throw new Error('The locked Electron dependency did not return its native executable.');
  const info=await lstat(executable);
  if(!info.isFile()||info.isSymbolicLink()||info.size<64)throw new Error('The locked Electron runtime is incomplete. Restore its dependency before launching isolated desktop tests.');
  return executable;
}
export function runtimeEnvironment(values:NodeJS.ProcessEnv){
  const environment={...values};
  for(const key of administrativeKeys)delete environment[key];
  return environment;
}
export async function environmentCommand(mode:CommandEnvironment,action:string,extra:string[]=[],directory=process.cwd(),inherited:NodeJS.ProcessEnv=process.env){
  const values=await loadEnvironment(mode,directory,inherited);
  const node=(args:string[],environment=values)=>({command:process.execPath,args:[...args,...extra],environment});
  if(mode==='test'){
    if(action==='unit-test')return node(['node_modules/vitest/vitest.mjs','run']);
    if(['browser-test','desktop-test','client-test'].includes(action))return node(['node_modules/@playwright/test/cli.js','test',...action==='client-test'?[]:[`--project=${action==='browser-test'?'browser':'desktop'}`]]);
    throw new Error('Test mode supports only isolated test commands.');
  }
  const profile=environmentProfiles[mode];
  if(action==='dev'){
    if(mode!=='development')throw new Error('The live development client requires the development profile.');
    return node(['scripts/dev.mjs'],runtimeEnvironment(values));
  }
  if(action==='server-dev'){
    if(mode!=='development')throw new Error('Source-mode servers require the development profile.');
    return node(['--import','tsx','apps/server/src/index.ts'],runtimeEnvironment(values));
  }
  if(action==='server')return node(['apps/server/dist/index.js'],runtimeEnvironment(values));
  if(action==='migrate')return node(['--import','tsx','apps/server/src/migrate.ts']);
  if(action==='desktop'){
    const environment:NodeJS.ProcessEnv={};
    for(const key of['PATH','HOME','DISPLAY','XAUTHORITY','SystemRoot','TMP','TEMP','TMPDIR','USERPROFILE','APPDATA','LOCALAPPDATA'])if(inherited[key])environment[key]=inherited[key];
    environment.OFE_SERVER_URL=values.OFE_PUBLIC_URL;
    for(const key of['OFE_CLIENT_LOG_DIR','OFE_CLIENT_LOG_MAX_BYTES','OFE_CLIENT_LOG_RETENTION_DAYS','OFE_CLIENT_LOG_MAX_QUEUED_RECORDS','OFE_CLIENT_LOG_FILE_LIMIT'])if(values[key]!==undefined)environment[key]=values[key];
    if(mode==='development')environment.OFE_CLIENT_PROFILE_DIR=resolve(directory,'.ofe-client-development');
    else if(inherited.OFE_CLIENT_PROFILE_DIR)environment.OFE_CLIENT_PROFILE_DIR=inherited.OFE_CLIENT_PROFILE_DIR;
    return node(['node_modules/electron/cli.js','apps/desktop'],environment);
  }
  if(['database','database-stop','compose-build','compose-up'].includes(action)){
    const operation=action==='database'?['up','-d','postgres']:action==='database-stop'?['stop','postgres']:action==='compose-build'?['build','--no-cache']:['up','-d'];
    return{command:'docker',args:['compose','--env-file',profile.file,'-f',profile.compose,'-p',profile.project,...operation,...extra],environment:values};
  }
  throw new Error('Unknown environment command. Use the named npm scripts.');
}
async function main(){
  const mode=process.argv[2],action=process.argv[3];
  if(mode!=='development'&&mode!=='production'&&mode!=='test'||!action)throw new Error('Choose development, production or test and a named environment action.');
  const environment=mode;
  if(action==='describe'){
    const values=runtimeEnvironment(await loadEnvironment(environment));
    console.info(JSON.stringify({environment:values.NODE_ENV,database:databaseTarget(values.DATABASE_URL).name,serverPort:Number(values.OFE_PORT),dataDirectory:values.OFE_DATA_DIR,migrationCredentials:Boolean(values.MIGRATION_DATABASE_URL)}));
    return;
  }
  const command=await environmentCommand(environment,action,process.argv.slice(4));
  if(mode==='test'&&['desktop-test','client-test'].includes(action))await prepareClientTestRuntime();
  const child=spawn(command.command,command.args,{stdio:'inherit',env:command.environment});
  for(const signal of['SIGINT','SIGTERM']as const)process.once(signal,()=>{if(child.exitCode===null&&!child.killed)child.kill(signal);});
  child.once('error',()=>{console.error('[OFE_ENVIRONMENT_LAUNCH] The selected environment command could not start. Check its dependencies and configuration.');process.exitCode=1;});
  child.once('exit',(code,signal)=>{process.exitCode=code??(signal?1:0);});
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
  void main().catch((error:unknown)=>{console.error(`[OFE_ENVIRONMENT] ${error instanceof Error?error.message:'Environment selection failed.'}`);process.exitCode=1;});
}
