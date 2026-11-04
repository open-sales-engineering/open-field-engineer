import {useEffect,useRef,useState} from 'react';
import type {Result} from '@ofe/contracts';
import type {UpdateState} from '@ofe/contracts/domain';
import {nativeDesktop} from '../desktop';

export default function NativeUpdates(){
  const native=nativeDesktop(),mounted=useRef(false),[state,setState]=useState<UpdateState>(),[busy,setBusy]=useState(false),[error,setError]=useState(''),[confirmed,setConfirmed]=useState(false);
  useEffect(()=>{mounted.current=true;if(native)void native.updates.status().then(result=>{if(!mounted.current)return;if(result.ok)setState(result.value);else setError(result.error.message);});return()=>{mounted.current=false;};},[native]);
  if(!native)return null;
  async function action(run:()=>Promise<Result<UpdateState>>){
    setBusy(true);setError('');const result=await run();if(!mounted.current)return;
    if(result.ok)setState(result.value);else{setError(result.error.message);const status=await native?.updates.status();if(mounted.current&&status?.ok)setState(status.value);}
    if(mounted.current){setBusy(false);setConfirmed(false);}
  }
  const preview=state?.preview,configured=state?.configured===true,verified=state?.stage==='verified';
  return<section className="panel operations-panel"><div className="panel-heading"><h3>Native signed updates</h3></div><div className="form-stack">
    {error&&<p role="alert" className="form-error">{error}</p>}<p role="status">{state?.message??'Reading the installed native update trust policy...'}</p>
    <p className="help">Only an authenticated publisher-bootstrapped TUF root can authorize targets. Metadata versions/expiry, exact length/hash, platform/channel and native signing/notarization policy are checked. No model, source credential, mirror root or automatic installer is trusted.</p>
    {state&&<p className="help">Installed version {state.currentVersion} / stage {state.stage}. {state.trust?.client} / TUF {state.trust?.specification}; reported trusted root {state.trust?.rootVersion??'not refreshed'}{state.trust?.failedRole?` / failed role ${state.trust.failedRole}`:''}.</p>}
    {preview&&<p className="help">Exact release {preview.version} / {preview.channel} / {preview.bytes} bytes / SHA-256 {preview.sha256}. Preview expires {new Date(preview.expiresAt).toLocaleString()}.</p>}
    <div className="row-actions"><button className="button secondary" type="button" disabled={busy||!configured} onClick={()=>{void action(()=>native.updates.check());}}>Check authenticated native updates</button><button className="button secondary" type="button" disabled={busy||!preview||state?.stage!=='available'} onClick={()=>{if(preview)void action(()=>native.updates.download(preview.id));}}>Download and verify exact installer</button>{busy&&<button className="button secondary" type="button" onClick={()=>{void native.updates.cancel().then(result=>{if(!result.ok&&mounted.current)setError(result.error.message);});}}>Cancel native update operation</button>}</div>
    {verified&&preview&&<><label className="check-label"><input type="checkbox" checked={confirmed} disabled={busy} onChange={event=>setConfirmed(event.target.checked)}/>I confirm this exact version/digest and will review the native OS installation dialog; no blind retry or self-replacement is authorized</label><button className="button" type="button" disabled={busy||!confirmed} onClick={()=>{void action(()=>native.updates.install(preview.id,preview.sha256));}}>Request this exact verified installer</button></>}
    <p className="help">Unsigned development/unconfigured builds cannot install updates. A requested or uncertain OS handoff is not proof of installation and cannot be automatically replayed. Server jobs remain independent.</p>
  </div></section>;
}
