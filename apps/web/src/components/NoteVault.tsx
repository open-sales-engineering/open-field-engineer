import {lazy,Suspense,useEffect,useState,type FormEvent} from 'react';
import {z} from 'zod';
import {documentSchema,scheduleSchema} from '@ofe/contracts/domain';
import {appStateSchema} from '@ofe/contracts/runtime';
import type {AppState} from '@ofe/contracts';
import {client} from '../api';
import {Modal} from './Modal';
import {WorkspaceIntro} from './WorkspaceIntro';
import {Markdown} from './Markdown';
import {nativeDesktop} from '../desktop';
const NoteIngestion=lazy(()=>import('./NoteIngestion'));
const NativeVault=lazy(()=>import('./NativeVault'));

type Document=z.infer<typeof documentSchema>;
export default function NoteVault({state,onOpenLink,onChange}:{state:AppState;onOpenLink(url:string):void;onChange(state:AppState):void}){
  const [documents,setDocuments]=useState<Document[]>([]);
  const [selectedId,setSelectedId]=useState('');
  const [editor,setEditor]=useState<{document?:Document}>();
  const [busy,setBusy]=useState(false);const [error,setError]=useState('');
  const [search,setSearch]=useState('');
  const [showArchived,setShowArchived]=useState(false),[deleting,setDeleting]=useState<Document>(),[linking,setLinking]=useState<Document>(),[background,setBackground]=useState(false);
  useEffect(()=>{let active=true;void client.request('/schedules',z.array(scheduleSchema)).then(result=>{if(!active)return;if(result.ok)setBackground(result.value.some(schedule=>schedule.id===state.workspaceId&&schedule.enabled));else setError(result.error.message);});return()=>{active=false;};},[state.workspaceId]);
  useEffect(()=>{let active=true;void client.request('/documents',z.array(documentSchema)).then((result)=>{if(!active)return;if(result.ok)setDocuments(result.value);else setError(result.error.message);});return()=>{active=false;};},[]);
  async function sync(){setBusy(true);setError('');const result=await client.request('/vault/syncs',z.array(documentSchema),'POST');setBusy(false);if(result.ok)setDocuments(result.value);else setError(result.error.message);}
  async function save(event:FormEvent<HTMLFormElement>){
    event.preventDefault();const form=new FormData(event.currentTarget);const text=(name:string)=>String(form.get(name)??'');
    setBusy(true);setError('');
    const result=await client.request('/documents',documentSchema,'POST',{
      id:editor?.document?.id,expectedVersion:editor?.document?.version,accountId:text('accountId')||undefined,
      title:text('title'),path:text('path'),content:text('content'),kind:text('kind'),
    });
    setBusy(false);
    if(result.ok){setDocuments((current)=>[result.value,...current.filter((row)=>row.id!==result.value.id)]);setSelectedId(result.value.id);setEditor(undefined);}else setError(result.error.message);
  }
  async function project(document:Document){setBusy(true);const result=await client.request(`/documents/${document.id}/projections`,documentSchema,'POST');setBusy(false);if(result.ok)setDocuments((current)=>current.map((row)=>row.id===result.value.id?result.value:row));else setError(result.error.message);}
  async function archive(document:Document){setBusy(true);const result=await client.request(`/documents/${document.id}/archive`,z.array(documentSchema),'PATCH',{expectedVersion:document.version,archived:!document.archived});setBusy(false);if(result.ok)setDocuments(result.value);else setError(result.error.message);}
  async function remove(){if(!deleting)return;setBusy(true);const result=await client.request(`/documents/${deleting.id}`,z.array(documentSchema),'DELETE',{expectedVersion:deleting.version,confirm:true});setBusy(false);if(result.ok){setDocuments(result.value);setDeleting(undefined);const current=await client.load();if(current.ok)onChange(current.value);else setError(current.error.message);}else setError(result.error.message);}
  async function attach(event:FormEvent<HTMLFormElement>){
    event.preventDefault();if(!linking)return;const form=new FormData(event.currentTarget),call=state.workspace.engagements.find(call=>call.id===String(form.get('callId')));
    if(!call){setError('Choose a current call before relinking.');return;}setBusy(true);
    const result=await client.request(`/documents/${linking.id}/call-links`,appStateSchema,'POST',{expectedVersion:linking.version,callId:call.id,expectedCallUpdatedAt:call.updatedAt,kind:form.get('kind'),action:form.get('action')});
    setBusy(false);if(result.ok){onChange(result.value);setLinking(undefined);}else setError(result.error.message);
  }
  async function toggleBackground(){setBusy(true);const result=await client.request('/vault/background-sync',z.array(scheduleSchema),'POST',{enabled:!background});setBusy(false);if(result.ok)setBackground(result.value.some(schedule=>schedule.id===state.workspaceId&&schedule.enabled));else setError(result.error.message);}
  function download(document:Document){const url=URL.createObjectURL(new Blob([document.content],{type:'text/markdown'}));const link=window.document.createElement('a');link.href=url;link.download=document.path.split('/').at(-1)??'document.md';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
  const visible=documents.filter(document=>showArchived||!document.archived);
  const selected=visible.find((row)=>row.id===selectedId)??visible[0];
  const native=nativeDesktop();
  return<div className="settings-stack"><WorkspaceIntro title="Workspace Note Vault"><p>Markdown files live in this workspace's authorized server folder. PostgreSQL holds the saved version; external edits are synced explicitly, and conflicting versions are never silently overwritten.</p></WorkspaceIntro>
    <div className="section-tools"><label className="search-label"><span className="sr-only">Search vault</span><input type="search" value={search} onChange={(event)=>setSearch(event.target.value)} placeholder="Search title, path or content..."/></label><div className="inline"><button className="button secondary" type="button" disabled={busy||state.role==='viewer'} onClick={()=>{void sync();}}>Sync Markdown folder</button><button className="button" type="button" disabled={state.role==='viewer'} onClick={()=>setEditor({})}>Add Markdown document</button></div></div>
    {error&&<p className="form-error" role="alert">{error}</p>}
    {native&&<Suspense fallback={<p role="status">Loading native Markdown controls...</p>}><NativeVault key={`${state.workspaceId}:${selected?.id??'new'}:${selected?.version??0}`} native={native} state={state} selected={selected} onSaved={(document,warning)=>{setDocuments(current=>[document,...current.filter(item=>item.id!==document.id)]);setSelectedId(document.id);setError(warning??'');}}/></Suspense>}
    <Suspense fallback={<p role="status">Loading source-note ingestion...</p>}><NoteIngestion key={state.workspaceId} state={state} selected={selected} onChange={onChange}/></Suspense>
    <div className="section-tools"><label className="check-label"><input type="checkbox" checked={showArchived} onChange={event=>setShowArchived(event.target.checked)}/>Include archived notes</label><button type="button" className="button secondary" disabled={busy||state.role==='viewer'} onClick={()=>{void toggleBackground();}}>{background?'Pause background vault scan':'Enable background vault scan'}</button>{selected&&<div className="row-actions"><button type="button" className="text-button" disabled={busy||state.role==='viewer'} onClick={()=>{void archive(selected);}}>{selected.archived?'Restore archived note':'Archive processed note'}</button><button type="button" className="text-button" disabled={busy||state.role==='viewer'} onClick={()=>setLinking(selected)}>Manage call document links</button><button type="button" className="text-button" disabled={busy||state.role==='viewer'} onClick={()=>setDeleting(selected)}>Delete saved document</button></div>}</div>
    <div className="draft-grid"><section className="panel draft-list">{visible.filter((row)=>`${row.title}\n${row.path}\n${row.content}`.toLowerCase().includes(search.toLowerCase())).map((row)=><button className={`draft-row ${selected?.id===row.id?'selected':''}`} key={row.id} type="button" onClick={()=>setSelectedId(row.id)}><span><strong>{row.title}</strong><small>{row.path} / {row.projection}{row.archived?' / Archived':''}</small></span></button>)}</section>
      <article className="panel">{selected?<><div className="panel-heading"><div><span className="eyebrow">{selected.path}</span><h3>{selected.title}</h3></div><div className="inline"><button className="text-button" type="button" disabled={state.role==='viewer'} onClick={()=>setEditor({document:selected})}>Edit</button><button className="text-button" type="button" onClick={()=>download(selected)}>Export Markdown</button></div></div><div className="panel-padding"><Markdown content={selected.content} onOpenLink={onOpenLink}/>{selected.projection!=='ready'&&<div className="form-error"><p>Projection: {selected.projection}. Saved content was preserved. Resolve external edits before replacing a conflicting file.</p><button className="button secondary" type="button" disabled={busy||state.role==='viewer'} onClick={()=>{void project(selected);}}>Retry safe projection</button></div>}</div></>:<p className="panel-padding muted">Add a Markdown document or sync files from the server workspace vault.</p>}</article>
    </div>
    {editor&&<Modal title={editor.document?'Edit vault document':'Add vault document'} onClose={()=>setEditor(undefined)} busy={busy} wide><form className="form-stack" onSubmit={(event)=>{void save(event);}}>
      {error&&<p className="form-error" role="alert">{error}</p>}
      <label>Document title<input name="title" required maxLength={200} defaultValue={editor.document?.title}/></label>
      <label>Relative Markdown path<input name="path" required defaultValue={editor.document?.path} readOnly={Boolean(editor.document)} placeholder="knowledge/product-notes.md"/></label>
      <div className="form-row"><label>Account<select name="accountId" defaultValue={editor.document?.accountId??''}><option value="">Shared workspace knowledge</option>{state.workspace.accounts.map((row)=><option key={row.id} value={row.id}>{row.name}</option>)}</select></label><label>Document type<select name="kind" defaultValue={editor.document?.kind??'knowledge'}><option value="knowledge">Knowledge</option><option value="call-notes">Call notes</option><option value="call-prep">Call preparation</option><option value="report">Report</option></select></label></div>
      <label>Markdown content<textarea name="content" rows={18} maxLength={500_000} defaultValue={editor.document?.content}/></label>
      <footer className="modal-footer"><button className="button secondary" type="button" disabled={busy} onClick={()=>setEditor(undefined)}>Cancel</button><button className="button" type="submit" disabled={busy}>Save and project Markdown</button></footer>
    </form></Modal>}
    {deleting&&<Modal title="Delete saved vault document?" onClose={()=>setDeleting(undefined)} busy={busy}><div className="form-stack"><p>Delete {deleting.title} from saved workspace knowledge and clear its call-note/preparation links. The server Markdown file is retained and tombstoned, so ordinary sync cannot silently re-import it.</p>{error&&<p role="alert" className="form-error">{error}</p>}<button type="button" className="button danger" disabled={busy} onClick={()=>{void remove();}}>Delete and suppress document</button></div></Modal>}
    {linking&&<Modal title="Manage call document links" onClose={()=>setLinking(undefined)} busy={busy}><form className="form-stack" onSubmit={event=>{void attach(event);}}>{error&&<p role="alert" className="form-error">{error}</p>}<label>Call<select name="callId" required><option value="">Choose a same-customer call</option>{state.workspace.engagements.filter(call=>!linking.accountId||call.accountId===linking.accountId).map(call=><option key={call.id} value={call.id}>{call.title} / {call.date}</option>)}</select></label><label>Document slot<select name="kind"><option value="notes">Call notes</option><option value="preparation">Call preparation</option></select></label><label>Link action<select name="action"><option value="attach">Attach / relink this document</option><option value="detach">Detach this document from the selected slot</option></select></label><p className="help">Notes and preparation remain separate. Source/customer versions are rechecked before mutation.</p><button type="submit" className="button" disabled={busy}>Apply reviewed document link</button></form></Modal>}
  </div>;
}
