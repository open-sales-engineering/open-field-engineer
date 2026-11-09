import {useEffect,useMemo,useRef,useState} from 'react';
import {z} from 'zod';
import type {AppState} from '@ofe/contracts';
import {desktopPreferencesStateSchema,desktopPreferencesInputSchema,desktopLoggingPreferencesSchema,updatePreferencesSchema,type DesktopPreferences} from '@ofe/contracts/domain';
import {nativeDesktop} from '../desktop';

export default function NativePreferences({state}:{state:AppState}){
  const native=nativeDesktop(),scope=useMemo(()=>({userId:state.user.id,workspaceId:state.workspaceId}),[state.user.id,state.workspaceId]),mounted=useRef(false);
  const [saved,setSaved]=useState<z.infer<typeof desktopPreferencesStateSchema>>(),[settings,setSettings]=useState<DesktopPreferences>({tray:false,closeToTray:false,launchAtLogin:false}),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
  useEffect(()=>{mounted.current=true;if(native)void native.preferences(scope).then(result=>{if(!mounted.current)return;if(result.ok){setSaved(result.value);setSettings(result.value.settings);}else setError(result.error.message);});return()=>{mounted.current=false;};},[native,scope]);
  if(!native)return null;
  async function save(){
    if(!native||!saved||!confirmed)return;
    const input=desktopPreferencesInputSchema.safeParse({expectedVersion:saved.version,settings,confirmed:true});
    if(!input.success){setError(input.error.issues.some(value=>value.path.includes('updates'))?'Automatic downloads require authenticated startup checks. No native settings were changed.':'Choose a valid log directory, whole-byte cap from 256 to 5,242,880 and retention from 1 to 365 days. No native settings were changed.');return;}
    setBusy(true);setError('');const result=await native.savePreferences(scope,input.data);if(!mounted.current)return;
    if(result.ok){setSaved(result.value);setSettings(result.value.settings);setConfirmed(false);setNotice('Native preferences saved. Supported login-item changes were verified; logging changes apply on the next client launch after the current writer closes.');}
    else{setError(result.error.message);const current=await native.preferences(scope);if(mounted.current&&current.ok){setSaved(current.value);setSettings(current.value.settings);}}if(mounted.current)setBusy(false);
  }
  function change(patch:Partial<DesktopPreferences>){setSettings(current=>({...current,...patch}));setConfirmed(false);setNotice('');}
  const defaults=desktopLoggingPreferencesSchema.parse({}),logging=settings.logging??defaults;
  const updates=updatePreferencesSchema.parse(settings.updates??{});
  function changeLogging(patch:Partial<NonNullable<DesktopPreferences['logging']>>){change({logging:{...logging,...patch}});}
  function changeUpdates(patch:Partial<typeof updates>){change({updates:{...updates,...patch}});}
  return<section className="panel operations-panel"><div className="panel-heading"><h3>Native tray, startup and logging</h3></div><div className="form-stack">
    {error&&<p role="alert" className="form-error">{error}</p>}{notice&&<p role="status">{notice}</p>}
    <p className="help">These are local device preferences, not workspace or model permissions. A tray menu can restore the client, lock its local profile or quit. Closing without an active tray never hides an unreachable window. Server jobs remain independent.</p>
    <label className="check-label"><input type="checkbox" checked={settings.tray} disabled={busy||!saved} onChange={event=>change(event.target.checked?{tray:true}:{tray:false,closeToTray:false})}/>Show the native tray/menu-bar entry</label>
    <label className="check-label"><input type="checkbox" checked={settings.closeToTray} disabled={busy||!saved||!settings.tray} onChange={event=>change({closeToTray:event.target.checked})}/>Close the window to the working tray instead of quitting</label>
    <label className="check-label"><input type="checkbox" checked={settings.launchAtLogin} disabled={busy||!saved?.launchSupported&&!settings.launchAtLogin} onChange={event=>change({launchAtLogin:event.target.checked})}/>Launch this installed native client at login</label>
    <p className="help">{saved?.support??'Reading current native preference support...'}{saved?.launchObserved!==null&&saved?.launchObserved!==undefined?` Actual OS login-item status: ${saved.launchObserved?'enabled':'disabled'}.`:''}</p>
    <h4>Private operational logging</h4>
    <label>Native log directory<input value={settings.logging?.directory??''} maxLength={1024} placeholder="Default: this device profile / logs" disabled={busy||!saved} onChange={event=>changeLogging({directory:event.target.value||undefined})}/></label>
    <label>Maximum live log bytes<input type="number" min={256} max={5_242_880} step={1} value={logging.maxBytes} disabled={busy||!saved} onChange={event=>changeLogging({maxBytes:Number(event.target.value)})}/></label>
    <label>Inactive log retention days<input type="number" min={1} max={365} step={1} value={logging.retentionDays} disabled={busy||!saved} onChange={event=>changeLogging({retentionDays:Number(event.target.value)})}/></label>
    <p className="help">One private app.log with UTC calendar-day and encoded-byte rotation. Relative paths use this device profile, never the launch folder or signed app bundle. Only allowlisted metadata is recorded. Logging changes apply at restart; explicit OFE_CLIENT_LOG_* operator overrides take precedence and fail visibly if invalid. All producers sharing a stream must use matching settings.</p>
    <button className="button secondary" type="button" disabled={busy||!saved} onClick={()=>change({logging:undefined})}>Reset logging to profile defaults</button>
    <h4>Authenticated update preferences</h4>
    <label className="check-label"><input type="checkbox" checked={updates.checkAtStartup} disabled={busy||!saved} onChange={event=>changeUpdates(event.target.checked?{checkAtStartup:true}:{checkAtStartup:false,downloadAutomatically:false})}/>Check authenticated update metadata at client startup</label>
    <label className="check-label"><input type="checkbox" checked={updates.downloadAutomatically} disabled={busy||!saved||!updates.checkAtStartup} onChange={event=>changeUpdates({downloadAutomatically:event.target.checked})}/>Download and verify authorized updates automatically</label>
    <p className="help">Both defaults are off. These are device-level checks against the packaged publisher policy, not workspace integration calls. Automatic downloads do not install anything. Every replacement/restart still requires exact version/digest review and native confirmation. Missing publisher trust stays explicitly unavailable.</p>
    <button className="button secondary" type="button" disabled={busy||!saved} onClick={()=>change({updates:undefined})}>Reset update preferences to off</button>
    <label className="check-label"><input type="checkbox" checked={confirmed} disabled={busy||!saved} onChange={event=>setConfirmed(event.target.checked)}/>I confirm these exact local tray/close/login-item/logging settings and update preferences; no other program or arbitrary startup command is authorized</label>
    <button className="button secondary" type="button" disabled={busy||!saved||!confirmed} onClick={()=>{void save();}}>Save confirmed native preferences</button>
  </div></section>;
}
