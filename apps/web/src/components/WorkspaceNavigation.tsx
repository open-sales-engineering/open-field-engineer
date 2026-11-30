import {useEffect,useRef,useState} from 'react';
import {LogOut,X} from 'lucide-react';
import type {AppState,AuthSession} from '@ofe/contracts';
import type {UiPreferences} from '@ofe/contracts/domain';
import type {Page} from '../navigation';
import {AppLogo} from './AppLogo';
import {SidebarNavigation} from './SidebarNavigation';
import {personas} from '../personas';

export function WorkspaceNavigation({state,session,page,preferences,open,onClose,onNavigate,onWorkspace,signOut}:{
  state:AppState;session:AuthSession;page:Page;preferences:UiPreferences;open:boolean;
  onClose():void;onNavigate(page:Page):void;onWorkspace(id:string):void;signOut():void;
}){
  const [mobile,setMobile]=useState(()=>window.matchMedia('(max-width: 759px)').matches);
  const dialog=useRef<HTMLDialogElement>(null);
  const restoreFocus=useRef(true);
  useEffect(()=>{
    const media=window.matchMedia('(max-width: 759px)');
    const changed=()=>setMobile(media.matches);
    media.addEventListener('change',changed);
    return()=>media.removeEventListener('change',changed);
  },[]);
  useEffect(()=>{
    if(!mobile||!open)return;
    const element=dialog.current,previous=document.activeElement;
    const trap=(event:KeyboardEvent)=>{
      if(event.key!=='Tab'||!element)return;
      const targets=[...element.querySelectorAll<HTMLElement>('button:not(:disabled), select:not(:disabled), a[href], summary')].filter(target=>target.getClientRects().length>0);
      const first=targets[0],last=targets.at(-1);
      if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}
      else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}
    };
    restoreFocus.current=true;element?.showModal();
    element?.addEventListener('keydown',trap);
    return()=>{
      element?.removeEventListener('keydown',trap);
      element?.close();
      if(restoreFocus.current&&previous instanceof HTMLElement&&previous.isConnected)previous.focus();
    };
  },[mobile,open]);
  const content=<aside className="sidebar">
    <div className="sidebar-heading"><div className="brand"><AppLogo decorative/><div><strong>Open Field Engineer</strong><span>{personas[preferences.persona].workbench}</span></div></div>
      {mobile&&<button type="button" className="icon-button" aria-label="Close navigation" onClick={onClose}><X size={20} aria-hidden="true"/></button>}</div>
    <label className="workspace-picker"><span>Workspace{state.demo&&<span className="tag warning">Fictional</span>}</span><select aria-label="Workspace" value={state.workspaceId} onChange={event=>{restoreFocus.current=false;onWorkspace(event.target.value);onClose();}}>{session.workspaces.map(workspace=><option key={workspace.id} value={workspace.id}>{workspace.name}{workspace.demo?' / fictional data':''}</option>)}</select></label>
    <SidebarNavigation page={page} onNavigate={next=>{restoreFocus.current=false;onNavigate(next);onClose();}} preferences={preferences}/>
    <footer className="sidebar-bottom"><div className="profile-summary"><span className="profile-avatar" aria-hidden="true">{session.user.displayName.trim().split(/\s+/).slice(0,2).map(name=>name[0]).join('').toUpperCase()}</span><div><strong>{session.user.displayName}</strong><span>{state.role}</span></div><button type="button" className="icon-button" aria-label="Sign out" title="Sign out" onClick={signOut}><LogOut size={17} aria-hidden="true"/></button></div><small>Open Field Engineer {state.version}</small></footer>
  </aside>;
  return mobile?<dialog ref={dialog} id="workspace-navigation" className="navigation-drawer" aria-label="Workspace navigation" onCancel={event=>{event.preventDefault();onClose();}}
    onPointerDown={event=>{
      if(event.target!==event.currentTarget)return;
      const bounds=event.currentTarget.getBoundingClientRect();
      if(event.clientX<bounds.left||event.clientX>bounds.right||event.clientY<bounds.top||event.clientY>bounds.bottom)onClose();
    }}>{content}</dialog>:content;
}
