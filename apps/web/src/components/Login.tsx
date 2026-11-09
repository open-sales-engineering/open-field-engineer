import { useEffect, useState, type FormEvent } from 'react';
import type { AuthSession } from '@ofe/contracts';
import { client } from '../api';
import {AppLogo} from './AppLogo';

export function Login({ onLogin }: { onLogin(session: AuthSession): void }) {
  const [invitation] = useState(() => new URLSearchParams(location.search).get('invite') ?? '');
  const [sso, setSso] = useState(false);
  const [developmentLogin,setDevelopmentLogin]=useState(false),[initialPassword,setInitialPassword]=useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (invitation) history.replaceState(null, '', location.pathname);
    let alive = true;
    void client.authOptions().then((result) => {
      if (!alive) return;
      if (result.ok) {setSso(result.value.oidc);setDevelopmentLogin(result.value.developmentLogin);setInitialPassword(result.value.initialPasswordChangeRequired);} else setError(result.error.message);
    });
    return () => { alive = false; };
  }, [invitation]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const email = String(data.get('email') ?? '');
    const password = String(data.get('password') ?? '');
    const displayName = String(data.get('displayName') ?? '');
    event.currentTarget.reset();
    setBusy(true); setError('');
    const result = invitation ? await client.acceptInvitation(invitation, displayName, password) : await client.login(email, password);
    setBusy(false);
    if (result.ok) onLogin(result.value); else setError(result.error.message);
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
      <h1>{invitation ? 'Accept your invitation' : 'Sign in to your workspace'}</h1>
      <p className="help">Your server owns the database, integrations and long-running tasks. This client stores no provider keys.</p>
      {initialPassword&&<p className="help" role="note">Initial development login: admin / admin. You must change the password before opening a workspace.</p>}
      <form className="form-stack" onSubmit={(event) => { void submit(event); }}>
        {error && <p className="form-error" role="alert">{error}</p>}
        {invitation ? <label>Your display name<input name="displayName" required maxLength={200} autoComplete="name" disabled={busy} /></label> :
          <label>{developmentLogin?'Email or admin':'Email'}<input name="email" type={developmentLogin?'text':'email'} autoComplete="username" required maxLength={254} disabled={busy} /></label>}
        <label>Password<input name="password" type="password" autoComplete={invitation ? 'new-password' : 'current-password'} required minLength={invitation ? 12 : 1} maxLength={1024} disabled={busy} /></label>
        <button className="button" type="submit" disabled={busy}>{busy ? 'Signing in...' : invitation ? 'Create invited account' : 'Sign in'}</button>
        {sso && <button className="button secondary" type="button" disabled={busy} onClick={() => { void loginSso(); }}>Continue with SSO</button>}
      </form>
      <p className="help">Account creation is invitation-only. Ask a workspace administrator for access.</p>
    </section>
  </main>;
}
