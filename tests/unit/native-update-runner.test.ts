import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {mkdtemp,mkdir,writeFile,rm,realpath} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {nativeApplicationDirectory,installationStartupState,nativeUpdateChildEnvironment} from '../../apps/desktop/src/update-runner';
import {installationLockPath} from '../../packages/platform/src/application-installation';

describe('fixed updater runtime and cross-profile startup guard',()=>{
  let base:string,application:string;
  beforeEach(async()=>{base=await realpath(await mkdtemp(join(tmpdir(),'ofe-native-update-runner-')));application=join(base,'Open Field Engineer.app');await mkdir(application);});
  afterEach(async()=>{vi.unstubAllEnvs();await rm(base,{recursive:true,force:true});});
  it('derives only fixed supported application roots from their own executable',()=>{
    expect(nativeApplicationDirectory('/synthetic/App.app/Contents/MacOS/open-field-engineer','darwin')).toBe('/synthetic/App.app');
    expect(nativeApplicationDirectory('C:\\synthetic\\client\\open-field-engineer.exe','win32')).toBe('C:\\synthetic\\client');
    expect(nativeApplicationDirectory('/synthetic/client/open-field-engineer','linux')).toBe('/synthetic/client');
    expect(nativeApplicationDirectory('/synthetic/not-a-bundle','darwin')).toBeUndefined();
  });
  it('blocks another normal startup while the exact owned helper lease is live but permits its exact receipt',async()=>{
    expect(installationStartupState(application)).toBe('clear');const id=randomUUID();
    await writeFile(installationLockPath(application),JSON.stringify({format:'open-field-engineer-installation-lock',schemaVersion:1,pid:process.pid,id,directory:join(base,'updates')}),{mode:0o600});
    expect(installationStartupState(application)).toBe('blocked');expect(installationStartupState(application,id)).toBe('clear');
    expect(installationStartupState(application,randomUUID())).toBe('blocked');
  });
  it('preserves malformed guards rather than assuming no active installation',async()=>{
    const path=installationLockPath(application);await writeFile(path,'synthetic invalid guard',{mode:0o600});
    expect(()=>installationStartupState(application)).toThrow(/malformed/);
  });
  it('does not forward database, credential, arbitrary Node or TLS-bypass authority to helpers/restarted clients',()=>{
    vi.stubEnv('DATABASE_URL','synthetic-private-database-url');vi.stubEnv('OFE_MASTER_KEY','synthetic-private-key');
    vi.stubEnv('NODE_OPTIONS','--inspect');vi.stubEnv('NODE_TLS_REJECT_UNAUTHORIZED','0');vi.stubEnv('ELECTRON_RUN_AS_NODE','1');
    const environment=nativeUpdateChildEnvironment();
    for(const name of['DATABASE_URL','OFE_MASTER_KEY','NODE_OPTIONS','NODE_TLS_REJECT_UNAUTHORIZED','ELECTRON_RUN_AS_NODE'])expect(environment[name]).toBeUndefined();
  });
});
