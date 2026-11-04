import {useEffect,useMemo,useRef,useState} from 'react';
import {z} from 'zod';
import {engagementSchema,type AppState,type Engagement} from '@ofe/contracts';
import {documentSchema,transcriptSchema,nativeEditorSchema,type NativeEditor,type DesktopBridge,type DesktopContent,type DesktopFolder,type DesktopResource} from '@ofe/contracts/domain';
import {client} from '../api';

type Transcript=z.infer<typeof transcriptSchema>;
export default function NativeCallFiles({native,state,call,selected,onSaved}:{native:DesktopBridge;state:AppState;call:Engagement;selected?:Transcript;onSaved(transcripts:Transcript[],selectedId:string):void}){
  const scope=useMemo(()=>({userId:state.user.id,workspaceId:state.workspaceId}),[state.user.id,state.workspaceId]),mounted=useRef(false);
  const [folder,setFolder]=useState<DesktopFolder|null>(null),[file,setFile]=useState<DesktopContent>(),[busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState(''),[consent,setConsent]=useState(false);
  const [editor,setEditor]=useState<NativeEditor>('system');
  useEffect(()=>{mounted.current=true;void native.currentFolder(scope).then(result=>{if(!mounted.current)return;if(result.ok)setFolder(result.value);else setError(result.error.message);});return()=>{mounted.current=false;};},[native,scope]);
  const resource=(transcript:Transcript):DesktopResource=>({kind:'transcript',id:transcript.id,callId:call.id,callUpdatedAt:call.updatedAt});
  async function chooseFolder(){setBusy(true);setError('');const result=await native.selectFolder(scope);if(!mounted.current)return;if(result.ok&&result.value)setFolder(result.value);else if(!result.ok)setError(result.error.message);setBusy(false);}
  async function chooseAttachment(){
    setBusy(true);setError('');const result=await native.selectFile(scope,'transcript');if(!mounted.current)return;
    if(result.ok&&result.value){setFile(result.value);setConsent(false);setMessage('Local attachment loaded. Nothing was uploaded or relabeled; review before sharing or relinking.');}else if(!result.ok)setError(result.error.message);setBusy(false);
  }
  async function saveAttachment(){
    if(!file||!consent)return;setBusy(true);setError('');const fresh=await native.readFile(scope,file.id);if(!mounted.current)return;
    if(!fresh.ok){setError(fresh.error.message);setBusy(false);return;}if(fresh.value.contentHash!==file.contentHash){setFile(fresh.value);setConsent(false);setError('The local attachment changed. Inspect this current version and confirm again.');setBusy(false);return;}
    const result=await client.request(`/calls/${call.id}/transcripts`,z.array(transcriptSchema),'POST',{content:file.content,sourceType:'upload',sourceRef:file.name,expectedCallUpdatedAt:call.updatedAt});if(!mounted.current)return;
    if(!result.ok){setError(result.error.message);setBusy(false);return;}
    const saved=result.value.find(transcript=>transcript.contentHash===file.contentHash);if(!saved){setError('The server saved response did not identify this exact source hash. Reload the call before relinking.');setBusy(false);return;}
    const bound=await native.bindResource(scope,file.id,resource(saved));if(!mounted.current)return;onSaved(result.value,saved.id);
    if(bound.ok){setMessage('The exact local attachment is saved and linked to this call. Repeated content is deduplicated.');setConsent(false);}else setError(`The transcript is saved on the server, but its local association was not retained: ${bound.error.message}`);setBusy(false);
  }
  async function relink(){
    if(!selected||!file)return;setBusy(true);setError('');const result=await native.bindResource(scope,file.id,resource(selected));if(!mounted.current)return;
    if(result.ok)setMessage('The matching moved/reselected file is linked locally to this exact saved transcript. Its original source provenance was not changed.');else setError(result.error.message);setBusy(false);
  }
  async function openTranscript(){
    if(!selected)return;setBusy(true);setError('');const linked=await native.resourceFile(scope,resource(selected));if(!mounted.current)return;
    if(!linked.ok){setError(linked.error.message);setBusy(false);return;}if(!linked.value){setError('Choose and relink the matching local attachment first. The server cannot open a filesystem path on this desktop.');setBusy(false);return;}
    const content=await native.readFile(scope,linked.value.id);if(!mounted.current)return;if(!content.ok){setError(content.error.message);setBusy(false);return;}
    if(content.value.contentHash!==selected.contentHash){setFile(content.value);setConsent(false);setError('The linked local attachment has unsaved changes. Inspect/review this version before importing or relinking; it was not opened as the saved transcript.');setBusy(false);return;}
    const result=await native.openFile(scope,content.value.id,content.value.contentHash,editor);if(!mounted.current)return;if(!result.ok)setError(result.error.message);else setMessage('Requested the selected saved transcript local attachment in the chosen native editor.');setBusy(false);
  }
  async function openDocument(slot:'notesDocumentId'|'prepDocumentId'){
    if(!folder)return;setBusy(true);setError('');
    const current=await client.request(`/calls/${call.id}`,engagementSchema);if(!mounted.current)return;
    if(!current.ok||current.value.updatedAt!==call.updatedAt||!current.value[slot]){setError(current.ok?'The call/document link changed. Reopen this call workspace.':current.error.message);setBusy(false);return;}
    const document=await client.request(`/documents/${current.value[slot]}`,documentSchema);if(!mounted.current)return;
    if(!document.ok||document.value.accountId&&document.value.accountId!==call.accountId){setError(document.ok?'The linked document belongs to a different customer.':document.error.message);setBusy(false);return;}
    const exported=await native.exportDocument(scope,folder.id,document.value.id,document.value.version);if(!mounted.current)return;
    if(!exported.ok){setError(exported.error.message);setBusy(false);return;}
    const fresh=await client.request(`/calls/${call.id}`,engagementSchema);if(!mounted.current)return;
    if(!fresh.ok||fresh.value.updatedAt!==call.updatedAt){setError('A local copy was exported, but the original call changed. No editor was launched; inspect/relink in Note Vault.');setBusy(false);return;}
    const opened=await native.openFile(scope,exported.value.id,exported.value.contentHash,editor);if(!mounted.current)return;if(!opened.ok)setError(opened.error.message);else setMessage('The current linked document was safely mirrored and opened in the selected native editor. Review external edits in Note Vault before importing.');setBusy(false);
  }
  return<details className="panel panel-padding"><summary>Native call documents and attachment relinking</summary><div className="form-stack">
    <p className="help">The native picker grants only this signed-in user/workspace an opaque selected-file permission. Paths never become server filesystem roots. Relinking requires matching current saved content and call/customer identity; no original transcript provenance is rewritten.</p>
    {error&&<p role="alert" className="form-error">{error}</p>}{message&&<p role="status">{message}</p>}
    <button className="button secondary" type="button" disabled={busy} onClick={()=>{void chooseFolder();}}>Choose local call-document folder</button>{folder&&<p className="help">Local call-document folder: {folder.name}</p>}
    <label>Native call editor<select value={editor} disabled={busy} onChange={event=>setEditor(nativeEditorSchema.parse(event.target.value))}><option value="system">System default</option><option value="vscode">VS Code</option><option value="obsidian">Obsidian (Markdown only)</option></select></label>
    <div className="row-actions">{call.notesDocumentId&&<button className="button secondary" type="button" disabled={busy||!folder} onClick={()=>{void openDocument('notesDocumentId');}}>Open linked notes in native editor</button>}{call.prepDocumentId&&<button className="button secondary" type="button" disabled={busy||!folder} onClick={()=>{void openDocument('prepDocumentId');}}>Open linked preparation in native editor</button>}<button className="button secondary" type="button" disabled={busy} onClick={()=>{void chooseAttachment();}}>Choose or relink native transcript file</button>{selected&&<button className="button secondary" type="button" disabled={busy} onClick={()=>{void openTranscript();}}>Open saved transcript local attachment</button>}</div>
    {file&&<><p className="help">Selected attachment: {file.name} / {file.bytes} bytes / hash {file.contentHash.slice(0,16)}</p><details><summary>Inspect native attachment text</summary><pre className="transcript-preview">{file.content}</pre></details>{selected&&<button className="button secondary" type="button" disabled={busy||file.contentHash!==selected.contentHash} onClick={()=>{void relink();}}>Relink matching file to selected saved transcript</button>}
      <label className="check-label"><input type="checkbox" checked={consent} disabled={busy||state.role==='viewer'} onChange={event=>setConsent(event.target.checked)}/>I reviewed this exact local transcript and authorize attaching its text to this customer-shared call</label><button className="button" type="button" disabled={busy||!consent||!file.content||state.role==='viewer'} onClick={()=>{void saveAttachment();}}>Save reviewed native attachment</button>
    </>}
  </div></details>;
}
