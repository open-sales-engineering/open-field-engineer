import {useCallback,useEffect,useRef,useState,type FormEvent} from 'react';
import {z} from 'zod';
import type {AppState,Engagement} from '@ofe/contracts';
import {demoInputSchema,demoListSchema,demoSaveResultSchema,demoStatusSchema,normalizeCustomerName,type Demo} from '@ofe/contracts/domain';
import {client} from '../api';
import {dateLabel} from '../lib';
import {Modal} from './Modal';
import {WorkspaceIntro} from './WorkspaceIntro';

function DemoEditor({record,state,accountId,callId,onSaved,onClose}:{
  record?:Demo;state:AppState;accountId?:string;callId?:string;onSaved(value:z.infer<typeof demoSaveResultSchema>):void;onClose():void;
}){
  const [id]=useState(record?.id??crypto.randomUUID());
  const [customerId,setCustomerId]=useState(record?.accountId??accountId??state.workspace.engagements.find(call=>call.id===callId)?.accountId??'');
  const [customerName,setCustomerName]=useState('');
  const [selectedCall,setSelectedCall]=useState(record?.callId??callId??'');
  const [name,setName]=useState(record?.name??'');const [environment,setEnvironment]=useState(record?.environment??'');
  const [status,setStatus]=useState(record?.status??'draft');const [url,setUrl]=useState(record?.url??'');const [notes,setNotes]=useState(record?.notes??'');
  const [busy,setBusy]=useState(false);const [error,setError]=useState('');
  const matches=state.workspace.accounts.filter(account=>normalizeCustomerName(account.name)===normalizeCustomerName(customerName));
  const resolvedId=customerId||(matches.length===1?matches[0]!.id:'');
  const calls=state.workspace.engagements.filter(call=>call.accountId===resolvedId);
  const effectiveCall=calls.find(call=>call.id===selectedCall)?.id||(calls.length===1?calls[0]!.id:'');
  async function save(event:FormEvent<HTMLFormElement>){
    event.preventDefault();setError('');
    const parsed=demoInputSchema.safeParse({
      id,expectedVersion:record?.version??0,name,environment,status,url,notes,
      customer:customerId?{type:'existing',id:customerId}:{type:'name',name:customerName},
      callId:effectiveCall||undefined,
    });
    if(!parsed.success){setError(parsed.error.issues.map(issue=>issue.message).join(' '));return;}
    setBusy(true);
    const result=await client.request(record?`/demos/${id}`:'/demos',demoSaveResultSchema,record?'PUT':'POST',parsed.data);
    setBusy(false);if(result.ok)onSaved(result.value);else setError(result.error.message);
  }
  return<Modal title={record?'Edit demo':'Add demo'} onClose={onClose} busy={busy} wide>
    <form className="form-stack" onSubmit={event=>{void save(event);}}>
      {error&&<p className="form-error" role="alert">{error}</p>}
      <p className="help">Manual registry only. No environment is provisioned, connected, checked or deleted. Existing customers/calls are reused. Missing customers are name-only drafts; when no call exists, an undated draft call is created in the same save.</p>
      <label>Demo name<input value={name} onChange={event=>setName(event.target.value)} required maxLength={200} disabled={busy}/></label>
      <label>Customer<select value={customerId} onChange={event=>{setCustomerId(event.target.value);setSelectedCall('');}} disabled={busy}><option value="">Find or create by customer name</option>{state.workspace.accounts.map(account=><option value={account.id} key={account.id}>{account.name}</option>)}</select></label>
      {!customerId&&<label>Customer name<input value={customerName} onChange={event=>{setCustomerName(event.target.value);setSelectedCall('');}} required maxLength={200} disabled={busy}/><span className="help">An exact name match reuses the saved customer. Otherwise, only the name and draft state are added.</span></label>}
      <label>Linked call<select value={effectiveCall} required={calls.length>1} onChange={event=>setSelectedCall(event.target.value)} disabled={busy||!calls.length}><option value="">{calls.length?'Choose an existing call':'Create an undated draft call on save'}</option>{calls.map(call=><option value={call.id} key={call.id}>{call.title} / {call.status??'completed'} / {call.date||'Not scheduled'}</option>)}</select></label>
      <p className="help">{calls.length>1?'Choose the intended call; the app will not guess among multiple calls.':calls.length===1?'The saved call will be linked without changing its notes, date or status.':'The new draft is not counted as completed activity or captured as Career evidence.'}</p>
      <div className="form-row"><label>Environment label<input value={environment} onChange={event=>setEnvironment(event.target.value)} maxLength={200} disabled={busy} placeholder="Local sandbox, shared test tenant..."/></label><label>Demo state (manual)<select value={status} onChange={event=>setStatus(demoStatusSchema.parse(event.target.value))} disabled={busy}>{demoStatusSchema.options.map(value=><option key={value} value={value}>{value}</option>)}</select></label></div>
      <label>Reference URL (optional)<input type="url" value={url} onChange={event=>setUrl(event.target.value)} disabled={busy} maxLength={2000}/><span className="help">A reference only, never fetched automatically. Do not store credentials.</span></label>
      <label>Demo notes<textarea value={notes} onChange={event=>setNotes(event.target.value)} rows={5} maxLength={40000} disabled={busy}/></label>
      <footer className="modal-footer"><button className="button secondary" type="button" disabled={busy} onClick={onClose}>Cancel</button><button className="button" type="submit" disabled={busy}>Save demo</button></footer>
    </form>
  </Modal>;
}

export default function Demos({state,accountId,callId,onChange,onCustomer,onCall,onOpenLink,onClearCall}:{
  state:AppState;accountId?:string;callId?:string;onChange(state:AppState):void;onCustomer(id:string):void;onCall(call:Engagement):void;onOpenLink(url:string):void;onClearCall():void;
}){
  const [data,setData]=useState<z.infer<typeof demoListSchema>>({records:[],total:0,page:1,pageSize:50});
  const [query,setQuery]=useState('');const [search,setSearch]=useState('');const [status,setStatus]=useState('');const [page,setPage]=useState(1);
  const [editor,setEditor]=useState<{record?:Demo}>();const [deleting,setDeleting]=useState<Demo>();
  const [busy,setBusy]=useState(false);const [loading,setLoading]=useState(true);const [error,setError]=useState('');const [message,setMessage]=useState('');
  const alive=useRef(true);const requestVersion=useRef(0);const readOnly=state.role==='viewer';
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
  const path=useCallback(()=>{
    const params=new URLSearchParams({page:String(page)});if(accountId)params.set('accountId',accountId);if(callId)params.set('callId',callId);if(query)params.set('q',query);if(status)params.set('status',status);
    return`/demos?${params}`;
  },[accountId,callId,query,status,page]);
  const latestPath=useRef(path());
  const reload=useCallback(async()=>{
    const version=++requestVersion.current;setLoading(true);
    const result=await client.request(latestPath.current,demoListSchema);if(!alive.current||version!==requestVersion.current)return;
    if(result.ok)setData(result.value);else setError(result.error.message);
    setLoading(false);
  },[]);
  useEffect(()=>{
    let active=true;const version=++requestVersion.current;const currentPath=path();latestPath.current=currentPath;
    void client.request(currentPath,demoListSchema).then(result=>{
      if(!active||version!==requestVersion.current)return;if(result.ok)setData(result.value);else setError(result.error.message);setLoading(false);
    });
    return()=>{active=false;};
  },[path]);
  async function saved(result:z.infer<typeof demoSaveResultSchema>){
    if(!alive.current)return;
    const outsideScope=accountId&&accountId!==result.demo.accountId||callId&&callId!==result.demo.callId;
    setEditor(undefined);setError('');setMessage(`Demo saved for ${result.demo.customerName}.${result.created.customer?' A name-only draft customer was created.':''}${result.created.call?' An undated draft call was created.':''}${outsideScope?' Change Working account or clear the call filter to view this saved demo.':''}`);
    const snapshot=await client.load();if(!alive.current)return;
    if(snapshot.ok)onChange(snapshot.value);else setError(`The demo was saved, but linked customer/call lists could not reload: ${snapshot.error.message}`);
    await reload();
  }
  async function remove(){
    if(!deleting)return;setBusy(true);setError('');
    const result=await client.request(`/demos/${deleting.id}`,z.null(),'DELETE',{expectedVersion:deleting.version});
    if(!alive.current)return;setBusy(false);
    if(result.ok){setDeleting(undefined);setMessage('Demo registry record deleted. Customer, call and external environments were not changed.');await reload();}else setError(result.error.message);
  }
  return<div className="settings-stack">
    <WorkspaceIntro title="Demo registry / manual placeholders"><p>Keep demos in different environments linked to their customer and call. Environment names, links and readiness are manually recorded, not verified. Nothing is provisioned or connected to an external system.</p></WorkspaceIntro>
    {message&&<p className="help" role="status">{message}</p>}{error&&!deleting&&<p className="form-error" role="alert">{error}</p>}
    <div className="section-tools"><p className="help">{data.total} demos in this scope{callId?' / linked call selected':''}.</p><div className="inline">{callId&&<button className="text-button" type="button" onClick={onClearCall}>Show all customer demos</button>}<button className="button" type="button" disabled={readOnly} onClick={()=>setEditor({})}>Add demo</button></div></div>
    <section className="panel"><form className="form-stack" onSubmit={event=>{event.preventDefault();if(query===search&&page===1){void reload();}else{setLoading(true);setQuery(search);setPage(1);}}}><div className="form-row"><label>Search demos<input type="search" value={search} onChange={event=>setSearch(event.target.value)} maxLength={200} placeholder="Demo, environment, customer or call"/></label><label>Filter demo state<select value={status} onChange={event=>{setLoading(true);setStatus(event.target.value);setPage(1);}}><option value="">All states</option>{demoStatusSchema.options.map(value=><option key={value} value={value}>{value}</option>)}</select></label></div><button className="button secondary" type="submit">Search registry</button></form></section>
    {loading&&<p role="status">Loading demo registry...</p>}
    {!loading&&!data.records.length&&<section className="panel empty-state"><h3>No demos in this scope</h3><p>Add a manual demo to track its environment. A customer and call will be linked or created as drafts when missing.</p></section>}
    {data.records.map(demo=><article className="panel" key={demo.id}><div className="panel-heading"><div><span className="eyebrow">{demo.environment||'Environment not specified'}</span><h3>{demo.name}</h3></div><div className="inline"><span className="tag">{demo.status} / manual</span><button className="text-button" type="button" disabled={readOnly} onClick={()=>setEditor({record:demo})}>Edit demo</button><button className="text-button" type="button" disabled={readOnly} onClick={()=>{setError('');setDeleting(demo);}}>Delete demo</button></div></div>
      <div className="panel-padding"><div className="detail-meta"><button className="text-button" type="button" onClick={()=>onCustomer(demo.accountId)}>{demo.customerName}</button><span className="tag">Call {demo.callStatus}</span><span className="muted">{dateLabel(demo.callDate)}</span></div>
        <p><button className="text-button" type="button" onClick={()=>{const call=state.workspace.engagements.find(call=>call.id===demo.callId);if(call)onCall(call);else setError('The linked call list changed. Reload this workspace before opening it.');}}>{demo.callTitle}</button></p><p className="note-text">{demo.notes||'No demo notes recorded.'}</p>
        {demo.url&&<button className="text-button" type="button" onClick={()=>onOpenLink(demo.url)}>Open reference link</button>}
      </div>
    </article>)}
    {(data.total>50||page>1)&&<div className="section-tools"><p className="help">Page {page} / {Math.max(1,Math.ceil(data.total/50))}</p><div className="inline"><button className="button secondary" type="button" disabled={loading||page===1} onClick={()=>{setLoading(true);setPage(value=>value-1);}}>Previous demos</button><button className="button secondary" type="button" disabled={loading||page*50>=data.total} onClick={()=>{setLoading(true);setPage(value=>value+1);}}>Next demos</button></div></div>}
    {editor&&<DemoEditor record={editor.record} state={state} accountId={accountId} callId={callId} onSaved={result=>{void saved(result);}} onClose={()=>setEditor(undefined)}/>}
    {deleting&&<Modal title="Delete demo record?" onClose={()=>setDeleting(undefined)} busy={busy}><div className="form-stack"><p>Delete {deleting.name} from the registry? Its customer, call and external environments are not deleted.</p>{error&&<p className="form-error" role="alert">{error}</p>}<footer className="modal-footer"><button className="button secondary" type="button" disabled={busy} onClick={()=>setDeleting(undefined)}>Keep demo</button><button className="button danger" type="button" disabled={busy} onClick={()=>{void remove();}}>Delete registry record</button></footer></div></Modal>}
  </div>;
}
