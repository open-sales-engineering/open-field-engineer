import {useEffect,useMemo,useRef,useState} from 'react';
import {z} from 'zod';
import type {AppState} from '@ofe/contracts';
import {desktopPreferencesStateSchema,type DesktopPreferences} from '@ofe/contracts/domain';
import {nativeDesktop} from '../desktop';

export default function NativePreferences({state}:{state:AppState}){
  const native=nativeDesktop(),scope=useMemo(()=>({userId:state.user.id,workspaceId:state.workspaceId}),[state.user.id,state.workspaceId]),mounted=useRef(false);
  const [saved,setSaved]=useState<z.infer<typeof desktopPreferencesStateSchema>>(),[settings,setSettings]=useState<DesktopPreferences>({tray:false,closeToTray:false,launchAtLogin:false}),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
  useEffect(()=>{mounted.current=true;if(native)void native.preferences(scope).then(result=>{if(!mounted.current)return;if(result.ok){setSaved(result.value);setSettings(result.value.settings);}else setError(result.error.message);});return()=>{mounted.current=false;};},[native,scope]);
  if(!native)return null;
  async function save(){
    if(!native||!saved||!confirmed)return;setBusy(true);setError('');const result=await native.savePreferences(scope,{expectedVersion:saved.version,settings,confirmed:true});if(!mounted.current)return;
    if(result.ok){setSaved(result.value);setSettings(result.value.settings);setConfirmed(false);setNotice('Native tray/startup preferences saved. Supported login-item changes were read back from the operating system.');}
    else{setError(result.error.message);const current=await native.preferences(scope);if(mounted.current&&current.ok){setSaved(current.value);setSettings(current.value.settings);}}if(mounted.current)setBusy(false);
  }
  function change(patch:Partial<DesktopPreferences>){setSettings(current=>({...current,...patch}));setConfirmed(false);setNotice('');}
  return<section className="panel operations-panel"><div className="panel-heading"><h3>Native tray and startup</h3></div><div className="form-stack">
    {error&&<p role="alert" className="form-error">{error}</p>}{notice&&<p role="status">{notice}</p>}
    <p className="help">These are local device preferences, not workspace or model permissions. A tray menu can restore the client, lock its local profile or quit. Closing without an active tray never hides an unreachable window. Server jobs remain independent.</p>
    <label className="check-label"><input type="checkbox" checked={settings.tray} disabled={busy||!saved} onChange={event=>change(event.target.checked?{tray:true}:{tray:false,closeToTray:false})}/>Show the native tray/menu-bar entry</label>
    <label className="check-label"><input type="checkbox" checked={settings.closeToTray} disabled={busy||!saved||!settings.tray} onChange={event=>change({closeToTray:event.target.checked})}/>Close the window to the working tray instead of quitting</label>
    <label className="check-label"><input type="checkbox" checked={settings.launchAtLogin} disabled={busy||!saved?.launchSupported&&!settings.launchAtLogin} onChange={event=>change({launchAtLogin:event.target.checked})}/>Launch this installed native client at login</label>
    <p className="help">{saved?.support??'Reading current native preference support...'}{saved?.launchObserved!==null&&saved?.launchObserved!==undefined?` Actual OS login-item status: ${saved.launchObserved?'enabled':'disabled'}.`:''}</p>
    <label className="check-label"><input type="checkbox" checked={confirmed} disabled={busy||!saved} onChange={event=>setConfirmed(event.target.checked)}/>I confirm these exact local tray/close/login-item settings; no other program or arbitrary startup command is authorized</label>
    <button className="button secondary" type="button" disabled={busy||!saved||!confirmed} onClick={()=>{void save();}}>Save confirmed native preferences</button>
  </div></section>;
}
