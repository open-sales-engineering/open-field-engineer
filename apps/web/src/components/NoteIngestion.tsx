import {useEffect,useRef,useState,type FormEvent} from 'react';
import {z} from 'zod';
import type {AppState,JobSummary} from '@ofe/contracts';
import {noteScanRequestSchema,scheduleSchema,type documentSchema} from '@ofe/contracts/domain';
import {jobSummarySchema} from '@ofe/contracts/runtime';
import {client} from '../api';

export default function NoteIngestion({state,selected,onChange}:{state:AppState;selected?:z.infer<typeof documentSchema>;onChange(state:AppState):void}){
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState(''),[history,setHistory]=useState<JobSummary>();
  const active=useRef(true);
  useEffect(()=>{active.current=true;return()=>{active.current=false;};},[]);
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();const form=new FormData(event.currentTarget);
    const scan=noteScanRequestSchema.safeParse({documentIds:form.get('scope')==='selected'&&selected?[selected.id]:[],workflows:(['followup-extract','feedback-extract'] as const).filter(workflow=>form.get(workflow)==='on'),sync:form.get('sync')==='on',limit:Number(form.get('limit')),continueOnSourceError:form.get('partial')==='on'});
    if(!scan.success){setError(scan.error.issues.map(issue=>issue.message).join(' '));return;}
    const runId=crypto.randomUUID(),request={runId,threadId:runId,providerId:String(form.get('provider')),workflow:'note-scan' as const,prompt:'Extract concrete source-quoted actions and product feedback from bound completed-call notes.',connectorIds:[],noteScan:scan.data};
    setBusy(true);setError('');setMessage('');setHistory(undefined);
    if(form.get('automatic')==='on'){
      const result=await client.request('/schedules',z.array(scheduleSchema),'POST',{name:'Automatic call-note action and feedback scan',intervalMinutes:Number(form.get('interval')),enabled:true,startDelayMinutes:0,request});
      if(!active.current)return;setBusy(false);if(result.ok)setMessage('Automatic note scan saved. Pause or inspect it in Reminders and scheduling. Each changed note/workflow has its own receipt.');else setError(result.error.message);return;
    }
    const result=await client.run(request);
    if(!active.current)return;
    if(result.ok)onChange(result.value);else setError(result.error.message);
    const job=await client.request(`/jobs/${runId}`,jobSummarySchema);
    if(!active.current)return;setBusy(false);if(job.ok)setHistory(job.value);else setError(job.error.message);
  }
  return<details className="panel panel-padding"><summary>Call-note action and feedback ingestion</summary><form className="form-stack" onSubmit={event=>{void submit(event);}}>
    <p className="help">Read the authorized server vault and extract pending follow-ups or draft product feedback. Only current, unarchived notes with exactly one completed same-customer call qualify. Notes remain notes, never invented transcripts. No message is sent or issue created.</p>
    {error&&<p role="alert" className="form-error">{error}</p>}{message&&<p role="status">{message}</p>}
    <label>Note-scan model provider<select name="provider" required disabled={busy}><option value="">Choose a model</option>{state.providers.map(provider=><option key={provider.id} value={provider.id}>{provider.label} / {provider.model}</option>)}</select></label>
    <label>Note source scope<select name="scope" disabled={busy}><option value="all">All eligible workspace call notes</option><option value="selected" disabled={!selected||selected.kind!=='call-notes'}>Selected call-note document only</option></select></label>
    <label className="check-label"><input name="followup-extract" type="checkbox" defaultChecked disabled={busy}/>Extract actionable follow-up drafts and checklists</label>
    <label className="check-label"><input name="feedback-extract" type="checkbox" defaultChecked disabled={busy}/>Extract product-feedback drafts</label>
    <label className="check-label"><input name="sync" type="checkbox" defaultChecked disabled={busy}/>Synchronize authorized Markdown files before scanning</label>
    <label className="check-label"><input name="partial" type="checkbox" defaultChecked disabled={busy}/>Keep verified per-source results when another note fails, with a visible partial-source warning</label>
    <label>Maximum changed notes per run<input name="limit" type="number" min={1} max={20} required defaultValue={10} disabled={busy}/></label>
    <label className="check-label"><input name="automatic" type="checkbox" disabled={busy}/>Automatically admit this bounded note scan</label>
    <label>Automatic interval (minutes)<input name="interval" type="number" min={15} max={10080} required defaultValue={60} disabled={busy}/></label>
    <button className="button secondary" type="submit" disabled={busy||state.role==='viewer'}>{busy?'Processing note sources...':'Run or schedule note ingestion'}</button>
    {history&&<section aria-label="Note ingestion result"><h4>{history.progress}</h4>{history.result&&<pre className="transcript-preview">{JSON.stringify(history.result,null,2)}</pre>}</section>}
  </form></details>;
}
