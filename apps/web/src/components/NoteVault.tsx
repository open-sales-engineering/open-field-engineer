import {useEffect,useState,type FormEvent} from 'react';
import {z} from 'zod';
import {documentSchema} from '@ofe/contracts/domain';
import type {AppState} from '@ofe/contracts';
import {client} from '../api';
import {Modal} from './Modal';
import {Markdown} from './Markdown';

type Document=z.infer<typeof documentSchema>;
export default function NoteVault({state,onOpenLink}:{state:AppState;onOpenLink(url:string):void}){
  const [documents,setDocuments]=useState<Document[]>([]);
  const [selectedId,setSelectedId]=useState('');
  const [editor,setEditor]=useState<{document?:Document}>();
  const [busy,setBusy]=useState(false);const [error,setError]=useState('');
  const [search,setSearch]=useState('');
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
  function download(document:Document){const url=URL.createObjectURL(new Blob([document.content],{type:'text/markdown'}));const link=window.document.createElement('a');link.href=url;link.download=document.path.split('/').at(-1)??'document.md';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
  const selected=documents.find((row)=>row.id===selectedId)??documents[0];
  return<div className="settings-stack"><section className="privacy-strip"><div><strong>Workspace Note Vault</strong><p>Markdown files live in this workspace's authorized server folder. PostgreSQL holds the saved version; external edits are synced explicitly, and conflicting versions are never silently overwritten.</p></div></section>
    <div className="section-tools"><label className="search-label"><span className="sr-only">Search vault</span><input type="search" value={search} onChange={(event)=>setSearch(event.target.value)} placeholder="Search title, path or content..."/></label><div className="inline"><button className="button secondary" type="button" disabled={busy||state.role==='viewer'} onClick={()=>{void sync();}}>Sync Markdown folder</button><button className="button" type="button" disabled={state.role==='viewer'} onClick={()=>setEditor({})}>Add Markdown document</button></div></div>
    {error&&<p className="form-error" role="alert">{error}</p>}
    <div className="draft-grid"><section className="panel draft-list">{documents.filter((row)=>`${row.title}\n${row.path}\n${row.content}`.toLowerCase().includes(search.toLowerCase())).map((row)=><button className={`draft-row ${selected?.id===row.id?'selected':''}`} key={row.id} type="button" onClick={()=>setSelectedId(row.id)}><span><strong>{row.title}</strong><small>{row.path} / {row.projection}</small></span></button>)}</section>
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
  </div>;
}
