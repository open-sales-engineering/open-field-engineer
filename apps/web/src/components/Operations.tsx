import {useEffect,useRef,useState} from 'react';
import {z} from 'zod';
import type {AppState} from '@ofe/contracts';
import {diagnosticsSchema,operationalExportSchema,runtimeRecoverySchema} from '@ofe/contracts/domain';
import {client} from '../api';
import {nativeDesktop,nativeScope} from '../desktop';

export default function Operations({state}:{state:AppState}){
  const [status,setStatus]=useState('Not checked');const [busy,setBusy]=useState(false);const [error,setError]=useState('');
  const [diagnostics,setDiagnostics]=useState<z.infer<typeof diagnosticsSchema>>(),[requestId,setRequestId]=useState(''),[confirmed,setConfirmed]=useState(false);
  const mounted=useRef(false);useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
  async function check(){
    setBusy(true);setError('');const result=await client.request('/health',z.object({status:z.literal('ready')}));if(!mounted.current)return;
    if(result.ok){setStatus('Server and database are responding.');const details=await client.request('/operations',diagnosticsSchema);if(!mounted.current)return;if(details.ok)setDiagnostics(details.value);else setError(details.error.message);}
    else{setStatus('Unavailable');setError(result.error.message);}setBusy(false);
  }
  async function download(){
    setBusy(true);setError('');const result=await client.request('/operations',diagnosticsSchema);if(!mounted.current)return;setBusy(false);
    if(result.ok)client.download('open-field-engineer-diagnostics.json',JSON.stringify(result.value,null,2),'application/json');else setError(result.error.message);
  }
  async function downloadLogs(){
    if(requestId&&!z.uuid().safeParse(requestId).success){setError('Enter an exact valid request ID, or leave it empty for the bounded recent log.');return;}
    setBusy(true);setError('');const result=await client.request(`/operations/logs${requestId?`?requestId=${encodeURIComponent(requestId)}`:''}`,operationalExportSchema);if(!mounted.current)return;
    if(!result.ok){setError(result.error.message);setBusy(false);return;}
    const native=nativeDesktop(),nativeResult=native?await native.diagnostics(nativeScope(state)):undefined;if(!mounted.current)return;
    if(nativeResult&&!nativeResult.ok){setError(`Server logs were read, but native diagnostics failed; no combined export was downloaded: ${nativeResult.error.message}`);setBusy(false);return;}
    client.download('open-field-engineer-operational-logs.json',JSON.stringify({server:result.value,native:nativeResult?.value,coverage:'Scoped source-safe operational metadata only. No raw exception messages, user/source content, credentials, endpoints, filesystem paths or peer-private records.'},null,2),'application/json');setBusy(false);
  }
  async function recover(){
    if(!confirmed)return;setBusy(true);setError('');const result=await client.request('/operations/recoveries',runtimeRecoverySchema,'POST',{confirm:true});if(!mounted.current)return;
    if(result.ok){setStatus(`${result.value.interrupted} expired owned tasks reconciled. No queued task or uncertain external action was retried.`);setConfirmed(false);}else setError(result.error.message);setBusy(false);
  }
  return<section className="panel operations-panel"><div className="panel-heading"><h3>Client and server operations</h3></div><div className="settings-content backup-row">
    <div><h4>{location.origin}</h4><p>Browser and desktop clients use this authenticated server. PostgreSQL, integration credentials, jobs and schedules are backend-owned.</p><p role="status">{status}</p><p className="help">Diagnostics include versions, runtime health, private task counts and rotating source-safe metadata only. No customer records, source text, raw error messages, paths, credentials or endpoint configuration. The desktop server URL is configured with OFE_SERVER_URL.</p>{error&&<p className="form-error" role="alert">{error}</p>}
      {diagnostics&&<><dl className="form-stack"><div><dt>Server runtime</dt><dd>{diagnostics.runtime.platform}/{diagnostics.runtime.architecture} / {diagnostics.runtime.node} / {diagnostics.runtime.uptimeSeconds}s uptime / {diagnostics.runtime.memoryMiB} MiB RSS</dd></div><div><dt>Operational logging</dt><dd>{diagnostics.logging.state} / {diagnostics.logging.files} last-observed files / {diagnostics.logging.maxBytes} bytes per live file / {diagnostics.logging.retentionDays??'legacy count-only'} days retention / {diagnostics.logging.rotationTimezone??'legacy rotation'} / {diagnostics.logging.failures} failures this runtime</dd></div></dl>{diagnostics.logging.state==='degraded'&&<p role="alert" className="form-error">Operational logging is degraded. Repair private storage and run the explicit integrity/writability check; no empty export is substituted.</p>}<details><summary>Runtime recovery guidance</summary>{diagnostics.recovery.map(item=><p className="help" key={item}>{item}</p>)}</details></>}
      {diagnostics&&<p className="help"><strong>Whole-server storage: {diagnostics.storage.state}.</strong> {diagnostics.storage.coverage} Ordinary workspace sessions cannot perform full-server backups or receive operator credentials.</p>}
    </div>
    <div className="form-stack"><button className="button secondary" type="button" disabled={busy} onClick={()=>{void check();}}>Check server connection</button><button className="button secondary" type="button" disabled={busy} onClick={()=>{void download();}}>Download safe diagnostics</button><label>Operational log request ID<input value={requestId} maxLength={36} placeholder="Optional exact correlation ID" disabled={busy} onChange={event=>setRequestId(event.target.value.trim())}/></label><button className="button secondary" type="button" disabled={busy} onClick={()=>{void downloadLogs();}}>Download rotating operational logs</button><label className="check-label"><input type="checkbox" checked={confirmed} disabled={busy||state.role==='viewer'} onChange={event=>setConfirmed(event.target.checked)}/>Confirm an integrity/writability and expired-task check only, without retrying jobs or external actions</label><button className="button secondary" type="button" disabled={busy||!confirmed||state.role==='viewer'} onClick={()=>{void recover();}}>Check interrupted-task recovery without retries</button></div>
  </div></section>;
}
