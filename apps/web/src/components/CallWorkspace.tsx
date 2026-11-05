import {lazy,Suspense,useEffect,useState,type ChangeEvent} from 'react';
import {z} from 'zod';
import type {AppState,Engagement} from '@ofe/contracts';
import {transcriptSchema} from '@ofe/contracts/domain';
import {appStateSchema} from '@ofe/contracts/runtime';
import {client} from '../api';
import {Modal} from './Modal';
import {generationRequest,initialGenerationChoice} from '../generation';
import {nativeDesktop} from '../desktop';
const NativeWorkflows=lazy(()=>import('./NativeWorkflows'));
const GongWorkspace=lazy(()=>import('./GongWorkspace'));
const GenerationSources=lazy(()=>import('./GenerationSources'));
const NativeCallFiles=lazy(()=>import('./NativeCallFiles'));

export function CallWorkspace({call,state,onChange,onClose,onDemos}:{call:Engagement;state:AppState;onChange(state:AppState):void;onClose():void;onDemos():void}){
  const [transcripts,setTranscripts]=useState<z.infer<typeof transcriptSchema>[]>([]);
  const [selectedId,setSelectedId]=useState('');
  const [content,setContent]=useState('');
  const [providerId,setProviderId]=useState('');
  const [generation,setGeneration]=useState(initialGenerationChoice);
  const [saving,setSaving]=useState(false);
  const [running,setRunning]=useState(false);
  const [error,setError]=useState('');
  const [message,setMessage]=useState('');
  useEffect(()=>{
    let active=true;void client.request(`/calls/${call.id}/transcripts`,z.array(transcriptSchema)).then((result)=>{if(!active)return;if(result.ok){setTranscripts(result.value);setSelectedId(result.value[0]?.id??'');}else setError(result.error.message);});
    return()=>{active=false;};
  },[call.id]);
  async function save(){
    setSaving(true);setError('');
    const result=await client.request(`/calls/${call.id}/transcripts`,z.array(transcriptSchema),'POST',{content,sourceType:'manual'});
    setSaving(false);if(result.ok){setTranscripts(result.value);setSelectedId(result.value[0]?.id??'');setContent('');setMessage('Transcript saved. Repeated content is deduplicated.');}else setError(result.error.message);
  }
  async function scaffold(){
    setSaving(true);setError('');const result=await client.request(`/calls/${call.id}/note-scaffolds`,appStateSchema,'POST',{expectedCallUpdatedAt:call.updatedAt,confirm:true});setSaving(false);
    if(result.ok){onChange(result.value);setMessage('Your rendered note scaffold is saved, projected and linked. Edit it in Note Vault; untouched scaffolds are never treated as customer evidence.');}else setError(result.error.message);
  }
  async function upload(event:ChangeEvent<HTMLInputElement>){
    const file=event.target.files?.[0];if(!file)return;
    if(file.size>1_000_000){setError('Transcript uploads are limited to 1 MB.');return;}
    try{const value=await file.text();if(value.length>250_000){setError('Transcript content exceeds 250,000 characters.');return;}setContent(value);setMessage(`Loaded ${file.name} locally. Save explicitly to upload it to your workspace.`);}
    catch{setError('The selected transcript could not be read.');}
  }
  async function generate(workflow:'call-prep'|'followup-extract'|'feedback-extract'){
    const sources=workflow==='call-prep'?generationRequest(generation):{ok:true as const,value:undefined};if(!sources.ok){setError(sources.error.message);return;}
    setRunning(true);setError('');setMessage('Server-owned task started. You can close this panel; the task continues.');
    const result=await client.run({
      runId:crypto.randomUUID(),threadId:crypto.randomUUID(),providerId,accountId:call.accountId,
      prompt:workflow==='call-prep'?'Prepare this customer call from saved CRM context and call evidence.':workflow==='followup-extract'?'Extract concrete follow-ups and checklists from the selected transcript.':'Extract evidence-backed product feedback from this transcript.',
      connectorIds:[],workflow,call:{callId:call.id,transcriptId:selectedId||undefined},generationSources:sources.value,
    });
    setRunning(false);if(result.ok){onChange(result.value);setMessage(workflow==='call-prep'?'Briefing saved in Note Vault and linked to this call.':workflow==='followup-extract'?'Source-quoted drafts are available in Follow-ups.':'Source-quoted drafts are available in Product feedback.');}else setError(result.error.message);
  }
  const selected=transcripts.find((row)=>row.id===selectedId);
  const native=nativeDesktop();
  return<Modal title={`Call workspace: ${call.title}`} onClose={onClose} busy={saving} wide>
    <div className="form-stack">
      {error&&<p className="form-error" role="alert">{error}</p>}{message&&<p className="help" role="status">{message}</p>}
      <p className="help">Transcripts are bound to this call and account. Extraction is tool-free and requires exact quotes from the selected transcript. Preparation may separately gather explicitly selected external evidence before tool-free drafting. No email or message is sent.</p>
      <div className="section-tools"><p className="help">Call state: {call.status??'completed'} / {call.date||'Not scheduled'}</p><button className="button secondary" type="button" disabled={saving} onClick={onDemos}>Manage linked demos</button></div>
      {!call.notesDocumentId&&<div className="section-tools"><p className="help">Use your personal Markdown template from AI customization to create customer-shared notes for this call.</p><button className="button secondary" type="button" disabled={saving||state.role==='viewer'} onClick={()=>{void scaffold();}}>Create call-note scaffold</button></div>}
      <label>Saved transcript<select value={selectedId} onChange={(event)=>setSelectedId(event.target.value)}><option value="">No transcript selected</option>{transcripts.map((row)=><option key={row.id} value={row.id}>{row.sourceType} / {new Date(row.createdAt).toLocaleString()} / {row.content.length} characters</option>)}</select></label>
      {selected&&<details><summary>Inspect original transcript</summary><pre className="transcript-preview">{selected.content}</pre></details>}
      {native&&<Suspense fallback={<p role="status">Loading native call files...</p>}><NativeCallFiles key={`${call.id}:${call.updatedAt}`} native={native} state={state} call={call} selected={selected} onSaved={(values,id)=>{setTranscripts(values);setSelectedId(id);}}/></Suspense>}
      <details><summary>Add or upload a transcript</summary><div className="form-stack"><label>Transcript file<input type="file" accept=".txt,.md,.vtt,.srt" onChange={(event)=>{void upload(event);}}/></label><label>Verbatim transcript<textarea rows={10} value={content} maxLength={250_000} onChange={(event)=>setContent(event.target.value)}/></label><button className="button secondary" type="button" disabled={saving||!content.trim()} onClick={()=>{void save();}}>Save transcript</button></div></details>
      <label>Model provider<select value={providerId} onChange={(event)=>setProviderId(event.target.value)} disabled={running}><option value="">Choose a provider</option>{state.providers.map((row)=><option key={row.id} value={row.id}>{row.label} / {row.model}</option>)}</select></label>
      <Suspense fallback={<p role="status">Loading drafting evidence controls...</p>}><GenerationSources key={call.accountId} accountId={call.accountId} value={generation} onChange={setGeneration} disabled={running||state.role==='viewer'}/></Suspense>
      <div className="detail-footer"><button className="button" type="button" disabled={running||!providerId||state.role==='viewer'} onClick={()=>{void generate('call-prep');}}>Prepare call from CRM + history</button><button className="button secondary" type="button" disabled={running||!providerId||!selectedId||state.role==='viewer'} onClick={()=>{void generate('followup-extract');}}>Extract follow-ups</button><button className="button secondary" type="button" disabled={running||!providerId||!selectedId||state.role==='viewer'} onClick={()=>{void generate('feedback-extract');}}>Extract feedback</button></div>
      {(call.notesDocumentId||call.prepDocumentId)&&<p className="help">Linked documents: {call.notesDocumentId?`Notes ${call.notesDocumentId}`:''} {call.prepDocumentId?`Prep ${call.prepDocumentId}`:''}. Open Note Vault to inspect or export them.</p>}
      <details><summary>Native commercial/participant-qualified transcript recovery</summary><Suspense fallback={<p role="status">Loading native recorded-call recovery...</p>}><GongWorkspace key={call.id} state={state} call={call} onChange={onChange} onTranscriptsChanged={()=>{void client.request(`/calls/${call.id}/transcripts`,z.array(transcriptSchema)).then(result=>{if(result.ok){setTranscripts(result.value);setSelectedId(result.value[0]?.id??'');}else setError(result.error.message);});}}/></Suspense></details>
      {call.notesDocumentId&&<details><summary>Publish reviewed notes to the verified account-plan issue</summary><Suspense fallback={<p role="status">Loading native publication...</p>}><NativeWorkflows state={state} onChange={onChange} accountId={call.accountId} callId={call.id}/></Suspense></details>}
    </div>
  </Modal>;
}
