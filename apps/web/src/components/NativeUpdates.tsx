import {useEffect,useRef,useState} from 'react';
import type {Result} from '@ofe/contracts';
import type {UpdateState} from '@ofe/contracts/domain';
import {nativeDesktop} from '../desktop';

export default function NativeUpdates(){
  const native=nativeDesktop(),mounted=useRef(false),[state,setState]=useState<UpdateState>(),[busy,setBusy]=useState(false),[error,setError]=useState(''),[confirmation,setConfirmation]=useState(''),[recoveryConfirmation,setRecoveryConfirmation]=useState('');
  useEffect(()=>{
    mounted.current=true;let reading=false;
    const refresh=async()=>{
      if(!native||reading)return;reading=true;
      try{
        const result=await native.updates.status();if(!mounted.current)return;
        if(result.ok)setState(result.value);else setError(result.error.message);
      }catch{console.error('[OFE_UPDATE_STATUS] Native update status could not be collected.');if(mounted.current)setError('Native update status is unavailable. Preserve the installation journal and inspect local diagnostics.');}
      finally{reading=false;}
    };
    void refresh();const timer=setInterval(()=>{void refresh();},1000);
    return()=>{mounted.current=false;clearInterval(timer);};
  },[native]);
  if(!native)return null;
  async function action(run:()=>Promise<Result<UpdateState>>){
    setBusy(true);setError('');
    try{
      const result=await run();if(!mounted.current)return;
      if(result.ok)setState(result.value);
      else{setError(result.error.message);const status=await native?.updates.status();if(mounted.current&&status?.ok)setState(status.value);}
    }catch{console.error('[OFE_UPDATE_ACTION] Native update action did not return a confirmed result.');if(mounted.current)setError('The native result is uncertain. Inspect retained installation status before any new request; do not blindly retry.');}
    finally{if(mounted.current){setBusy(false);setConfirmation('');setRecoveryConfirmation('');}}
  }
  const preview=state?.preview,configured=state?.configured===true,verified=state?.stage==='verified',archive=preview?.delivery==='archive',installation=state?.installation,progress=state?.progress;
  const previewKey=preview?`${preview.id}:${preview.sha256}`:'',recoveryKey=installation?`${installation.id}:${installation.state}`:'';
  const confirmed=Boolean(previewKey)&&confirmation===previewKey,recoverConfirmed=Boolean(recoveryKey)&&recoveryConfirmation===recoveryKey;
  const active=busy||Boolean(state&&['checking','downloading','extracting','staging','restarting'].includes(state.stage));
  const recoverable=installation&&!['accepted','rolled-back'].includes(installation.state)&&typeof native.updates.recover==='function';
  return<section className="panel operations-panel"><div className="panel-heading"><h3>Native authenticated updates</h3></div><div className="form-stack">
    {error&&<p role="alert" className="form-error">{error}</p>}<p role="status">{state?.message??'Reading the installed native update trust policy...'}</p>
    <p className="help">A separately authenticated publisher bootstrap authorizes TUF metadata and exact target bytes. HTTPS or a checksum served beside an archive is not publisher authentication. Platform/channel, expiry, version, bounded extraction and required OS-signature policy are checked. No model or source credential enters this flow.</p>
    {state&&<p className="help">Installed version {state.currentVersion} / stage {state.stage}. {state.trust?.client} / TUF {state.trust?.specification}; reported trusted root {state.trust?.rootVersion??'not refreshed'}{state.trust?.failedRole?` / failed role ${state.trust.failedRole}`:''}.</p>}
    {preview&&<p className="help">Exact release {preview.version} / {preview.channel} / {preview.delivery??'installer'} / {preview.bytes} download bytes / SHA-256 {preview.sha256}. Preview expires {new Date(preview.expiresAt).toLocaleString()}.</p>}
    {progress&&<div className="form-stack"><label htmlFor="native-update-progress">Update {progress.phase} progress</label><progress id="native-update-progress" value={progress.completed} max={progress.total}/><p className="help">{progress.completed} / {progress.total} {progress.unit}. Completion of one phase is not proof of installation or healthy restart.</p></div>}
    <div className="row-actions">
      <button className="button secondary" type="button" disabled={active||!configured} onClick={()=>{void action(()=>native.updates.check());}}>Check authenticated native updates</button>
      <button className="button secondary" type="button" disabled={active||!preview||state?.stage!=='available'} onClick={()=>{if(preview)void action(()=>native.updates.download(preview.id));}}>{archive?'Download and verify exact app archive':'Download and verify exact installer'}</button>
      {active&&state?.stage!=='restarting'&&<button className="button secondary" type="button" onClick={()=>{void native.updates.cancel().then(result=>{if(!result.ok&&mounted.current)setError(result.error.message);});}}>Cancel native update operation</button>}
    </div>
    {verified&&preview&&<>
      <label className="check-label"><input type="checkbox" checked={confirmed} disabled={active} onChange={event=>setConfirmation(event.target.checked?previewKey:'')}/>I confirm this exact version/digest and the additional native dialog{archive?'; replace only this client, retain its verified previous copy and restart without changing profiles or server jobs':'; open the OS installer for manual completion, without automatic self-replacement'}</label>
      <button className="button" type="button" disabled={active||!confirmed} onClick={()=>{void action(()=>native.updates.install(preview.id,preview.sha256));}}>{archive?'Replace verified client and restart':'Request this exact verified installer'}</button>
    </>}
    {installation&&<p className="help">Installation attempt {installation.id}: {installation.state}; {installation.previousVersion} to {installation.version}. Actual healthy restart {installation.restartConfirmed?'confirmed':'not confirmed'}{installation.failureCode?` / ${installation.failureCode}`:''}. Retained app copies are not profile/database backups.</p>}
    {recoverable&&<>
      <label className="check-label"><input type="checkbox" checked={recoverConfirmed} disabled={active} onChange={event=>setRecoveryConfirmation(event.target.checked?recoveryKey:'')}/>I confirm recovery of this exact retained attempt; preserve/restore the pinned previous client without resetting profiles, credentials, update trust or jobs</label>
      <button className="button secondary" type="button" disabled={active||!recoverConfirmed} onClick={()=>{void action(()=>native.updates.recover(installation.id));}}>Recover retained client installation</button>
    </>}
    <p className="help">Startup checks and automatic verified downloads are opt-in device preferences. Installation always needs exact native confirmation. Unsigned development archives require an explicitly packaged preview-only TUF trust policy; production signing gates remain unchanged. No OS protection or unrelated process is disabled. A pending/uncertain outcome is not automatically replayed.</p>
  </div></section>;
}
