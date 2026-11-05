import {useEffect,useMemo,useRef,useState} from 'react';
import {z} from 'zod';
import type {AppState,Result} from '@ofe/contracts';
import {documentSchema,type CustodyProfile,type CustodyResult} from '@ofe/contracts/domain';
import {nativeDesktop} from '../desktop';
import {client} from '../api';
import {Modal} from './Modal';

export default function NativeProtection({state}:{state:AppState}){
  const native=nativeDesktop(),scope=useMemo(()=>({userId:state.user.id,workspaceId:state.workspaceId}),[state.user.id,state.workspaceId]),mounted=useRef(false);
  const [profile,setProfile]=useState<CustodyProfile|null>(null),[loaded,setLoaded]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
  const [secret,setSecret]=useState(''),[repeat,setRepeat]=useState(''),[current,setCurrent]=useState(''),[hint,setHint]=useState(''),[confirmed,setConfirmed]=useState(false),[kit,setKit]=useState('');
  const [documents,setDocuments]=useState<z.infer<typeof documentSchema>[]>([]),[documentIds,setDocumentIds]=useState<string[]>([]),[accountId,setAccountId]=useState(''),[cacheConfirmed,setCacheConfirmed]=useState(false);
  useEffect(()=>{
    mounted.current=true;if(!native)return()=>{mounted.current=false;};
    void native.custody.status(scope).then(result=>{if(!mounted.current)return;setLoaded(true);if(result.ok){setProfile(result.value);setHint(result.value?.hint??'');}else setError(result.error.message);});
    void client.request('/documents',z.array(documentSchema)).then(result=>{if(!mounted.current)return;if(result.ok)setDocuments(result.value);else setError(result.error.message);});
    return()=>{mounted.current=false;};
  },[native,scope]);
  if(!native)return null;
  async function apply(result:Result<CustodyResult>,message:string){
    if(!mounted.current)return;
    if(result.ok){setProfile(result.value.profile);setHint(result.value.profile.hint);setKit(result.value.recoveryKit??'');setNotice(message);setConfirmed(false);setCacheConfirmed(false);}
    else{setError(result.error.message);const current=native?await native.custody.status(scope):undefined;if(mounted.current&&current?.ok)setProfile(current.value);}
    if(mounted.current)setBusy(false);
  }
  async function save(){
    if(!native||!confirmed)return;
    if(secret!==repeat||secret.length<12){setError('Use matching device passphrases of at least 12 characters.');return;}
    setBusy(true);setError('');setNotice('Keep this panel open until you have saved the new recovery kit.');const next=secret,old=current;setSecret('');setRepeat('');setCurrent('');
    const result=profile?await native.custody.change(scope,profile.id,profile.version,old,next,hint):await native.custody.setup(scope,next,hint);
    await apply(result,'The local profile is protected. Save the new single-use active-profile recovery kit before leaving this panel.');
  }
  async function unlock(){
    if(!native||!profile)return;setBusy(true);setError('');const passphrase=current;setCurrent('');await apply(await native.custody.unlock(scope,profile.id,passphrase),'The original local profile is unlocked. No data or secret was sent to the server.');
  }
  async function capture(){
    if(!native||!profile||!cacheConfirmed)return;setBusy(true);setError('');await apply(await native.custody.capture(scope,profile.id,profile.version,{accountId:accountId||undefined,documentIds}),'The exact authorized committed snapshot is encrypted on this device. Offline viewing is read-only and does not replay jobs.');
  }
  return<section className="panel operations-panel"><div className="panel-heading"><h3>Native profile protection and offline recovery</h3></div><div className="form-stack">
    {error&&<p role="alert" className="form-error">{error}</p>}{notice&&<p role="status">{notice}</p>}{!loaded&&<p role="status">Reading native encrypted-profile metadata...</p>}
    <p className="help">This passphrase protects an optional owner/workspace-bound local offline copy, not PostgreSQL or your user-managed Markdown folder. Server authentication and operator-managed storage protection remain separate. Passphrases, keys and recovery kits never enter HTTP/model requests or diagnostics.</p>
    {profile&&<p className="help">Profile {profile.id.slice(0,8)} / version {profile.version} / {profile.locked?'locked':'unlocked'} / last snapshot {profile.snapshotAt??'not captured'}. Hint: {profile.hint||'none'}.</p>}
    {profile?.locked?<><label>Current device passphrase<input type="password" autoComplete="current-password" minLength={12} maxLength={1024} value={current} disabled={busy} onChange={event=>setCurrent(event.target.value)}/></label><button className="button secondary" type="button" disabled={busy||current.length<12} onClick={()=>{void unlock();}}>Unlock local profile in this authenticated workspace</button></>:<>
      {profile&&<label>Current device passphrase<input type="password" autoComplete="current-password" minLength={12} maxLength={1024} value={current} disabled={busy} onChange={event=>setCurrent(event.target.value)}/></label>}
      <label>New device passphrase<input type="password" autoComplete="new-password" minLength={12} maxLength={1024} value={secret} disabled={busy} onChange={event=>setSecret(event.target.value)}/></label><label>Repeat new device passphrase<input type="password" autoComplete="new-password" minLength={12} maxLength={1024} value={repeat} disabled={busy} onChange={event=>setRepeat(event.target.value)}/></label>
      <label>Local passphrase hint (not secret)<input value={hint} maxLength={240} disabled={busy} onChange={event=>setHint(event.target.value)}/><span className="help">The hint is visible before unlocking. Do not put a passphrase, recovery kit, customer or personal secret here.</span></label>
      <label className="check-label"><input type="checkbox" checked={confirmed} disabled={busy} onChange={event=>setConfirmed(event.target.checked)}/>I will save the new private recovery kit; changing the active profile rotates its previous kit and does not erase old encrypted archives</label>
      <button className="button" type="button" disabled={busy||!loaded||!confirmed||secret.length<12||secret!==repeat||Boolean(profile)&&current.length<12} onClick={()=>{void save();}}>{profile?'Change device passphrase and rotate kit':'Create protected local profile'}</button>
    </>}
    {profile&&!profile.locked&&<fieldset disabled={busy}><legend>Explicit encrypted offline snapshot</legend><label>Offline customer scope<select value={accountId} onChange={event=>{setAccountId(event.target.value);setDocumentIds([]);setCacheConfirmed(false);}}><option value="">All authorized core workspace records</option>{state.workspace.accounts.map(account=><option key={account.id} value={account.id}>{account.name}</option>)}</select></label>
      <details><summary>Select up to 20 committed Vault documents</summary>{documents.filter(document=>!accountId||!document.accountId||document.accountId===accountId).map(document=><label className="check-label" key={document.id}><input type="checkbox" checked={documentIds.includes(document.id)} disabled={!documentIds.includes(document.id)&&documentIds.length>=20} onChange={event=>{setDocumentIds(values=>event.target.checked?[...values,document.id]:values.filter(id=>id!==document.id));setCacheConfirmed(false);}}/>{document.title} / version {document.version}</label>)}</details>
      <p className="help">The 8 MB read-only copy includes authorized committed core records, your conversations and exactly selected saved documents. Dedicated Career ledgers/evidence, RFI libraries, credentials, sessions, provider/source settings, pending jobs and outbound authority are excluded. Revocation cannot erase a previously authorized encrypted local copy.</p>
      <label className="check-label"><input type="checkbox" checked={cacheConfirmed} onChange={event=>setCacheConfirmed(event.target.checked)}/>I explicitly authorize this exact owner/customer/document selection as an encrypted last-known offline copy</label><button className="button secondary" type="button" disabled={!cacheConfirmed} onClick={()=>{void capture();}}>Save exact encrypted offline snapshot</button>
    </fieldset>}
    <button className="button secondary" type="button" disabled={busy} onClick={()=>{void native.custody.lock();}}>Lock native profile and hide server data</button>
    <p className="help">Supported OS lock and suspend signals discard active local keys, cancel pending unlock admissions, revoke file handles and replace server content with bundled recovery. Screen-lock signals follow Electron platform support; manual/suspend locking remains available elsewhere. Server jobs continue independently.</p>
    {kit&&<Modal title="Save this private recovery kit now" onClose={()=>setKit('')}><div className="form-stack"><p>This kit is shown for this operation only. It can recover the active original profile once before rotation. Do not send it to the server, support, a model or another person.</p><label htmlFor="native-device-recovery-kit">Private device recovery kit</label><textarea id="native-device-recovery-kit" readOnly rows={3} value={kit}/><button className="button" type="button" onClick={()=>setKit('')}>I saved the kit; hide it</button></div></Modal>}
  </div></section>;
}
