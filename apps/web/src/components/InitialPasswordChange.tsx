import {useEffect,useRef,useState,type FormEvent} from 'react';
import {passwordChangeSchema,type AuthSession} from '@ofe/contracts';
import {client} from '../api';
import {AppLogo} from './AppLogo';

export function InitialPasswordChange({onChanged,onSignOut}:{onChanged(session:AuthSession):Promise<void>;onSignOut():void}){
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const heading=useRef<HTMLHeadingElement>(null);
  useEffect(()=>{heading.current?.focus();},[]);
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const form=event.currentTarget,data=new FormData(form);
    const parsed=passwordChangeSchema.safeParse({currentPassword:String(data.get('currentPassword')??''),newPassword:String(data.get('newPassword')??''),confirmPassword:String(data.get('confirmPassword')??'')});
    if(!parsed.success){setError(parsed.error.issues[0]?.message??'Check the password fields.');return;}
    setBusy(true);setError('');
    const result=await client.changePassword(parsed.data);
    if(result.ok){form.reset();await onChanged(result.value);}else setError(result.error.message);
    setBusy(false);
  }
  return <main className="login-screen"><section className="login-card">
    <div className="brand login-brand"><AppLogo decorative/><div><strong>Open Field Engineer</strong><span>Secure your development account</span></div></div>
    <h1 ref={heading} tabIndex={-1}>Change your initial password</h1>
    <p className="help">Choose a new password before opening a workspace. Use at least 12 characters. Saving revokes older sessions.</p>
    <form className="form-stack" aria-describedby={error?'initial-password-error':undefined} onSubmit={event=>{void submit(event);}}>
      {error&&<p id="initial-password-error" role="alert" className="form-error">{error}</p>}
      <label>Current password<input name="currentPassword" type="password" autoComplete="current-password" required maxLength={1024} disabled={busy}/></label>
      <label>New password<input name="newPassword" type="password" autoComplete="new-password" required minLength={12} maxLength={1024} disabled={busy}/></label>
      <label>Confirm new password<input name="confirmPassword" type="password" autoComplete="new-password" required minLength={12} maxLength={1024} disabled={busy}/></label>
      <button className="button" type="submit" disabled={busy}>{busy?'Changing password...':'Change password and continue'}</button>
      <button className="button secondary" type="button" onClick={onSignOut} disabled={busy}>Sign out</button>
    </form>
  </section></main>;
}
