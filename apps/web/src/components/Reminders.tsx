import {useEffect,useState,type FormEvent} from 'react';
import {z} from 'zod';
import {reminderSchema,scheduleSchema} from '@ofe/contracts/domain';
import {jobSummarySchema} from '@ofe/contracts/runtime';
import type {JobSummary} from '@ofe/contracts';
import {client} from '../api';
import {Modal} from './Modal';

type Reminder=z.infer<typeof reminderSchema>;
export default function Reminders(){
  const [items,setItems]=useState<Reminder[]>([]);const [schedules,setSchedules]=useState<z.infer<typeof scheduleSchema>[]>([]);const [jobs,setJobs]=useState<JobSummary[]>([]);
  const [editor,setEditor]=useState<{item?:Reminder}>();const [deleting,setDeleting]=useState<Reminder>();const [scheduleEditor,setScheduleEditor]=useState(false);
  const [showClosed,setShowClosed]=useState(false);const [busy,setBusy]=useState(false);const [error,setError]=useState('');
  useEffect(()=>{
    let active=true;
    void Promise.all([client.request('/reminders?closed=true',z.array(reminderSchema)),client.request('/schedules',z.array(scheduleSchema)),client.request('/jobs',z.array(jobSummarySchema))]).then(([reminders,saved,history])=>{
      if(!active)return;
      if(reminders.ok)setItems(reminders.value);else setError(reminders.error.message);
      if(saved.ok)setSchedules(saved.value);else setError(saved.error.message);
      if(history.ok)setJobs(history.value);else setError(history.error.message);
    });return()=>{active=false;};
  },[]);
  async function save(event:FormEvent<HTMLFormElement>){
    event.preventDefault();const form=new FormData(event.currentTarget);setBusy(true);setError('');
    const result=await client.request('/reminders',z.array(reminderSchema),'POST',{
      id:editor?.item?.id,expectedVersion:editor?.item?.version,title:String(form.get('title')),description:String(form.get('description')),
      priority:String(form.get('priority')),status:String(form.get('status')),dueDate:String(form.get('dueDate')??'')||undefined,
      snoozedUntil:editor?.item?.snoozedUntil,sourceRef:editor?.item?.sourceRef,
    });
    setBusy(false);if(result.ok){setItems(result.value);setEditor(undefined);}else setError(result.error.message);
  }
  async function update(item:Reminder,status:Reminder['status'],days?:number){
    setBusy(true);const result=await client.request('/reminders',z.array(reminderSchema),'POST',{
      id:item.id,expectedVersion:item.version,title:item.title,description:item.description,priority:item.priority,status,dueDate:item.dueDate,
      snoozeDays:days,sourceRef:item.sourceRef,
    });setBusy(false);if(result.ok)setItems(result.value);else setError(result.error.message);
  }
  async function move(item:Reminder,direction:'up'|'down'){setBusy(true);const result=await client.request(`/reminders/${item.id}/moves`,z.array(reminderSchema),'POST',{direction});setBusy(false);if(result.ok)setItems(result.value);else setError(result.error.message);}
  async function remove(){if(!deleting)return;setBusy(true);const result=await client.request(`/reminders/${deleting.id}`,z.array(reminderSchema),'DELETE',{expectedVersion:deleting.version});setBusy(false);if(result.ok){setItems(result.value);setDeleting(undefined);}else setError(result.error.message);}
  async function schedule(event:FormEvent<HTMLFormElement>){
    event.preventDefault();const form=new FormData(event.currentTarget);const selected=jobs.find((job)=>job.id===String(form.get('jobId')));
    if(!selected){setError('Select a previously admitted task as the schedule template.');return;}
    setBusy(true);const result=await client.request('/schedules',z.array(scheduleSchema),'POST',{name:String(form.get('name')),intervalMinutes:Number(form.get('interval')),enabled:form.get('enabled')==='on',request:selected.request});setBusy(false);if(result.ok){setSchedules(result.value);setScheduleEditor(false);}else setError(result.error.message);
  }
  async function runSchedule(id:string){setBusy(true);const result=await client.request(`/schedules/${id}/runs`,jobSummarySchema,'POST');setBusy(false);if(!result.ok)setError(result.error.message);}
  async function enableSchedule(id:string,enabled:boolean){setBusy(true);const result=await client.request(`/schedules/${id}`,z.array(scheduleSchema),'PATCH',{enabled});setBusy(false);if(result.ok)setSchedules(result.value);else setError(result.error.message);}
  async function deleteSchedule(id:string){setBusy(true);const result=await client.request(`/schedules/${id}`,z.array(scheduleSchema),'DELETE');setBusy(false);if(result.ok)setSchedules(result.value);else setError(result.error.message);}
  return<div className="settings-stack"><div className="section-tools"><label className="check-label"><input type="checkbox" checked={showClosed} onChange={(event)=>setShowClosed(event.target.checked)}/>Include completed / dismissed reminders</label><button className="button" type="button" onClick={()=>setEditor({})}>Add private reminder</button></div>{error&&<p className="form-error" role="alert">{error}</p>}
    <section className="panel"><div className="panel-heading"><h3>Prioritized reminders</h3></div><div className="panel-padding">{items.filter((row)=>showClosed||row.status==='open').map((row)=><article className="career-row" key={row.id}><div><span className="tag">{row.priority} / {row.status}</span><h4>{row.title}</h4><p className="help">{row.description}{row.dueDate?` / Due ${row.dueDate}`:''}{row.snoozedUntil?` / Snoozed until ${new Date(row.snoozedUntil).toLocaleString()}`:''}</p></div><div className="reminder-actions"><button className="text-button" type="button" disabled={busy} onClick={()=>setEditor({item:row})}>Edit</button>{row.status==='open'?<><button className="text-button" type="button" disabled={busy} onClick={()=>{void update(row,'completed');}}>Complete</button><button className="text-button" type="button" disabled={busy} onClick={()=>{void update(row,'dismissed');}}>Dismiss</button><button className="text-button" type="button" disabled={busy} onClick={()=>{void update(row,'open',1);}}>Snooze 1 day</button><button className="text-button" type="button" disabled={busy} onClick={()=>{void move(row,'up');}}>Move up</button><button className="text-button" type="button" disabled={busy} onClick={()=>{void move(row,'down');}}>Move down</button></>:<button className="text-button" type="button" disabled={busy} onClick={()=>{void update(row,'open');}}>Reopen</button>}<button className="text-button" type="button" disabled={busy} onClick={()=>setDeleting(row)}>Delete</button></div></article>)}{!items.length&&<p className="muted">Personal reminders are separate from customer follow-ups and shared next steps.</p>}</div></section>
    <section className="panel"><div className="panel-heading"><h3>Persisted task schedules</h3><button className="button secondary" type="button" onClick={()=>setScheduleEditor(true)}>Schedule an existing workflow</button></div><div className="panel-padding"><p className="help">The server checks due schedules every minute and admits each missed interval at most once. Calendar writes and direct external-tool actions are never automatically scheduled or approved. Pausing stops future admissions; cancel existing runs in Server tasks.</p>{schedules.map((row)=><div className="career-row" key={row.id}><div><strong>{row.name}</strong><p className="help">{row.enabled?'Enabled':'Disabled'} / Every {row.intervalMinutes} minutes / Next {new Date(row.nextRunAt).toLocaleString()}</p>{row.error&&<p className="form-error">{row.error}</p>}</div><div className="inline"><button className="text-button" type="button" disabled={busy} onClick={()=>{void runSchedule(row.id);}}>Run now</button><button className="text-button" type="button" disabled={busy} onClick={()=>{void enableSchedule(row.id,!row.enabled);}}>{row.enabled?'Pause schedule':'Enable schedule'}</button><button className="text-button" type="button" disabled={busy} onClick={()=>{void deleteSchedule(row.id);}}>Delete schedule</button></div></div>)}</div></section>
    {editor&&<Modal title={editor.item?'Edit reminder':'Add reminder'} onClose={()=>setEditor(undefined)} busy={busy}><form className="form-stack" onSubmit={(event)=>{void save(event);}}>{error&&<p className="form-error" role="alert">{error}</p>}<label>Title<input name="title" required maxLength={200} defaultValue={editor.item?.title}/></label><label>Description<textarea name="description" rows={3} maxLength={4000} defaultValue={editor.item?.description}/></label><div className="form-row"><label>Priority<select name="priority" defaultValue={editor.item?.priority??'medium'}><option value="urgent">Urgent</option><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option></select></label><label>Status<select name="status" defaultValue={editor.item?.status??'open'}><option value="open">Open</option><option value="completed">Completed</option><option value="dismissed">Dismissed</option></select></label></div><label>Due date<input name="dueDate" type="date" defaultValue={editor.item?.dueDate}/></label><button className="button" type="submit" disabled={busy}>Save reminder</button></form></Modal>}
    {deleting&&<Modal title="Delete reminder?" onClose={()=>setDeleting(undefined)} busy={busy}><div className="form-stack"><p>Discovered-source reminders retain a tombstone so future discovery cannot recreate the same source.</p><footer className="modal-footer"><button className="button secondary" type="button" onClick={()=>setDeleting(undefined)} disabled={busy}>Cancel</button><button className="button danger" type="button" disabled={busy} onClick={()=>{void remove();}}>Delete reminder</button></footer></div></Modal>}
    {scheduleEditor&&<Modal title="Schedule an existing workflow" onClose={()=>setScheduleEditor(false)} busy={busy}><form className="form-stack" onSubmit={(event)=>{void schedule(event);}}>{error&&<p className="form-error" role="alert">{error}</p>}<label>Name<input name="name" required maxLength={200}/></label><label>Previously admitted task<select name="jobId" required><option value="">Choose a task</option>{jobs.filter((job)=>!['mcp-tool','crm-enrich'].includes(job.request.workflow??'')).map((job)=><option key={job.id} value={job.id}>{job.kind} / {job.request.prompt.slice(0,80)}</option>)}</select></label><label>Interval (minutes)<input name="interval" type="number" min={15} max={10080} required defaultValue={1440}/></label><label className="check-label"><input name="enabled" type="checkbox" defaultChecked/>Enable automatic runs</label><p className="help">Private source bindings and credentials are revalidated on each admission. Failed or ambiguous external actions are not replayed.</p><button className="button" type="submit" disabled={busy}>Save schedule</button></form></Modal>}
  </div>;
}
