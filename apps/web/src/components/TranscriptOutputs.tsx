import {lazy,Suspense,useEffect,useState,type FormEvent} from 'react';
import {z} from 'zod';
import {followupSchema,feedbackSchema} from '@ofe/contracts/domain';
import type {AppState} from '@ofe/contracts';
import {client} from '../api';
import {Markdown} from './Markdown';
import {Modal} from './Modal';
const WritingControls=lazy(()=>import('./WritingControls'));

type Followup=z.infer<typeof followupSchema>;
export function Followups({state,onOpenLink}:{state:AppState;onOpenLink(url:string):void}){
  const [items,setItems]=useState<Followup[]>([]);const [editing,setEditing]=useState<Followup>();const [error,setError]=useState('');const [busy,setBusy]=useState(false);const [filter,setFilter]=useState('');
  const [search,setSearch]=useState('');
  async function reload(){const result=await client.request('/follow-ups',z.array(followupSchema));if(result.ok)setItems(result.value);else setError(result.error.message);}
  useEffect(()=>{let alive=true;void client.request('/follow-ups',z.array(followupSchema)).then((result)=>{if(!alive)return;if(result.ok)setItems(result.value);else setError(result.error.message);});return()=>{alive=false;};},[]);
  async function save(event:FormEvent<HTMLFormElement>){
    event.preventDefault();if(!editing)return;const form=new FormData(event.currentTarget);const text=(name:string)=>String(form.get(name)??'');
    setBusy(true);setError('');
    const result=await client.request(`/follow-ups/${editing.id}`,z.array(followupSchema),'PATCH',{
      expectedVersion:editing.version,title:text('title'),body:text('body'),status:text('status'),channel:text('channel'),dueDate:text('dueDate')||undefined,
      tasks:editing.tasks.map((task)=>({...task,done:form.get(`task-${task.id}`)==='on'})),
    });
    setBusy(false);if(result.ok){setItems(result.value);setEditing(undefined);}else setError(result.error.message);
  }
  return<div className="settings-stack"><div className="section-tools"><p className="muted">Source-grounded drafts. Pending, sent and replied status is tracked on your server; no message is sent automatically.</p><label>Search follow-ups<input type="search" value={search} onChange={event=>setSearch(event.target.value)}/></label><label>Status<select value={filter} onChange={(event)=>setFilter(event.target.value)}><option value="">All statuses</option><option value="pending">Pending</option><option value="sent">Sent</option><option value="replied">Replied</option></select></label></div>{error&&<p className="form-error" role="alert">{error}</p>}
    <Suspense fallback={<p role="status">Loading writing refinement...</p>}><WritingControls state={state} followups={items} onChange={()=>{void reload();}} onOpenLink={onOpenLink}/></Suspense>
    {items.filter((row)=>(!filter||row.status===filter)&&`${row.title} ${row.body} ${row.sourceQuote} ${row.tasks.map(task=>task.title).join(' ')}`.toLowerCase().includes(search.toLowerCase())).map((row)=><article className="panel" key={row.id}><div className="panel-heading"><div><span className="eyebrow">{state.workspace.accounts.find((account)=>account.id===row.accountId)?.name} / {row.channel} / {row.status}</span><h3>{row.title}</h3></div><button className="button secondary" type="button" disabled={state.role==='viewer'} onClick={()=>setEditing(row)}>Review / update</button></div><div className="panel-padding"><Markdown content={row.body} onOpenLink={onOpenLink}/><ul>{row.tasks.map((task)=><li key={task.id}>{task.done?'Completed: ':'Open: '}{task.title}</li>)}</ul><details className="source-details"><summary>Original source evidence</summary><blockquote>{row.sourceQuote}</blockquote><code>{row.transcriptId??row.sourceRef}</code></details></div></article>)}
    {!items.length&&<p className="panel-padding muted">Open a call's transcript workspace and choose Extract follow-ups.</p>}
    {editing&&<Modal title="Review transcript follow-up" onClose={()=>setEditing(undefined)} busy={busy} wide><form className="form-stack" onSubmit={(event)=>{void save(event);}}>{error&&<p className="form-error" role="alert">{error}</p>}<label>Title<input name="title" required defaultValue={editing.title} maxLength={200}/></label><div className="form-row"><label>Status<select name="status" defaultValue={editing.status}><option value="pending">Pending</option><option value="sent">Sent</option><option value="replied">Replied</option></select></label><label>Channel<select name="channel" defaultValue={editing.channel}><option value="email">Email</option><option value="slack">Slack</option><option value="teams">Teams</option></select></label></div><label>Due date<input name="dueDate" type="date" defaultValue={editing.dueDate}/></label><label>Reviewed draft<textarea name="body" rows={12} maxLength={40_000} defaultValue={editing.body}/></label>{editing.tasks.map((task)=><label className="check-label" key={task.id}><input type="checkbox" name={`task-${task.id}`} defaultChecked={task.done}/>{task.title}</label>)}<p className="help">Marking Sent or Replied records your action; this does not send anything.</p><footer className="modal-footer"><button className="button secondary" type="button" disabled={busy} onClick={()=>setEditing(undefined)}>Cancel</button><button className="button" type="submit" disabled={busy}>Save reviewed follow-up</button></footer></form></Modal>}
  </div>;
}
export function Feedback({state,onOpenLink}:{state:AppState;onOpenLink(url:string):void}){
  const [items,setItems]=useState<z.infer<typeof feedbackSchema>[]>([]);const [error,setError]=useState('');const [busy,setBusy]=useState('');
  useEffect(()=>{let alive=true;void client.request('/feedback',z.array(feedbackSchema)).then((result)=>{if(!alive)return;if(result.ok)setItems(result.value);else setError(result.error.message);});return()=>{alive=false;};},[]);
  async function status(row:z.infer<typeof feedbackSchema>,value:string){setBusy(row.id);const result=await client.request(`/feedback/${row.id}`,z.array(feedbackSchema),'PATCH',{expectedVersion:row.version,status:value});setBusy('');if(result.ok)setItems(result.value);else setError(result.error.message);}
  return<div className="settings-stack"><section className="privacy-strip"><div><strong>Product feedback backed by transcript quotes</strong><p>Generated items remain drafts until reviewed. Original quotes stay linked to their call/account; old history never substitutes for current source evidence.</p></div></section>{error&&<p className="form-error" role="alert">{error}</p>}
    {items.map((row)=><article className="panel" key={row.id}><div className="panel-heading"><div><span className="eyebrow">{state.workspace.accounts.find((account)=>account.id===row.accountId)?.name} / {row.type}</span><h3>{row.title}</h3></div><label>Review status<select value={row.status} disabled={Boolean(busy)||state.role==='viewer'} onChange={(event)=>{void status(row,event.target.value);}}><option value="draft">Draft</option><option value="reviewed">Reviewed</option><option value="linked">Linked</option><option value="resolved">Resolved</option></select></label></div><div className="panel-padding"><p className="note-text">{row.detail}</p><blockquote>{row.sourceQuote}</blockquote>{row.issueUrl&&<button className="text-button" type="button" onClick={()=>onOpenLink(row.issueUrl!)}>Open linked issue</button>}<p className="help">Transcript {row.transcriptId}</p></div></article>)}
    {!items.length&&<p className="panel-padding muted">Open a call's transcript workspace and choose Extract feedback.</p>}
  </div>;
}
