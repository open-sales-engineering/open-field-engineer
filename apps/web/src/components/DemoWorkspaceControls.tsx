import {useEffect,useState} from 'react';
import {FlaskConical,RotateCcw} from 'lucide-react';
import {demoDatasetVersion,type AppState,type AuthSession} from '@ofe/contracts';
import {client} from '../api';
import {Modal} from './Modal';

export function DemoWorkspaceControls({state,hasDemo,disabled=false,onOpened,compact=false}:{
  state:AppState;hasDemo:boolean;disabled?:boolean;compact?:boolean;
  onOpened(session:AuthSession,workspaceId:string,warning?:string):Promise<void>;
}){
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const [reset,setReset]=useState<{id:string;generation:number}>(),[confirmed,setConfirmed]=useState(false);
  const [needsReload,setNeedsReload]=useState(false);
  useEffect(()=>{
    if(!state.demo)return;
    const changed=(event:Event)=>{
      if(event instanceof CustomEvent&&event.detail===state.workspaceId){
        setNeedsReload(true);setError('The demo data changed. Reload the demo workspace before continuing.');
      }
    };
    window.addEventListener('ofe:demo-reset',changed);
    return()=>window.removeEventListener('ofe:demo-reset',changed);
  },[state.demo,state.workspaceId]);
  async function open(){
    setBusy(true);setError('');
    const result=await client.createDemoWorkspace();
    if(result.ok){
      history.replaceState(null,'','?view=overview');
      await onOpened(result.value.session,result.value.workspaceId,result.value.warning);
    }else setError(result.error.message);
    setBusy(false);
  }
  async function replace(){
    if(!reset||!confirmed)return;
    setBusy(true);setError('');setNeedsReload(false);
    const result=await client.resetDemoWorkspace(reset.id,reset.generation);
    if(result.ok){
      history.replaceState(null,'','?view=overview');
      await onOpened(result.value.session,result.value.workspaceId,result.value.warning);
    }else{
      setError(result.error.message);
      setNeedsReload(['OFE_DEMO_STALE','OFE_DEMO_CHANGED','OFE_CONTEXT_CHANGED','OFE_NETWORK'].includes(result.error.code));
    }
    setBusy(false);
  }
  async function reload(){
    setBusy(true);setError('');
    const result=await client.getSession();
    if(result.ok)await onOpened(result.value,state.workspaceId);
    else setError(result.error.message);
    setBusy(false);
  }
  return <section id="settings-demo" tabIndex={-1} className={`demo-workspace-bar${state.demo?' demo-workspace-active':''}${compact?' demo-workspace-compact':''}`} aria-label="Demo workspace">
    <FlaskConical size={18} aria-hidden="true"/>
    <div className="demo-workspace-copy">
      <strong>{state.demo?'Fictional data':'Prefer to explore first?'}</strong>
      <p>{state.demo?'Live models, integrations and automation are disabled.':'Try connected fictional accounts and workflows in a separate workspace. Your regular data stays unchanged.'}</p>
      {state.demo&&!compact&&<p className="help">{state.workspace.accounts.length} fictional companies / {state.workspace.engagements.length} calls / {state.jobs.length} recorded tasks</p>}
      {state.demo&&state.demo.datasetVersion<demoDatasetVersion&&<p className="warning-text">New demo samples are available. Reset to refresh them; existing edits are never replaced automatically.</p>}
      {error&&!reset&&<p role="alert" className="form-error">{error}</p>}
    </div>
    {state.demo?needsReload?<button type="button" className="button secondary small" disabled={busy} onClick={()=>{void reload();}}>Reload demo workspace</button>
      :<button type="button" className="button secondary small" aria-label="Reset demo workspace" title="Reset demo workspace" disabled={disabled||busy} onClick={()=>{setError('');setNeedsReload(false);setConfirmed(false);setReset({id:state.workspaceId,generation:state.demo!.generation});}}><RotateCcw size={16} aria-hidden="true"/><span className="demo-reset-label">Reset demo workspace</span></button>
      :<button type="button" className="button secondary small" disabled={disabled||busy} onClick={()=>{void open();}}>{busy?'Opening demo...':hasDemo?'Open demo workspace':'Create demo workspace'}</button>}
    {reset&&<Modal title="Reset demo workspace?" busy={busy} onClose={()=>{setReset(undefined);setError('');}}>
      <div className="form-stack">
        <p>Replace all records and files in this demo workspace with fresh fictional samples. Any demo edits will be lost. Regular workspaces, your account and real credentials stay unchanged.</p>
        <label className="check-label"><input type="checkbox" checked={confirmed} disabled={busy} onChange={event=>setConfirmed(event.target.checked)}/>I understand demo edits will be discarded</label>
        {error&&<p role="alert" className="form-error">{error}</p>}
        <footer className="modal-footer">
          <button type="button" className="button secondary" disabled={busy} onClick={()=>{setReset(undefined);setError('');}}>Cancel</button>
          {needsReload?<button type="button" className="button" disabled={busy} onClick={()=>{void reload();}}>Reload demo workspace</button>
            :<button type="button" className="button danger" disabled={busy||!confirmed} onClick={()=>{void replace();}}>{busy?'Resetting...':'Reset demo data'}</button>}
        </footer>
      </div>
    </Modal>}
  </section>;
}
