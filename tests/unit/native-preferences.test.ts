import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {mkdtemp,rm,writeFile,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {NativePreferences,nativeLogConfiguration,type PreferencePlatform} from '../../apps/desktop/src/preferences';

describe('confirmed native startup/tray preferences without arbitrary commands',()=>{
  let base:string,enabled:boolean,platform:PreferencePlatform,preferences:NativePreferences;
  beforeEach(async()=>{base=await mkdtemp(join(tmpdir(),'ofe-native-preferences-'));enabled=false;platform={launchSupported:true,launchStatus:()=>enabled,setLaunch:vi.fn(value=>{enabled=value;}),setTray:vi.fn()};preferences=new NativePreferences(base,platform);});
  afterEach(async()=>{await rm(base,{recursive:true,force:true});});
  it('does not edit login items while loading/applying startup and saves only confirmed current settings',async()=>{
    expect((await preferences.applyStartup()).settings).toEqual({tray:false,closeToTray:false,launchAtLogin:false});expect(platform.setLaunch).not.toHaveBeenCalled();
    const saved=await preferences.save({expectedVersion:0,settings:{tray:true,closeToTray:true,launchAtLogin:true},confirmed:true});expect(saved.version).toBe(1);expect(saved.launchObserved).toBe(true);expect(platform.setLaunch).toHaveBeenCalledExactlyOnceWith(true);
    await expect(preferences.save({expectedVersion:0,settings:{tray:false,closeToTray:false,launchAtLogin:false},confirmed:true})).rejects.toMatchObject({code:'OFE_NATIVE_PREFS_CONFLICT'});
  });
  it('does not hide without a working tray or register unsupported development login items',async()=>{
    platform.launchSupported=false;await expect(preferences.save({expectedVersion:0,settings:{tray:true,closeToTray:true,launchAtLogin:true},confirmed:true})).rejects.toMatchObject({code:'OFE_NATIVE_LOGIN_UNSUPPORTED'});expect(platform.setLaunch).not.toHaveBeenCalled();
    expect(preferences.canCloseToTray({tray:true,closeToTray:true,launchAtLogin:false},false,false)).toBe(false);expect(preferences.canCloseToTray({tray:true,closeToTray:true,launchAtLogin:false},true,true)).toBe(false);expect(preferences.canCloseToTray({tray:true,closeToTray:true,launchAtLogin:false},true,false)).toBe(true);
  });
  it('rolls back a verifiably rejected OS setting without committing a checkbox success',async()=>{
    platform.setLaunch=vi.fn();await expect(preferences.save({expectedVersion:0,settings:{tray:false,closeToTray:false,launchAtLogin:true},confirmed:true})).rejects.toMatchObject({code:'OFE_NATIVE_LOGIN_VERIFY'});expect((await preferences.get()).version).toBe(0);
  });
  it('preserves an external preference version and reports uncertain rollback explicitly',async()=>{
    platform.setTray=()=>{void 0;};let writes=0;platform.setLaunch=value=>{writes++;if(writes===1){enabled=value;return;}throw new Error('Synthetic rejected OS rollback.');};platform.launchStatus=()=>false;
    await expect(preferences.save({expectedVersion:0,settings:{tray:false,closeToTray:false,launchAtLogin:true},confirmed:true})).rejects.toMatchObject({code:'OFE_NATIVE_PREFS_UNCERTAIN'});
    await writeFile(join(base,'native-preferences.json'),JSON.stringify({version:9,settings:{tray:false,closeToTray:false,launchAtLogin:false}}),{mode:0o600});await expect(preferences.save({expectedVersion:0,settings:{tray:false,closeToTray:false,launchAtLogin:false},confirmed:true})).rejects.toMatchObject({code:'OFE_NATIVE_PREFS_CONFLICT'});expect(JSON.parse(await readFile(join(base,'native-preferences.json'),'utf8')).version).toBe(9);
  });
  it('persists validated device logging settings across restarts without touching OS login items',async()=>{
    const logging={directory:'diagnostics',maxBytes:4096,retentionDays:7};
    await preferences.save({expectedVersion:0,settings:{tray:false,closeToTray:false,launchAtLogin:false,logging},confirmed:true});
    const restarted=new NativePreferences(base,platform);expect((await restarted.get()).settings.logging).toEqual(logging);
    expect(platform.setLaunch).not.toHaveBeenCalled();
    expect(()=>restarted.save({expectedVersion:1,settings:{tray:false,closeToTray:false,launchAtLogin:false,logging:{...logging,directory:'\u0000invalid'}},confirmed:true})).toThrow();
    expect((await restarted.get()).version).toBe(1);
  });
  it('uses the profile as log base and honors explicit operator overrides without an invalid-path fallback',()=>{
    const settings={tray:false,closeToTray:false,launchAtLogin:false,logging:{directory:'diagnostics',maxBytes:4096,retentionDays:7}};
    expect(nativeLogConfiguration(base,settings,{})).toEqual({directory:join(base,'diagnostics'),options:{maxBytes:4096,retentionDays:7,maxQueuedRecords:256}});
    expect(nativeLogConfiguration(base,settings,{OFE_CLIENT_LOG_DIR:join(base,'operator-logs'),OFE_CLIENT_LOG_RETENTION_DAYS:'30'}).directory).toBe(join(base,'operator-logs'));
    expect(()=>nativeLogConfiguration(base,settings,{OFE_CLIENT_LOG_DIR:''})).toThrow(/invalid/);
    expect(()=>nativeLogConfiguration(base,settings,{OFE_CLIENT_LOG_MAX_BYTES:'0'})).toThrow(/invalid/);
  });
  it('persists opt-in authenticated startup checks/downloads without allowing an automatic-install preference',async()=>{
    await preferences.save({expectedVersion:0,settings:{tray:false,closeToTray:false,launchAtLogin:false,updates:{checkAtStartup:true,downloadAutomatically:true}},confirmed:true});
    expect((await new NativePreferences(base,platform).get()).settings.updates).toEqual({checkAtStartup:true,downloadAutomatically:true});
    expect(()=>preferences.save({expectedVersion:1,settings:{tray:false,closeToTray:false,launchAtLogin:false,updates:{checkAtStartup:false,downloadAutomatically:true}},confirmed:true})).toThrow();
    expect(()=>preferences.save({expectedVersion:1,settings:{tray:false,closeToTray:false,launchAtLogin:false,updates:{checkAtStartup:true,downloadAutomatically:true,installAutomatically:true}},confirmed:true})).toThrow();
    expect(platform.setLaunch).not.toHaveBeenCalled();expect((await preferences.get()).version).toBe(1);
  });
});
