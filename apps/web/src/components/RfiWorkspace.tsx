import {useEffect,useState,type FormEvent} from 'react';
import {z} from 'zod';
import type {AppState} from '@ofe/contracts';
import {rfiStateSchema,rfiQuestionSchema,rfiProposalSchema} from '@ofe/contracts/domain';
import {client} from '../api';
import {Modal} from './Modal';
import {WorkspaceIntro} from './WorkspaceIntro';
import {Markdown} from './Markdown';

type Question=z.infer<typeof rfiQuestionSchema>;
type Proposal=z.infer<typeof rfiProposalSchema>;
async function base64(file:File){
  if(file.size>8_000_000)throw new Error('Choose a file smaller than 8 MB.');
  const bytes=new Uint8Array(await file.arrayBuffer());let binary='';
  for(let offset=0;offset<bytes.length;offset+=8192)binary+=String.fromCharCode(...bytes.subarray(offset,offset+8192));
  return btoa(binary);
}
export default function RfiWorkspace({state,onOpenLink}:{state:AppState;onOpenLink(url:string):void}){
  const [data,setData]=useState<z.infer<typeof rfiStateSchema>>({documents:[],questions:[],sources:[],proposals:[]});
  const [documentId,setDocumentId]=useState('');const [questionId,setQuestionId]=useState('');
  const [providerId,setProviderId]=useState('');const [sourceIds,setSourceIds]=useState<string[]>([]);
  const [editor,setEditor]=useState<'document'|'source'|{question?:Question}>();
  const [review,setReview]=useState<Proposal>();const [reviewText,setReviewText]=useState('');
  const [deleting,setDeleting]=useState(false);const [busy,setBusy]=useState(false);const [error,setError]=useState('');
  const [reassigning,setReassigning]=useState(false),[approvedSources,setApprovedSources]=useState<string[]>([]);
  const [itemDeletion,setItemDeletion]=useState<{kind:'question'|'source';id:string;version:number;title:string}>();
  const document=data.documents.find((row)=>row.id===documentId)??data.documents[0];
  const questions=data.questions.filter((row)=>row.documentId===document?.id);
  const question=questions.find((row)=>row.id===questionId)??questions[0];
  const sources=data.sources.filter((row)=>row.documentId===document?.id);
  const readOnly=state.role==='viewer';
  useEffect(()=>{
    let active=true;void client.request('/rfi',rfiStateSchema).then((result)=>{if(!active)return;if(result.ok)setData(result.value);else setError(result.error.message);});
    return()=>{active=false;};
  },[]);
  async function reload(){const result=await client.request('/rfi',rfiStateSchema);if(result.ok)setData(result.value);else setError(result.error.message);}
  async function save(event:FormEvent<HTMLFormElement>){
    event.preventDefault();const form=new FormData(event.currentTarget);const text=(name:string)=>String(form.get(name)??'');
    let path:string;let body:unknown;
    if(editor==='document'){path='/rfi/documents';body={title:text('title'),description:text('description'),accountId:text('accountId')||undefined};}
    else if(editor==='source'){path='/rfi/sources';body={documentId:document?.id,title:text('title'),content:text('content'),url:text('url')};}
    else{path='/rfi/questions';body={id:editor?.question?.id,expectedVersion:editor?.question?.version,documentId:document?.id,question:text('question'),category:text('category'),answer:text('answer'),status:text('status')};}
    setBusy(true);setError('');const result=await client.request(path,rfiStateSchema,'POST',body);
    setBusy(false);if(result.ok){setData(result.value);setEditor(undefined);}else setError(result.error.message);
  }
  async function upload(event:FormEvent<HTMLFormElement>){
    event.preventDefault();const form=new FormData(event.currentTarget);const file=form.get('file');
    if(!(file instanceof File)||!file.size||!document){setError('Choose a nonempty file and an RFI workspace.');return;}
    setBusy(true);setError('');
    try{
      const result=await client.request('/rfi/imports',rfiStateSchema,'POST',{documentId:document.id,mode:String(form.get('mode')),filename:file.name,base64:await base64(file)});
      if(result.ok)setData(result.value);else setError(result.error.message);
    }catch(failure){setError(failure instanceof Error?failure.message:'The selected file could not be read.');}
    finally{setBusy(false);}
  }
  async function generate(){
    if(!question||!document)return;setBusy(true);setError('');
    const result=await client.run({runId:crypto.randomUUID(),threadId:crypto.randomUUID(),providerId,accountId:document.accountId,workflow:'rfi-answer',prompt:'Answer the selected RFI question from the selected evidence only.',connectorIds:[],rfi:{documentId:document.id,questionId:question.id,sourceIds}});
    setBusy(false);await reload();if(!result.ok)setError(result.error.message);
  }
  async function apply(action:'apply'|'discard'){
    if(!review)return;setBusy(true);
    const result=await client.request(`/rfi/proposals/${review.id}/reviews`,rfiStateSchema,'POST',{expectedVersion:review.version,action,answer:reviewText});
    setBusy(false);if(result.ok){setData(result.value);setReview(undefined);}else setError(result.error.message);
  }
  async function exportDocument(format:'csv'|'markdown'){
    if(!document)return;
    const result=await client.request(`/rfi/documents/${document.id}/exports`,z.object({title:z.string(),csv:z.string(),markdown:z.string()}));
    if(result.ok)client.download(`${result.value.title.replace(/[^A-Za-z0-9 _-]/g,'').slice(0,80)||'rfi'}.${format==='csv'?'csv':'md'}`,result.value[format],format==='csv'?'text/csv':'text/markdown');
    else setError(result.error.message);
  }
  async function remove(){
    if(!document)return;setBusy(true);const result=await client.request(`/rfi/documents/${document.id}`,rfiStateSchema,'DELETE',{expectedVersion:document.version});
    setBusy(false);if(result.ok){setData(result.value);setDocumentId('');setDeleting(false);}else setError(result.error.message);
  }
  async function removeItem(){
    if(!itemDeletion)return;setBusy(true);setError('');
    const result=await client.request(`/rfi/${itemDeletion.kind==='source'?'sources':'questions'}/${itemDeletion.id}`,rfiStateSchema,'DELETE',{expectedVersion:itemDeletion.version});
    setBusy(false);if(result.ok){setData(result.value);setItemDeletion(undefined);setSourceIds(ids=>ids.filter(id=>id!==itemDeletion.id));}else setError(result.error.message);
  }
  async function reassign(event:FormEvent<HTMLFormElement>){
    event.preventDefault();if(!document)return;const form=new FormData(event.currentTarget);setBusy(true);setError('');
    const result=await client.request(`/rfi/documents/${document.id}/reassignments`,rfiStateSchema,'POST',{expectedVersion:document.version,accountId:String(form.get('accountId'))||undefined,approvedSourceIds:approvedSources,confirm:form.get('confirm')==='on'});
    setBusy(false);if(result.ok){setData(result.value);setReassigning(false);setQuestionId('');setSourceIds([]);}else setError(result.error.message);
  }
  return<div className="settings-stack">
    <WorkspaceIntro title="Evidence-backed RFI / RFP workspace"><p>Questions, sources and reviewed answers stay bound to one customer or shared product workspace. AI answers remain proposals; only exact source quotations qualify as evidence.</p></WorkspaceIntro>
    <div className="section-tools"><label>RFI workspace<select value={document?.id??''} onChange={(event)=>{setDocumentId(event.target.value);setQuestionId('');setSourceIds([]);}}><option value="">Choose a workspace</option>{data.documents.map((row)=><option key={row.id} value={row.id}>{row.title}</option>)}</select></label><button className="button" type="button" disabled={readOnly} onClick={()=>setEditor('document')}>Add RFI workspace</button></div>
    {error&&<p className="form-error" role="alert">{error}</p>}
    {document&&<>
      <div className="section-tools"><div><strong>{document.title}</strong><p className="help">{document.description} / {state.workspace.accounts.find((row)=>row.id===document.accountId)?.name??'Shared product knowledge'}</p></div><div className="inline"><button className="text-button" type="button" onClick={()=>{void exportDocument('csv');}}>Export CSV</button><button className="text-button" type="button" onClick={()=>{void exportDocument('markdown');}}>Export Markdown</button><button type="button" className="text-button" disabled={readOnly} onClick={()=>{setApprovedSources([]);setReassigning(true);}}>Review scope reassignment</button><button className="text-button" type="button" disabled={readOnly} onClick={()=>setDeleting(true)}>Delete workspace</button></div></div>
      <div className="draft-grid">
        <aside className="panel"><div className="panel-heading"><h3>Questions</h3><button className="button secondary small" type="button" disabled={readOnly} onClick={()=>setEditor({})}>Add question</button></div>
          {questions.map((row)=><button className={`draft-row ${question?.id===row.id?'selected':''}`} type="button" key={row.id} onClick={()=>setQuestionId(row.id)}><span><strong>{row.question}</strong><small>{row.category} / {row.status}</small></span></button>)}
          {!questions.length&&<p className="panel-padding muted">Add a question or import a questionnaire.</p>}
        </aside>
        <section className="panel"><div className="panel-heading"><h3>{question?.question??'Select a question'}</h3>{question&&<div className="row-actions"><button className="text-button" type="button" disabled={readOnly} onClick={()=>setEditor({question})}>Edit answer</button><button type="button" className="text-button" disabled={readOnly} onClick={()=>setItemDeletion({kind:'question',id:question.id,version:question.version,title:question.question})}>Delete question</button></div>}</div>
          <div className="panel-padding form-stack">{question&&<><span className="tag">{question.status}</span><Markdown content={question.answer||'No saved answer.'} onOpenLink={onOpenLink}/>
            <label>RFI model<select value={providerId} disabled={busy} onChange={(event)=>setProviderId(event.target.value)}><option value="">Choose a provider</option>{state.providers.map((row)=><option key={row.id} value={row.id}>{row.label} / {row.model}</option>)}</select></label>
            <fieldset className="career-evidence"><legend>Explicit answer evidence</legend>{sources.map((row)=><label className="check-label" key={row.id}><input type="checkbox" checked={sourceIds.includes(row.id)} disabled={busy} onChange={(event)=>setSourceIds(event.target.checked?[...sourceIds,row.id]:sourceIds.filter((id)=>id!==row.id))}/>{row.title}</label>)}</fieldset>
            <button className="button" type="button" disabled={busy||readOnly||!providerId||!sourceIds.length} onClick={()=>{void generate();}}>Generate cited proposal</button>
          </>}</div>
        </section>
      </div>
      {data.proposals.filter((row)=>row.documentId===document.id&&row.status==='pending').map((row)=><section className="panel panel-padding" key={row.id}><span className="eyebrow">Not a saved answer</span><Markdown content={row.answer} onOpenLink={onOpenLink}/><button className="button" type="button" disabled={readOnly} onClick={()=>{setReview(row);setReviewText(row.answer);}}>Review cited answer</button></section>)}
      <section className="panel"><div className="panel-heading"><h3>Knowledge sources</h3><button className="button secondary" type="button" disabled={readOnly} onClick={()=>setEditor('source')}>Add text evidence</button></div><div className="panel-padding">{sources.map((row)=><details key={row.id}><summary>{row.title}</summary><pre className="transcript-preview">{row.content}</pre><button type="button" className="text-button" disabled={readOnly} onClick={()=>setItemDeletion({kind:'source',id:row.id,version:row.version,title:row.title})}>Delete evidence source</button></details>)}</div></section>
      <section className="panel"><div className="panel-heading"><h3>Import questionnaire or evidence</h3></div><form className="form-stack" onSubmit={(event)=>{void upload(event);}}>
        <label>Import as<select name="mode"><option value="questions">Questions / requirements</option><option value="source">Knowledge evidence</option></select></label>
        <label>Document<input name="file" type="file" required accept=".csv,.xlsx,.txt,.md,.pdf,.docx" disabled={busy||readOnly}/></label>
        <p className="help">CSV and XLSX questions require a Question or Requirement header; optional Category and Answer columns are imported as drafts. Text/PDF/DOCX question imports use one nonempty paragraph/line per question. PDF requires selectable text, not scanned images. Limits: 8 MB, 200 PDF pages, 1,000 questions, 500 KB extracted text.</p>
        <button className="button secondary" type="submit" disabled={busy||readOnly}>{busy?'Processing...':'Import file'}</button>
      </form></section>
    </>}
    {editor&&<Modal title={editor==='document'?'Add RFI workspace':editor==='source'?'Add RFI evidence':'Edit RFI question / answer'} onClose={()=>setEditor(undefined)} busy={busy} wide>
      <form className="form-stack" onSubmit={(event)=>{void save(event);}}>{error&&<p className="form-error" role="alert">{error}</p>}
        {editor==='document'?<><label>Workspace title<input name="title" required maxLength={200}/></label><label>Customer<select name="accountId"><option value="">Shared product workspace</option>{state.workspace.accounts.map((row)=><option key={row.id} value={row.id}>{row.name}</option>)}</select></label><label>Description<textarea name="description" rows={3} maxLength={4000}/></label></>
          :editor==='source'?<><label>Evidence title<input name="title" required maxLength={200}/></label><label>Source text<textarea name="content" required rows={12} maxLength={500_000}/></label><label>Optional evidence URL<input name="url" type="url"/></label></>
            :<><label>Question / requirement<textarea name="question" required rows={3} maxLength={4000} defaultValue={editor.question?.question}/></label><label>Category<input name="category" maxLength={200} defaultValue={editor.question?.category}/></label><label>Saved answer<textarea name="answer" rows={12} maxLength={40_000} defaultValue={editor.question?.answer}/></label><label>Review status<select name="status" defaultValue={editor.question?.status??'unanswered'}><option value="unanswered">Unanswered</option><option value="draft">Draft</option><option value="reviewed">Human reviewed</option></select></label></>}
        <button className="button" type="submit" disabled={busy}>Save RFI record</button>
      </form>
    </Modal>}
    {review&&<Modal title="Review cited RFI answer" onClose={()=>setReview(undefined)} busy={busy} wide><div className="form-stack">
      {error&&<p className="form-error" role="alert">{error}</p>}<label>Reviewed answer<textarea rows={12} maxLength={40_000} value={reviewText} onChange={(event)=>setReviewText(event.target.value)}/></label>
      {review.citations.map((citation,index)=><blockquote key={`${citation.sourceId}:${index}`}><p>{citation.quote}</p><cite>{sources.find((row)=>row.id===citation.sourceId)?.title??citation.sourceId}</cite></blockquote>)}
      <footer className="modal-footer"><button className="button secondary" type="button" disabled={busy} onClick={()=>{void apply('discard');}}>Discard proposal</button><button className="button" type="button" disabled={busy} onClick={()=>{void apply('apply');}}>Apply reviewed answer</button></footer>
    </div></Modal>}
    {deleting&&document&&<Modal title="Delete RFI workspace?" onClose={()=>setDeleting(false)} busy={busy}><div className="form-stack"><p>Delete {document.title}, its questions, evidence and proposals. This does not delete the customer account.</p><button className="button danger" type="button" disabled={busy} onClick={()=>{void remove();}}>Delete RFI workspace</button></div></Modal>}
    {itemDeletion&&<Modal title="Delete questionnaire item?" onClose={()=>setItemDeletion(undefined)} busy={busy}><div className="form-stack"><p>Delete {itemDeletion.title}. Removing a cited source clears dependent reviewed answers and discards pending proposals; source-backed memory reconciles with those changes.</p>{error&&<p role="alert" className="form-error">{error}</p>}<button type="button" className="button danger" disabled={busy} onClick={()=>{void removeItem();}}>Delete this questionnaire item</button></div></Modal>}
    {reassigning&&document&&<Modal title="Review RFI source scope reassignment" onClose={()=>setReassigning(false)} busy={busy} wide><form className="form-stack" onSubmit={event=>{void reassign(event);}}>{error&&<p role="alert" className="form-error">{error}</p>}<label>Destination customer scope<select name="accountId" defaultValue={document.accountId??''}><option value="">Shared product knowledge</option>{state.workspace.accounts.map(account=><option key={account.id} value={account.id}>{account.name}</option>)}</select></label><fieldset><legend>Sources explicitly appropriate for the destination</legend>{sources.map(source=><label className="check-label" key={source.id}><input type="checkbox" checked={approvedSources.includes(source.id)} onChange={event=>setApprovedSources(event.target.checked?[...approvedSources,source.id]:approvedSources.filter(id=>id!==source.id))}/>{source.title}</label>)}</fieldset><label className="check-label"><input type="checkbox" required name="confirm"/>I approve the destination scope. Unselected sources, saved answers and proposals will be removed; question prompts remain under new source-safe identities.</label><button type="submit" className="button danger" disabled={busy}>Apply reviewed scope reassignment</button></form></Modal>}
  </div>;
}
