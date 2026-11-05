import {useEffect,useMemo,useRef,useState} from 'react';
import type {AppState} from '@ofe/contracts';
import {documentSchema,nativeEditorSchema,type NativeEditor,type DesktopBridge,type DesktopFolder,type DesktopFile,type DesktopContent} from '@ofe/contracts/domain';
import type {z} from 'zod';
import {client} from '../api';

type Document=z.infer<typeof documentSchema>;
export default function NativeVault({native,state,selected,onSaved}:{native:DesktopBridge;state:AppState;selected?:Document;onSaved(document:Document,warning?:string):void}){
  const scope=useMemo(()=>({userId:state.user.id,workspaceId:state.workspaceId}),[state.user.id,state.workspaceId]),mounted=useRef(false);
  const [folder,setFolder]=useState<DesktopFolder|null>(null),[files,setFiles]=useState<DesktopFile[]>([]),[file,setFile]=useState<DesktopContent>(),[busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('');
  const [title,setTitle]=useState(''),[path,setPath]=useState(''),[accountId,setAccountId]=useState(selected?.accountId??''),[replace,setReplace]=useState(false),[consent,setConsent]=useState(false),[keepBoth,setKeepBoth]=useState(false);
  const [editor,setEditor]=useState<NativeEditor>('system');
  useEffect(()=>{
    mounted.current=true;void(async()=>{const result=await native.currentFolder(scope);if(!mounted.current)return;if(!result.ok){setError(result.error.message);return;}setFolder(result.value);if(result.value){const inventory=await native.listFiles(scope,result.value.id);if(!mounted.current)return;if(inventory.ok)setFiles(inventory.value);else setError(inventory.error.message);}})();
    return()=>{mounted.current=false;};
  },[native,scope]);
  function preview(value:DesktopContent){
    setFile(value);setConsent(false);setTitle(value.name.replace(/\.md$/i,'').slice(0,200));
    const name=value.name.replace(/[^A-Za-z0-9._ -]/g,'-').replace(/^[^A-Za-z0-9]+/,'').slice(0,160).replace(/\.md$/i,'')||'selected-note';setPath(`desktop-imports/${name}.md`);
  }
  async function chooseFolder(){
    setBusy(true);setError('');const result=await native.selectFolder(scope);if(!mounted.current)return;
    if(result.ok&&result.value){setFolder(result.value);const inventory=await native.listFiles(scope,result.value.id);if(!mounted.current)return;if(inventory.ok)setFiles(inventory.value);else setError(inventory.error.message);}else if(!result.ok)setError(result.error.message);setBusy(false);
  }
  async function chooseFile(id?:string){
    setBusy(true);setError('');const result=id?await native.readFile(scope,id):await native.selectFile(scope,'markdown');if(!mounted.current)return;
    if(result.ok&&result.value)preview(result.value);else if(!result.ok)setError(result.error.message);setBusy(false);
  }
  async function importFile(){
    if(!file||!consent)return;setBusy(true);setError('');setMessage('');
    const fresh=await native.readFile(scope,file.id);if(!mounted.current)return;
    if(!fresh.ok){setError(fresh.error.message);setBusy(false);return;}
    if(fresh.value.contentHash!==file.contentHash){preview(fresh.value);setError('The local file changed. Inspect this current version and confirm sharing again.');setBusy(false);return;}
    const result=await client.request('/documents',documentSchema,'POST',replace&&selected?{id:selected.id,expectedVersion:selected.version,accountId:selected.accountId,title:selected.title,path:selected.path,kind:selected.kind,content:file.content}:{title,path,accountId:accountId||undefined,kind:'knowledge',content:file.content});
    if(!mounted.current)return;
    if(!result.ok){setError(result.error.message);setBusy(false);return;}
    const bound=await native.bindResource(scope,file.id,{kind:'document',id:result.value.id,version:result.value.version});if(!mounted.current)return;
    setBusy(false);onSaved(result.value,bound.ok?undefined:`The document is saved on the server, but its local association was not retained: ${bound.error.message}`);
  }
  async function exportFile(){
    if(!selected||!folder)return;setBusy(true);setError('');const result=await native.exportDocument(scope,folder.id,selected.id,selected.version,keepBoth);if(!mounted.current)return;
    if(result.ok){preview(result.value);setMessage('Current server content was exported and linked. Existing local edits were never overwritten.');}else setError(result.error.message);setBusy(false);
  }
  async function relink(){
    if(!file||!selected)return;setBusy(true);setError('');const result=await native.bindResource(scope,file.id,{kind:'document',id:selected.id,version:selected.version});if(!mounted.current)return;
    if(result.ok)setMessage('This matching selected local file is now linked to the exact current server document. No server content was changed.');else setError(result.error.message);setBusy(false);
  }
  async function openEditor(){
    if(!file)return;setBusy(true);setError('');const result=await native.openFile(scope,file.id,file.contentHash,editor);if(!mounted.current)return;if(!result.ok)setError(result.error.message);else setMessage('Requested the explicitly selected local file in the chosen native editor. Re-read and review external changes before importing.');setBusy(false);
  }
  return<details className="panel panel-padding"><summary>Native local Markdown folder and editor</summary><div className="form-stack">
    <p className="help">This folder is on the desktop client, not the server. Only opaque, authenticated owner/workspace-bound handles cross the native bridge. Importing shares the reviewed text with this workspace; choosing a folder alone never uploads it. Select again after restarting or signing out.</p>
    {error&&<p role="alert" className="form-error">{error}</p>}{message&&<p role="status">{message}</p>}
    <div className="row-actions"><button type="button" className="button secondary" disabled={busy} onClick={()=>{void chooseFolder();}}>Choose local Markdown folder</button><button type="button" className="button secondary" disabled={busy} onClick={()=>{void chooseFile();}}>Choose local Markdown file</button></div>
    <label>Native note editor<select value={editor} disabled={busy} onChange={event=>setEditor(nativeEditorSchema.parse(event.target.value))}><option value="system">System default</option><option value="vscode">VS Code</option><option value="obsidian">Obsidian (existing containing vault)</option></select><span className="help">Specialized choices use only fixed native open-file URI formats. No executable, argument list or arbitrary URL can be supplied.</span></label>
    {folder&&<p className="help">Selected local folder: {folder.name}. Inventory is metadata only, limited to 200 Markdown files and 2,000 entries. Hidden and linked directories are not imported.</p>}
    {files.length>0&&<label>Local Markdown inventory<select value={file&&files.some(entry=>entry.id===file.id)?file.id:''} disabled={busy} onChange={event=>{if(event.target.value)void chooseFile(event.target.value);}}><option value="">Choose one file to inspect</option>{files.map(entry=><option key={entry.id} value={entry.id}>{entry.relativePath} / {entry.bytes} bytes</option>)}</select></label>}
    {selected&&folder&&<><label className="check-label"><input type="checkbox" checked={keepBoth} disabled={busy} onChange={event=>setKeepBoth(event.target.checked)}/>If local content differs, explicitly export a separate versioned server copy and preserve both files</label><button type="button" className="button secondary" disabled={busy} onClick={()=>{void exportFile();}}>Export selected server document to local folder</button></>}
    {file&&<><p className="help">Reviewed local source: {file.name} / {file.bytes} bytes / hash {file.contentHash.slice(0,16)}. Absolute paths are not returned or sent to the server.</p><details><summary>Inspect selected local Markdown</summary><pre className="transcript-preview">{file.content}</pre></details><div className="row-actions"><button type="button" className="button secondary" disabled={busy} onClick={()=>{void openEditor();}}>Open selected local file in native editor</button><button type="button" className="button secondary" disabled={busy} onClick={()=>{void chooseFile(file.id);}}>Re-read selected local file</button>{selected&&<button type="button" className="button secondary" disabled={busy||file.contentHash!==selected.contentHash} onClick={()=>{void relink();}}>Relink matching local file to saved document</button>}</div>
      <label>Native import target<select value={replace?'replace':'new'} disabled={busy||state.role==='viewer'} onChange={event=>{setReplace(event.target.value==='replace');setConsent(false);}}><option value="new">Create a new server document</option>{selected&&<option value="replace">Replace only the selected document: {selected.title} / version {selected.version}</option>}</select></label>
      {!replace&&<><label>Native import title<input required maxLength={200} value={title} disabled={busy} onChange={event=>{setTitle(event.target.value);setConsent(false);}}/></label><label>Native import server-relative path<input required value={path} maxLength={300} disabled={busy} onChange={event=>{setPath(event.target.value);setConsent(false);}}/></label><label>Native import customer scope<select value={accountId} disabled={busy} onChange={event=>{setAccountId(event.target.value);setConsent(false);}}><option value="">Shared workspace knowledge</option>{state.workspace.accounts.map(account=><option key={account.id} value={account.id}>{account.name}</option>)}</select></label></>}
      <label className="check-label"><input type="checkbox" checked={consent} disabled={busy||state.role==='viewer'} onChange={event=>setConsent(event.target.checked)}/>I reviewed this exact local text and authorize sharing it with this workspace in the displayed document/customer scope</label><button type="button" className="button" disabled={busy||!consent||state.role==='viewer'||!replace&&(!title.trim()||!path)} onClick={()=>{void importFile();}}>Import reviewed local Markdown</button>
    </>}
  </div></details>;
}
