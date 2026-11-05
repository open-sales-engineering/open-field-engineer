import {useState,type FormEvent} from 'react';
import type {AppState,CatalogRecord} from '@ofe/contracts';
import {topicDataSchema} from '@ofe/contracts/domain';
import {appStateSchema} from '@ofe/contracts/runtime';
import {client} from '../api';
import {Modal} from './Modal';
import {managedTopics} from './TopicPicker';

export function CompanyTopics({state,onChange}:{state:AppState;onChange(state:AppState):void}){
  const topics=managedTopics(state.catalog),canManage=state.role==='owner'||state.role==='admin';
  const [editing,setEditing]=useState<{record?:CatalogRecord}>(),[busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('');
  async function mutate(path:string,body:unknown,message:string,focusId?:string){
    setBusy(true);setError('');setMessage('');
    const result=await client.request(path,appStateSchema,'POST',body);setBusy(false);
    if(result.ok){
      onChange(result.value);setEditing(undefined);setMessage(message);
      if(focusId)requestAnimationFrame(()=>document.getElementById(`company-topic-${focusId}`)?.focus());
    }else setError(result.error.message);
  }
  async function save(event:FormEvent<HTMLFormElement>){
    event.preventDefault();const form=new FormData(event.currentTarget),record=editing?.record;
    const data=topicDataSchema.safeParse({...record?.data,name:form.get('name'),description:form.get('description')});
    if(!data.success){setError(data.error.issues.map(issue=>issue.message).join(' '));return;}
    await mutate('/catalog/records',{kind:'topic',id:record?.id,expectedVersion:record?.version,data:data.data},'Call topic saved.');
  }
  async function move(index:number,direction:number){
    const next=[...topics],target=index+direction;
    const row=next[index],other=next[target];if(!row||!other)return;
    next[index]=other;next[target]=row;
    await mutate('/catalog/topics/order',{topics:next.map(row=>({id:row.id,expectedVersion:row.version}))},'Call topic order saved.',row.id);
  }
  return<section className="panel" aria-labelledby="company-topics-heading">
    <div className="panel-heading company-heading"><div><h3 id="company-topics-heading">Call topics</h3><p className="help">Shared classification, separate from call type. Rename or retire without rewriting historical calls.</p></div><button type="button" className="button secondary" disabled={!canManage||busy} onClick={()=>{setError('');setEditing({});}}>Add call topic</button></div>
    <div className="settings-content">
      {message&&<p role="status">{message}</p>}{error&&!editing&&<p role="alert" className="form-error">{error}</p>}
      {!topics.length&&<p className="settings-empty">No call topics configured. Owners and admins can add topics for this workspace.</p>}
      <ol className="company-topics">{topics.map((row,index)=><li className="career-row" id={`company-topic-${row.id}`} tabIndex={-1} key={row.id}><div><strong>{row.data.name}</strong>{row.data.retired&&<span className="tag warning">Retired</span>}<p className="help">{row.data.description||'No description recorded.'}</p></div><div className="row-actions">
        <button type="button" className="text-button" disabled={!canManage||busy||index===0} aria-label={`Move ${row.data.name} up`} onClick={()=>{void move(index,-1);}}>Move up</button>
        <button type="button" className="text-button" disabled={!canManage||busy||index===topics.length-1} aria-label={`Move ${row.data.name} down`} onClick={()=>{void move(index,1);}}>Move down</button>
        <button type="button" className="text-button" disabled={!canManage||busy} aria-label={`Edit topic ${row.data.name}`} onClick={()=>{setError('');setEditing({record:row});}}>Edit</button>
        <button type="button" className="text-button" disabled={!canManage||busy} aria-label={`${row.data.retired?'Restore':'Retire'} topic ${row.data.name}`} onClick={()=>{void mutate('/catalog/records',{id:row.id,kind:'topic',expectedVersion:row.version,data:{...row.data,retired:!row.data.retired}},row.data.retired?'Call topic restored.':'Call topic retired. Historical assignments are unchanged.');}}>{row.data.retired?'Restore':'Retire'}</button>
      </div></li>)}</ol>
    </div>
    {editing&&<Modal title={editing.record?'Edit call topic':'Add call topic'} onClose={()=>setEditing(undefined)} busy={busy}><form className="form-stack" onSubmit={event=>{void save(event);}}>
      {error&&<p role="alert" className="form-error">{error}</p>}
      <label>Topic name<input name="name" required maxLength={200} defaultValue={String(editing.record?.data.name??'')} disabled={busy}/></label>
      <label>Topic description<textarea name="description" rows={3} maxLength={4000} defaultValue={String(editing.record?.data.description??'')} disabled={busy}/></label>
      <p className="help">A new name applies to future assignments. Existing calls keep their recorded labels.</p>
      <footer className="modal-footer"><button type="button" className="button secondary" disabled={busy} onClick={()=>setEditing(undefined)}>Cancel</button><button type="submit" className="button" disabled={busy}>{busy?'Saving...':'Save call topic'}</button></footer>
    </form></Modal>}
  </section>;
}
