import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { AuthSession } from '@ofe/contracts';
import { client } from '../api';
import {AppLogo} from './AppLogo';

export function Login({onLogin,invitation,preferSignIn=false,onInvitationAccepted,onCancelInvitation}:{onLogin(session:AuthSession):void;invitation?:string;preferSignIn?:boolean;onInvitationAccepted(session:AuthSession):void;onCancelInvitation():void}){
  const [existingAccount,setExistingAccount]=useState(preferSignIn);
  const creating=invitation!==undefined&&!existingAccount;
  const heading=useRef<HTMLHeadingElement>(null);
  useEffect(()=>{if(invitation!==undefined)heading.current?.focus();},[creating,invitation]);
  const [sso, setSso] = useState(false);
  const [developmentLogin,setDevelopmentLogin]=useState(false),[initialPassword,setInitialPassword]=useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    void client.authOptions().then((result) => {
      if (!alive) return;
      if (result.ok) {setSso(result.value.oidc);setDevelopmentLogin(result.value.developmentLogin);setInitialPassword(result.value.initialPasswordChangeRequired);} else setError(result.error.message);
    });
    return () => { alive = false; };
  }, []);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const email = String(data.get('email') ?? '');
    const password = String(data.get('password') ?? '');
    const displayName = String(data.get('displayName') ?? '');
    event.currentTarget.reset();
    setBusy(true); setError('');
    const result = creating&&invitation!==undefined ? await client.acceptInvitation(invitation, displayName, password) : await client.login(email, password);
    setBusy(false);
    if (result.ok) {if(creating)onInvitationAccepted(result.value);else onLogin(result.value);}
    else {setError(result.error.message);if(result.error.code==='OFE_INVITATION_ACCOUNT')setExistingAccount(true);}
  }
  async function loginSso() {
    setBusy(true); setError('');
    const result = await client.startSso(invitation || undefined);
    if (result.ok) location.assign(result.value.url);
    else { setBusy(false); setError(result.error.message); }
  }
  return <main className="login-screen">
    <section className="login-card">
      <div className="brand login-brand"><AppLogo decorative/><div><strong>Open Field Engineer</strong><span>Shared work. Private credentials.</span></div></div>
      <h1 ref={heading} tabIndex={invitation!==undefined?-1:undefined}>{creating?'Accept your invitation':invitation!==undefined?'Sign in to accept invitation':'Sign in to your workspace'}</h1>
      <p className="help">Your server owns the database, integrations and long-running tasks. This client stores no provider keys.</p>
      {initialPassword&&<p className="help" role="note">Initial development login: admin / admin. You must change the password before opening a workspace.</p>}
      <form key={creating?'create':'sign-in'} className="form-stack" onSubmit={(event) => { void submit(event); }}>
        {error && <p className="form-error" role="alert">{error}</p>}
        {creating ? <label>Your display name<input name="displayName" required maxLength={200} autoComplete="name" disabled={busy} /></label> :
          <label>{developmentLogin?'Email or admin':'Email'}<input name="email" type={developmentLogin?'text':'email'} autoComplete="username" required maxLength={254} disabled={busy} /></label>}
        <label>Password<input name="password" type="password" autoComplete={creating ? 'new-password' : 'current-password'} required minLength={creating ? 12 : 1} maxLength={1024} disabled={busy} /></label>
        <button className="button" type="submit" disabled={busy}>{busy ? 'Signing in...' : creating ? 'Create invited account' : 'Sign in'}</button>
        {sso && <button className="button secondary" type="button" disabled={busy} onClick={() => { void loginSso(); }}>{invitation!==undefined?'Accept invitation with SSO':'Continue with SSO'}</button>}
        {invitation!==undefined&&<><button type="button" className="button secondary" disabled={busy} onClick={()=>{setExistingAccount(value=>!value);setError('');}}>{creating?'Sign in with an existing account':'Create a new invited account'}</button><button type="button" className="text-button" disabled={busy} onClick={onCancelInvitation}>Cancel invitation</button></>}
      </form>
      <p className="help">Account creation is invitation-only. Ask a workspace administrator for access.</p>
    </section>
  </main>;
}
