import {useEffect,useRef,useState,type FormEvent} from 'react';
import {z} from 'zod';
import type {AppState} from '@ofe/contracts';
import {commercialHistoryWorkspaceSchema,commercialSourceRefSchema,type commercialHistorySourceSchema} from '@ofe/contracts/domain';
import {client} from '../api';
import {Modal} from './Modal';

type Source=z.infer<typeof commercialHistorySourceSchema>;
type Ref=z.infer<typeof commercialSourceRefSchema>;
export default function CommercialHistory({state,sources,baselineIds,onSelection}:{state:AppState;sources:Ref[];baselineIds:string[];onSelection(sources:Ref[],baselineIds:string[]):void}){
  const [data,setData]=useState<z.infer<typeof commercialHistoryWorkspaceSchema>>({sources:[],observations:[]}),[editor,setEditor]=useState<{source?:Source}>(),[removing,setRemoving]=useState<Source>(),[connectorId,setConnectorId]=useState(''),[accountIds,setAccountIds]=useState<string[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('');
  const active=useRef(true),epoch=useRef(0);
  useEffect(()=>{active.current=true;const ticket=++epoch.current;void client.request('/commercial-history',commercialHistoryWorkspaceSchema).then(result=>{if(!active.current||ticket!==epoch.current)return;if(result.ok)setData(result.value);else setError(result.error.message);});return()=>{active.current=false;};},[]);
  async function reload(){const ticket=++epoch.current,result=await client.request('/commercial-history',commercialHistoryWorkspaceSchema);if(!active.current||ticket!==epoch.current)return;if(result.ok)setData(result.value);else setError(result.error.message);}
  function begin(){epoch.current++;setBusy(true);setError('');setMessage('');}
  function edit(source?:Source){setEditor({source});setConnectorId(source?.connectorId??'');setAccountIds(source?.accountIds??[]);setError('');}
  async function save(event:FormEvent<HTMLFormElement>){
    event.preventDefault();const form=new FormData(event.currentTarget);begin();
    const result=await client.request('/commercial-history/sources',commercialHistoryWorkspaceSchema,'POST',{id:editor?.source?.id,expectedVersion:editor?.source?.version??0,connectorId,label:String(form.get('label')),accountIds,nativeReadsConfirmed:form.get('confirmed')==='on'});
    if(!active.current)return;setBusy(false);if(result.ok){setData(result.value);setEditor(undefined);onSelection([],[]);setMessage('Native read policy saved against the observed credential owner and exact verified Account pins. Capture an actual baseline; unavailable past values stay unknown.');}else setError(result.error.message);
  }
  async function capture(source:Source){
    begin();const result=await client.run({runId:crypto.randomUUID(),threadId:crypto.randomUUID(),prompt:'Observe the actual current native linked-opportunity amounts/currencies without updating shared customer fields or backdating history.',connectorIds:[],workflow:'commercial-read',commercialRead:{sourceId:source.id,sourceGeneration:source.incarnation,expectedVersion:source.version}});
    if(!active.current)return;setBusy(false);await reload();if(result.ok)setMessage('Live native baseline captured at its actual observation time. No historic date or missing currency was fabricated.');else setError(result.error.message);
  }
  async function remove(){
    if(!removing)return;begin();const result=await client.request(`/commercial-history/sources/${removing.id}`,commercialHistoryWorkspaceSchema,'DELETE',{sourceGeneration:removing.incarnation,expectedVersion:removing.version,confirmed:true});
    if(!active.current)return;setBusy(false);if(result.ok){setData(result.value);setRemoving(undefined);onSelection(sources.filter(source=>source.sourceId!==removing.id),baselineIds.filter(id=>!data.observations.some(observation=>observation.id===id&&observation.sourceId===removing.id)));}else setError(result.error.message);
  }
  function toggle(source:Source,checked:boolean){
    onSelection(checked?[...sources,{sourceId:source.id,sourceGeneration:source.incarnation,expectedVersion:source.version}]:sources.filter(ref=>ref.sourceId!==source.id),checked?baselineIds:baselineIds.filter(id=>!data.observations.some(observation=>observation.id===id&&observation.sourceId===source.id)));
  }
  const readonly=busy||state.role==='viewer';
  return<section className="panel panel-padding"><h3>Live native account baselines and changes</h3><p className="help">Native Salesforce observed open/won linked opportunity values, in their original currencies. This is not company AnnualRevenue, booked ARR, paid status or recognized revenue. Capture before leave, then select that actual baseline for a later current-source comparison. No unavailable history is backdated.</p>
    {error&&<p role="alert" className="form-error">{error}</p>}{message&&<p role="status">{message}</p>}<div className="row-actions"><button type="button" className="button secondary" disabled={readonly} onClick={()=>edit()}>Configure live account baseline source</button><button type="button" className="text-button" disabled={busy} onClick={()=>{void reload();}}>Reload native baseline history</button></div>
    {data.sources.map(source=>{
      const selected=sources.some(ref=>ref.sourceId===source.id),observations=data.observations.filter(observation=>observation.sourceId===source.id&&observation.sourceGeneration===source.incarnation);
      return<article className="panel panel-padding form-stack" key={source.id}><h4>{source.label}</h4><p>Observed native actor {source.actor.email} / {source.actor.id}; organization {source.actor.organizationId}; {source.accountIds.length} verified customer(s).</p>
        <div className="row-actions"><button type="button" className="button secondary" disabled={readonly} onClick={()=>{void capture(source);}}>Capture actual live native baseline</button><button type="button" className="text-button" disabled={readonly} onClick={()=>edit(source)}>Edit or renew native baseline policy</button><button type="button" className="text-button" disabled={readonly} onClick={()=>setRemoving(source)}>Remove native baseline source</button></div>
        <label className="check-label"><input type="checkbox" checked={selected} disabled={readonly||!selected&&sources.length>=3} onChange={event=>toggle(source,event.target.checked)}/>Acquire current native values from {source.label} in this daily run</label>
        {selected&&<label>Earlier observed baseline for {source.label}<select value={baselineIds.find(id=>observations.some(observation=>observation.id===id))??''} disabled={readonly} onChange={event=>onSelection(sources,[...baselineIds.filter(id=>!observations.some(observation=>observation.id===id)),...event.target.value?[event.target.value]:[]])}><option value="">No earlier native baseline: previous values unknown</option>{observations.map(observation=><option key={observation.id} value={observation.id}>{observation.observedAt} / {observation.accounts.length} observed account(s)</option>)}</select><span className="help">Actual observation endpoints remain separate from the message/release date window. Selecting a baseline does not invent a valuation at an earlier date.</span></label>}
        {observations.slice(0,5).map(observation=><details key={observation.id}><summary>Inspect native observation {observation.observedAt}</summary><p className="help">{observation.coverage}</p><pre className="transcript-preview">{JSON.stringify(observation.accounts,null,2)}</pre><button type="button" className="text-button" onClick={()=>client.download('native-account-observation.json',JSON.stringify(observation,null,2),'application/json')}>Export this private observed baseline</button></details>)}
      </article>;
    })}
    {editor&&<Modal title="Native account observation read policy" onClose={()=>setEditor(undefined)} busy={busy} wide><form className="form-stack" onSubmit={event=>{void save(event);}}>
      {error&&<p role="alert" className="form-error">{error}</p>}<label>Native baseline source label<input name="label" required maxLength={200} defaultValue={editor.source?.label}/></label>
      <label>Owned native Salesforce API<select required disabled={Boolean(editor.source)} value={connectorId} onChange={event=>{setConnectorId(event.target.value);setAccountIds([]);}}><option value="">Choose a reviewed enabled native Salesforce instance</option>{state.connectors.filter(connector=>connector.kind==='api'&&connector.enabled&&connector.api?.service==='salesforce').map(connector=><option key={connector.id} value={connector.id}>{connector.label}</option>)}</select></label>
      <fieldset><legend>Exact verified Account scope, at most five</legend>{state.workspace.accounts.filter(account=>account.crm?.connectorId===connectorId&&account.crm.verifiedAt).map(account=><label className="check-label" key={account.id}><input type="checkbox" checked={accountIds.includes(account.id)} disabled={!accountIds.includes(account.id)&&accountIds.length>=5} onChange={event=>setAccountIds(event.target.checked?[...accountIds,account.id]:accountIds.filter(id=>id!==account.id))}/>{account.name} / native {account.crm!.accountId}</label>)}</fieldset>
      <label className="check-label"><input name="confirmed" type="checkbox" required/>I authorize only fixed native credential-owner, exact saved Account identity and complete bounded parent/amount/stage/currency Opportunity reads. The observation stays private; no generic tools, shared CRM changes or external writes are authorized.</label>
      <button type="submit" className="button" disabled={readonly||!accountIds.length}>Save native baseline read policy</button>
    </form></Modal>}
    {removing&&<Modal title="Remove native baseline history source?" onClose={()=>setRemoving(undefined)} busy={busy}><div className="form-stack"><p>Remove {removing.label} and its private observation history. Previously saved private daily snapshots remain. Old source generations cannot be reused.</p>{error&&<p role="alert" className="form-error">{error}</p>}<button type="button" className="button danger" disabled={readonly} onClick={()=>{void remove();}}>Remove source and private observation history</button></div></Modal>}
  </section>;
}
