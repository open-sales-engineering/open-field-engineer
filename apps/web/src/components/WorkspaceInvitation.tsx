import {useEffect,useRef,useState} from 'react';
import {acceptInviteSchema,type AuthSession} from '@ofe/contracts';
import {client} from '../api';
import {AppLogo} from './AppLogo';

export function WorkspaceInvitation({token,session,onAccepted,onSignedOut,onCanceled}:{token:string;session:AuthSession;onAccepted(value:AuthSession,workspaceId:string):void;onSignedOut():void;onCanceled(value?:AuthSession):void}){
  const valid=acceptInviteSchema.shape.token.safeParse(token).success;
  const [busy,setBusy]=useState(false),[error,setError]=useState(valid?'':'This invitation link is invalid. Ask a workspace administrator for a new link.');
  const heading=useRef<HTMLHeadingElement>(null);
  useEffect(()=>{heading.current?.focus();},[]);
  async function accept(){
    setBusy(true);setError('');
    const result=await client.joinInvitation(token);
    if(result.ok)onAccepted(result.value,result.value.joinedWorkspaceId);else setError(result.error.message);
    setBusy(false);
  }
  async function leave(switchAccount:boolean){
    if(!switchAccount&&session.workspaces.length){onCanceled(session);return;}
    setBusy(true);setError('');
    const result=await client.logout();
    if(result.ok){if(switchAccount)onSignedOut();else onCanceled();}
    else setError(result.error.message);
    setBusy(false);
  }
  return <main className="login-screen"><section className="login-card">
    <div className="brand login-brand"><AppLogo decorative/><div><strong>Open Field Engineer</strong><span>Join a workspace with your account</span></div></div>
    <h1 ref={heading} tabIndex={-1}>Accept workspace invitation</h1>
    <p className="help">You are signed in as</p><p><strong>{session.user.email}</strong></p>
    <p className="help">Accepting adds the invited workspace to this account. Your other workspaces and private data remain separate.</p>
    <div className="form-stack">
      {error&&<p role="alert" className="form-error">{error}</p>}
      <button type="button" className="button" disabled={busy||!valid} onClick={()=>{void accept();}}>{busy?'Working...':'Accept invitation'}</button>
      <button type="button" className="button secondary" disabled={busy} onClick={()=>{void leave(true);}}>Use a different account</button>
      <button type="button" className="text-button" disabled={busy} onClick={()=>{void leave(false);}}>Cancel invitation</button>
    </div>
  </section></main>;
}
