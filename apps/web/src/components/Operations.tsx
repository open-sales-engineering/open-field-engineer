import {useState} from 'react';
import {z} from 'zod';
import {client} from '../api';

const diagnosticsSchema=z.object({
  application:z.string(),version:z.string(),architecture:z.string(),generatedAt:z.string(),node:z.string(),
  credentialStorage:z.string(),database:z.string(),jobs:z.record(z.string(),z.number()),coverage:z.string(),
});
export default function Operations(){
  const [status,setStatus]=useState('Not checked');const [busy,setBusy]=useState(false);const [error,setError]=useState('');
  async function check(){setBusy(true);setError('');const result=await client.request('/health',z.object({status:z.literal('ready')}));setBusy(false);if(result.ok)setStatus('Server and database are responding.');else{setStatus('Unavailable');setError(result.error.message);}}
  async function download(){
    setBusy(true);setError('');const result=await client.request('/operations',diagnosticsSchema);setBusy(false);
    if(result.ok)client.download('open-field-engineer-diagnostics.json',JSON.stringify(result.value,null,2),'application/json');else setError(result.error.message);
  }
  return<section className="panel"><div className="panel-heading"><h3>Client and server operations</h3></div><div className="settings-content backup-row">
    <div><h4>{location.origin}</h4><p>Browser and desktop clients use this authenticated server. PostgreSQL, integration credentials, jobs and schedules are backend-owned.</p><p role="status">{status}</p><p className="help">Diagnostics include versions and private task-state counts only, not customer records, source text, credentials or integration endpoints. The desktop server URL is configured with OFE_SERVER_URL.</p>{error&&<p className="form-error" role="alert">{error}</p>}</div>
    <div className="form-stack"><button className="button secondary" type="button" disabled={busy} onClick={()=>{void check();}}>Check server connection</button><button className="button secondary" type="button" disabled={busy} onClick={()=>{void download();}}>Download safe diagnostics</button></div>
  </div></section>;
}
