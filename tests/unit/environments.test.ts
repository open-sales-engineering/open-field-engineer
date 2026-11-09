import {afterEach,describe,expect,it} from 'vitest';
import {copyFile,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
import {parseEnv} from 'node:util';
import {generateEnvironment,assertEnvironmentSeparation,environmentCommand,environmentProfiles,loadEnvironment,readEnvironmentFile,prepareClientTestRuntime} from '../../scripts/environment';
import {readConfig} from '../../apps/server/src/config';

describe('separate development and production profiles',()=>{
  let directory:string|undefined;
  afterEach(async()=>{if(directory)await rm(directory,{recursive:true,force:true});directory=undefined;});

  it('creates an isolated development profile without reusing or rewriting legacy configuration',async()=>{
    directory=await mkdtemp(join(tmpdir(),'ofe-environments-'));
    const legacy='SYNTHETIC_LEGACY_VALUE=preserve\n';
    await writeFile(join(directory,'.env.local'),legacy,{mode:0o600});
    const result=spawnSync(process.execPath,[resolve('scripts/dev-config.mjs')],{cwd:directory,encoding:'utf8'});
    expect(result.status,result.stderr).toBe(0);
    const development=parseEnv(await readFile(join(directory,'.env.development.local'),'utf8'));
    expect(development.NODE_ENV).toBe('development');
    expect(development.OFE_ENVIRONMENT).toBe('development');
    expect(development.OFE_BOOTSTRAP_PASSWORD).toBe('admin');
    expect(new URL(development.DATABASE_URL!).pathname).toBe('/ofe_development');
    expect(new URL(development.MIGRATION_DATABASE_URL!).pathname).toBe('/ofe_development');
    expect(development.OFE_DATA_DIR).toBe('.ofe-data-development');
    expect(await readFile(join(directory,'.env.local'),'utf8')).toBe(legacy);
  });

  it('uses independent production targets and refuses to run a development profile as production',async()=>{
    directory=await mkdtemp(join(tmpdir(),'ofe-environments-'));
    const development=await generateEnvironment('development',{directory});
    const production=await generateEnvironment('production',{directory});
    expect(new URL(production.DATABASE_URL!).pathname).toBe('/ofe');
    expect(production.OFE_DATA_DIR).toBe('.ofe-data-production');
    expect(production.OFE_MASTER_KEY).not.toBe(development.OFE_MASTER_KEY);
    expect(production.OFE_RUNTIME_DB_PASSWORD).not.toBe(development.OFE_RUNTIME_DB_PASSWORD);
    expect(()=>assertEnvironmentSeparation(development,production)).not.toThrow();
    expect(()=>readConfig({...development,NODE_ENV:'production'})).toThrow(/environment/i);
  });
  it('limits the well-known initial password to new loopback development installs',async()=>{
    directory=await mkdtemp(join(tmpdir(),'ofe-environments-'));
    const development=await generateEnvironment('development',{directory}),production=await generateEnvironment('production',{directory});
    expect(readConfig(development).developmentBootstrap).toBe(true);
    expect(production.OFE_BOOTSTRAP_PASSWORD!.length).toBeGreaterThanOrEqual(12);
    expect(()=>readConfig({...production,OFE_BOOTSTRAP_PASSWORD:'admin'})).toThrow(/development-only/);
    expect(()=>readConfig({...development,OFE_HOST:'0.0.0.0'})).toThrow(/loopback/);
    expect(()=>readConfig({...development,OFE_PUBLIC_URL:'https://synthetic.example.test'})).toThrow(/loopback/);
    const original=await readFile(join(directory,'.env.development.local'),'utf8');
    await generateEnvironment('development',{directory});
    expect(await readFile(join(directory,'.env.development.local'),'utf8')).toBe(original);
  });

  it('selects the requested profile instead of inherited database URLs and legacy configuration',async()=>{
    directory=await mkdtemp(join(tmpdir(),'ofe-environments-'));
    await generateEnvironment('development',{directory});
    await generateEnvironment('production',{directory});
    for(const mode of['development','production']as const){
      const result=spawnSync(process.execPath,[resolve('scripts/environment.ts'),mode,'describe'],{cwd:directory,encoding:'utf8',env:{...process.env,NODE_ENV:mode==='development'?'production':'development',DATABASE_URL:'postgres://synthetic:do-not-use@127.0.0.1:1/wrong_environment',OFE_SERVER_CONFIG_FILE:'must-not-load-a-different-profile'}});
      expect(result.status,result.stderr).toBe(0);
      const description=JSON.parse(result.stdout);
      expect(description.environment).toBe(mode);
      expect(description.database).toBe(mode==='development'?'ofe_development':'ofe');
      expect(description.serverPort).toBe(mode==='development'?4311:4310);
      expect(result.stdout).not.toContain('do-not-use');
    }
  });

  it('keeps trusted migration credentials out of servers and all database keys out of the desktop',async()=>{
    directory=await mkdtemp(join(tmpdir(),'ofe-environments-'));
    const development=await generateEnvironment('development',{directory});
    const server=await environmentCommand('development','server-dev',[],directory);
    const migration=await environmentCommand('development','migrate',[],directory);
    const desktop=await environmentCommand('development','desktop',[],directory);
    expect(server.environment.DATABASE_URL).toBe(development.DATABASE_URL);
    expect(server.environment.MIGRATION_DATABASE_URL).toBeUndefined();
    expect(server.environment.OFE_RUNTIME_DB_PASSWORD).toBeUndefined();
    expect(server.environment.OFE_DATABASE_PASSWORD).toBeUndefined();
    expect(migration.environment.MIGRATION_DATABASE_URL).toBe(development.MIGRATION_DATABASE_URL);
    expect(desktop.environment.OFE_SERVER_URL).toBe('http://127.0.0.1:5173');
    expect(desktop.environment.DATABASE_URL).toBeUndefined();
    expect(desktop.environment.OFE_MASTER_KEY).toBeUndefined();
  });
  it('forwards only selected-profile desktop log overrides, never inherited cross-profile settings',async()=>{
    directory=await mkdtemp(join(tmpdir(),'ofe-environments-'));await generateEnvironment('development',{directory});
    await writeFile(join(directory,'.env.development.local'),'\nOFE_CLIENT_LOG_DIR=diagnostics\nOFE_CLIENT_LOG_MAX_BYTES=4096\nOFE_CLIENT_LOG_RETENTION_DAYS=7\n',{flag:'a'});
    const desktop=await environmentCommand('development','desktop',[],directory,{...process.env,OFE_CLIENT_LOG_DIR:'/synthetic-wrong-profile',OFE_CLIENT_LOG_RETENTION_DAYS:'365'});
    expect(desktop.environment.OFE_CLIENT_LOG_DIR).toBe('diagnostics');expect(desktop.environment.OFE_CLIENT_LOG_MAX_BYTES).toBe('4096');expect(desktop.environment.OFE_CLIENT_LOG_RETENTION_DAYS).toBe('7');
    expect(desktop.environment.DATABASE_URL).toBeUndefined();expect(desktop.environment.OFE_MASTER_KEY).toBeUndefined();
  });

  it('does not fall back to development for production and explicitly preserves adopted legacy data targets and keys',async()=>{
    directory=await mkdtemp(join(tmpdir(),'ofe-environments-'));
    await generateEnvironment('development',{directory});
    await expect(loadEnvironment('production',directory)).rejects.toThrow(/Missing .env.production.local/);
    const production=await generateEnvironment('production',{directory});
    await copyFile(join(directory,'.env.production.local'),join(directory,'.env.local'));
    const secret='fictional "quoted" \\ client secret';
    await writeFile(join(directory,'.env.local'),`OFE_OIDC_CLIENT_SECRET='${secret}'\n`,{flag:'a'});
    await rm(join(directory,'.env.production.local'));
    await expect(generateEnvironment('production',{directory})).rejects.toThrow(/from-legacy/);
    const adopted=await generateEnvironment('production',{directory,fromLegacy:true});
    expect(adopted.DATABASE_URL).toBe(production.DATABASE_URL);
    expect(adopted.OFE_MASTER_KEY).toBe(production.OFE_MASTER_KEY);
    expect(adopted.OFE_RUNTIME_DB_PASSWORD).toBe(production.OFE_RUNTIME_DB_PASSWORD);
    expect((await readEnvironmentFile(join(directory,'.env.production.local')))!.OFE_OIDC_CLIENT_SECRET).toBe(secret);
    expect((await loadEnvironment('development',directory)).DATABASE_URL).not.toBe(production.DATABASE_URL);
    expect(()=>assertEnvironmentSeparation(production,{...adopted,OFE_ENVIRONMENT:'development'})).toThrow();
  });

  it('renders separate Compose databases and volumes while preserving production volume identities',async()=>{
    directory=await mkdtemp(join(tmpdir(),'ofe-environments-'));
    const configurations=[];
    for(const mode of['development','production']as const){
      await generateEnvironment(mode,{directory});
      const profile=environmentProfiles[mode];
      await copyFile(resolve(profile.compose),join(directory,profile.compose));
      const command=await environmentCommand(mode,'database',[],directory);
      const result=spawnSync(command.command,[...command.args.slice(0,command.args.indexOf('up')),'config','--format','json'],{cwd:directory,env:command.environment,encoding:'utf8'});
      expect(result.status,result.stderr).toBe(0);
      configurations.push(JSON.parse(result.stdout));
    }
    expect(configurations[0].services.postgres.environment.POSTGRES_DB).toBe('ofe_development');
    expect(configurations[1].services.postgres.environment.POSTGRES_DB).toBe('ofe');
    expect(configurations[0].services.postgres.volumes[0].source).not.toBe(configurations[1].services.postgres.volumes[0].source);
    expect(configurations[1].volumes['ofe-postgres'].name).toBe('open-field-engineer_ofe-postgres');
    expect(configurations[0].services.postgres.ports[0].published).not.toBe(configurations[1].services.postgres.ports[0].published);
  });

  it('does not accept production database URLs as an implicit CI test target',async()=>{
    directory=await mkdtemp(join(tmpdir(),'ofe-environments-'));
    await generateEnvironment('development',{directory});
    const production=await generateEnvironment('production',{directory});
    await expect(loadEnvironment('test',directory,{...production,CI:'true'})).rejects.toThrow(/development/i);
  });
  it('finishes lazy runtime materialization before any desktop worker starts',async()=>{
    directory=await mkdtemp(join(tmpdir(),'ofe-cold-electron-'));const executable=join(directory,'synthetic-electron');
    let restored=false;
    await expect(prepareClientTestRuntime(()=>{restored=true;return executable;})).rejects.toMatchObject({code:'ENOENT'});
    expect(restored).toBe(true);
    await writeFile(executable,Buffer.alloc(64));expect(await prepareClientTestRuntime(()=>executable)).toBe(executable);
    await writeFile(executable,Buffer.alloc(1));await expect(prepareClientTestRuntime(()=>executable)).rejects.toThrow(/incomplete/);
  });
});
