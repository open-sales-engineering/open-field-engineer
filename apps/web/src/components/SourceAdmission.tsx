import {useEffect,useRef,useState,type FormEvent} from 'react';
import {z} from 'zod';
import {sourceAdmissionChoiceSchema,sourceAdmissionBatchSchema} from '@ofe/contracts/domain';
import {client} from '../api';

type Choice=z.infer<typeof sourceAdmissionChoiceSchema>;
type Batch=z.infer<typeof sourceAdmissionBatchSchema>;
const key=(choice:Choice)=>`${choice.source.kind}:${choice.source.id}`;
export default function SourceAdmission({readonly,onRefresh}:{readonly:boolean;onRefresh():void}){
  const [choices,setChoices]=useState<Choice[]>([]),[batches,setBatches]=useState<Batch[]>([]),[selected,setSelected]=useState<string[]>([]),[requestId,setRequestId]=useState(()=>crypto.randomUUID());
  const [partial,setPartial]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const active=useRef(true),epoch=useRef(0);
  useEffect(()=>{
    active.current=true;const ticket=++epoch.current;
    void Promise.all([client.request('/source-admissions/catalog',z.array(sourceAdmissionChoiceSchema)),client.request('/source-admissions',z.array(sourceAdmissionBatchSchema))]).then(([catalog,history])=>{
      if(!active.current||ticket!==epoch.current)return;if(catalog.ok)setChoices(catalog.value);else setError(catalog.error.message);if(history.ok)setBatches(history.value);else setError(history.error.message);
    });return()=>{active.current=false;};
  },[]);
  const pending=batches.some(batch=>batch.status==='queued'||batch.status==='running');
  useEffect(()=>{
    if(!pending)return;const timer=setInterval(()=>{const ticket=epoch.current;void client.request('/source-admissions',z.array(sourceAdmissionBatchSchema)).then(result=>{if(!active.current||ticket!==epoch.current)return;if(result.ok)setBatches(result.value);else setError(result.error.message);});},2000);
    return()=>clearInterval(timer);
  },[pending]);
  async function reload(){
    const ticket=++epoch.current;const [catalog,history]=await Promise.all([client.request('/source-admissions/catalog',z.array(sourceAdmissionChoiceSchema)),client.request('/source-admissions',z.array(sourceAdmissionBatchSchema))]);
    if(!active.current||ticket!==epoch.current)return;if(catalog.ok)setChoices(catalog.value);else setError(catalog.error.message);if(history.ok)setBatches(history.value);else setError(history.error.message);
  }
  async function enqueue(event:FormEvent<HTMLFormElement>){
    event.preventDefault();const form=new FormData(event.currentTarget);epoch.current++;setBusy(true);setError('');
    const result=await client.request('/source-admissions',z.array(sourceAdmissionBatchSchema),'POST',{id:requestId,sources:choices.filter(choice=>selected.includes(key(choice))).map(choice=>choice.source),lookbackDays:Number(form.get('days')),continueOnError:partial});
    if(!active.current)return;setBusy(false);if(result.ok){setBatches(result.value);setRequestId(crypto.randomUUID());}else setError(result.error.message);
  }
  async function cancel(batch:Batch){
    epoch.current++;setBusy(true);setError('');const result=await client.request(`/source-admissions/${batch.id}/cancellations`,z.array(sourceAdmissionBatchSchema),'POST');
    if(!active.current)return;setBusy(false);if(result.ok)setBatches(result.value);else setError(result.error.message);
  }
  return<details className="panel panel-padding"><summary>Multi-source reminder admission and diagnostics</summary><p className="help">Choose owned native chat, mailbox, issue-work and reviewed reminder profiles. This coordinator creates durable one-shot source tasks, not new tool authority or automatic acceptance of suggestions. Native budgets remain unchanged; mapped API/MCP operations still require exact per-job approvals.</p>{error&&<p role="alert" className="form-error">{error}</p>}
    <form className="form-stack" onSubmit={event=>{void enqueue(event);}}>{choices.map(choice=><label className="check-label" key={key(choice)}><input type="checkbox" checked={selected.includes(key(choice))} disabled={busy||!choice.ready} onChange={event=>setSelected(current=>event.target.checked?[...current,key(choice)]:current.filter(id=>id!==key(choice)))}/>{choice.source.kind} / {choice.label} / version {choice.source.version}<span className="help">{choice.detail}</span></label>)}
      {!choices.length&&<p>Configure a native source or reviewed reminder/issue-work profile first. No connector is silently enabled.</p>}
      <label>Mapped profile lookback days (native sources keep their saved windows)<input type="number" name="days" min={1} max={14} required defaultValue={7}/></label>
      <label className="check-label"><input type="checkbox" checked={partial} onChange={event=>setPartial(event.target.checked)}/>Explicitly admit available sources if another selected source is unavailable; show every blocked outcome</label>
      <button type="submit" className="button secondary" disabled={readonly||busy||!selected.length}>Collect selected reminder review sources</button>
    </form>
    <div className="row-actions"><button type="button" className="text-button" disabled={busy} onClick={()=>{void reload();}}>Reload admission source catalog/history</button><button type="button" className="text-button" disabled={busy} onClick={onRefresh}>Reload collected review suggestions</button><button type="button" className="text-button" disabled={busy} onClick={()=>setRequestId(crypto.randomUUID())}>Start a fresh batch identity</button></div><p className="help">On a network error, retry the unchanged selection to reuse its identity. Fresh identities never duplicate a still-active source/version. Cancel pauses future admissions and durably requests active cancellation; previously committed source results remain.</p>
    {batches.map(batch=><details key={batch.id}><summary>Source batch {batch.id} / {batch.status} / {batch.createdAt}</summary><p>{batch.coverage}</p>{batch.entries.map(entry=><article className="career-row" key={entry.id}><div><strong>{entry.label}</strong><p>{entry.source.kind} / {entry.status}{entry.partial?' / partial upstream coverage':''}</p>{entry.error&&<p role="alert">{entry.error.code}: {entry.error.message}</p>}{entry.coverage&&<p className="help">{entry.coverage}</p>}{entry.diagnostics.map((diagnostic,index)=><p role="alert" key={index}>{diagnostic.code}: {diagnostic.message}</p>)}{entry.jobId&&<p className="help">Private source task {entry.jobId}</p>}</div>{entry.status==='waiting_approval'&&<a href="/?view=runs">Review this source's exact approval in Server tasks</a>}</article>)}{(batch.status==='queued'||batch.status==='running')&&<button type="button" className="button secondary" disabled={readonly||busy} onClick={()=>{void cancel(batch);}}>Cancel this source batch</button>}</details>)}
  </details>;
}
