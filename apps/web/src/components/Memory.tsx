import {lazy,Suspense,useEffect,useRef,useState,type FormEvent} from 'react';
import {z} from 'zod';
import type {AppState} from '@ofe/contracts';
import {memoryEntrySchema,memoryPurposeSchema} from '@ofe/contracts/domain';
import {client} from '../api';
import {Modal} from './Modal';
import {WorkspaceIntro} from './WorkspaceIntro';

type Entry=z.infer<typeof memoryEntrySchema>;
const PortableTools=lazy(()=>import('./PortableTools'));
export default function Memory({state}:{state:AppState}){
  const [purpose,setPurpose]=useState<z.infer<typeof memoryPurposeSchema>>('work');
  const [items,setItems]=useState<Entry[]>([]);const [query,setQuery]=useState('');
  const [editor,setEditor]=useState<{entry?:Entry}>();const [forgetting,setForgetting]=useState<Entry>();
  const [busy,setBusy]=useState(false);const [error,setError]=useState('');
  const [accountId,setAccountId]=useState('');
  const latestScope=useRef<{purpose:z.infer<typeof memoryPurposeSchema>;accountId:string}>({purpose:'work',accountId:''});
  const loadEpoch=useRef(0);
  useEffect(()=>{
    let active=true;const epoch=++loadEpoch.current;void client.request(`/memory?purpose=${purpose}&all=${!accountId||purpose==='career'}&manage=true${accountId&&purpose==='work'?`&accountId=${accountId}`:''}`,z.array(memoryEntrySchema)).then((result)=>{if(!active||epoch!==loadEpoch.current)return;if(result.ok)setItems(result.value);else setError(result.error.message);});
    return()=>{active=false;};
  },[purpose,accountId]);
  async function reload(){const scope=latestScope.current,epoch=++loadEpoch.current;const result=await client.request(`/memory?purpose=${scope.purpose}&all=${!scope.accountId||scope.purpose==='career'}&manage=true${scope.accountId&&scope.purpose==='work'?`&accountId=${scope.accountId}`:''}`,z.array(memoryEntrySchema));if(scope!==latestScope.current||epoch!==loadEpoch.current)return;if(result.ok)setItems(result.value);else setError(result.error.message);}
  async function exclude(row:Entry){setBusy(true);const result=await client.request('/memory/exclusions',z.null(),'POST',{memoryId:row.id,accountId,excluded:!row.excludedForCustomer});setBusy(false);if(result.ok)await reload();else setError(result.error.message);}
  async function save(event:FormEvent<HTMLFormElement>){
    event.preventDefault();const form=new FormData(event.currentTarget);setBusy(true);setError('');
    const result=await client.request('/memory',z.array(memoryEntrySchema),'POST',{id:editor?.entry?.id,expectedVersion:editor?.entry?.version,purpose,accountId:purpose==='work'?String(form.get('accountId')??'')||undefined:undefined,kind:String(form.get('kind')),content:String(form.get('content'))});
    setBusy(false);if(result.ok){setItems(result.value);setEditor(undefined);}else setError(result.error.message);
  }
  async function pin(row:Entry){setBusy(true);const result=await client.request(`/memory/${row.id}`,z.null(),'PATCH',{expectedVersion:row.version,pinned:!row.pinned});setBusy(false);if(result.ok)await reload();else setError(result.error.message);}
  async function forget(){if(!forgetting)return;setBusy(true);const result=await client.request(`/memory/${forgetting.id}`,z.null(),'DELETE',{expectedVersion:forgetting.version});setBusy(false);if(result.ok){setForgetting(undefined);await reload();}else setError(result.error.message);}
  const visible=items.filter((row)=>row.purpose===purpose&&`${row.content}\n${row.sourceType}`.toLowerCase().includes(query.toLowerCase()));
  return<div className="settings-stack">
    <WorkspaceIntro title="Private persistent memory"><p>Only committed records are captured, never pending proposals or unreviewed drafts. Work and career memory are separate. Career facts never enter customer drafting or general research. Forgetting a source-backed memory suppresses recapture without deleting the original record.</p></WorkspaceIntro>
    <div className="section-tools"><div className="inline"><label>Memory purpose<select value={purpose} onChange={event=>{const next=memoryPurposeSchema.parse(event.target.value);latestScope.current={...latestScope.current,purpose:next};loadEpoch.current++;setPurpose(next);}}><option value="work">Work / customer</option><option value="career">Private career</option></select></label><label>Filter memory<input type="search" value={query} onChange={(event)=>setQuery(event.target.value)}/></label></div><button className="button" type="button" onClick={()=>setEditor({})}>Add explicit memory</button></div>
    {error&&<p className="form-error" role="alert">{error}</p>}
    {purpose==='work'&&<label>Customer preference inheritance<select value={accountId} onChange={event=>{latestScope.current={...latestScope.current,accountId:event.target.value};loadEpoch.current++;setAccountId(event.target.value);}}><option value="">All work/customer memories</option>{state.workspace.accounts.map(account=><option key={account.id} value={account.id}>{account.name}</option>)}</select></label>}
    <p className="help">Up to 200 current entries are shown. Unpinned source facts expire under your AI customization retention policy; pinned facts and explicit manual memories remain until forgotten. Source scope and citations are preserved.</p>
    {visible.map((row)=><section className="panel" key={row.id}><div className="panel-heading"><div><span className="eyebrow">{row.kind} / {row.sourceType}</span><h3>{state.workspace.accounts.find((account)=>account.id===row.accountId)?.name??(purpose==='career'?'Private career':'General work')}</h3></div><span className="tag">{row.pinned?'Pinned':`Expires ${row.expiresAt?.slice(0,10)??'never'}`}</span></div><div className="panel-padding"><pre className="memory-content">{row.content}</pre><p className="help">Source: {row.sourceType}:{row.sourceId}</p><div className="inline">{row.sourceType==='manual'&&<button className="text-button" type="button" disabled={busy} onClick={()=>setEditor({entry:row})}>Edit</button>}{purpose==='work'&&accountId&&!row.accountId&&row.kind==='preference'&&<button type="button" className="text-button" disabled={busy} onClick={()=>{void exclude(row);}}>{row.excludedForCustomer?'Allow inherited preference':'Exclude preference for this customer'}</button>}<button className="text-button" type="button" disabled={busy} onClick={()=>{void pin(row);}}>{row.pinned?'Unpin':'Pin'}</button><button className="text-button" type="button" disabled={busy} onClick={()=>setForgetting(row)}>Forget memory</button></div></div></section>)}
    {!visible.length&&<p className="panel-padding muted">No matching committed facts or explicit preferences in this purpose.</p>}
    <Suspense fallback={<p role="status">Loading private legacy memory administration...</p>}><PortableTools mode="memory" state={state} purpose={purpose} onApplied={()=>{void reload();}}/></Suspense>
    {editor&&<Modal title="Save explicit memory" onClose={()=>setEditor(undefined)} busy={busy}><form className="form-stack" onSubmit={(event)=>{void save(event);}}>
      {error&&<p className="form-error" role="alert">{error}</p>}<label>Kind<select name="kind" defaultValue={editor.entry?.kind??'fact'}><option value="fact">Explicit fact</option><option value="preference">Writing / working preference</option></select></label>
      {purpose==='work'&&<label>Customer scope<select name="accountId" defaultValue={editor.entry?.accountId??''}><option value="">General work</option>{state.workspace.accounts.map((row)=><option key={row.id} value={row.id}>{row.name}</option>)}</select></label>}
      <label>Memory content<textarea name="content" rows={10} required maxLength={12_000} defaultValue={editor.entry?.content}/></label><p className="help">Explicit memories are pinned. Store only facts or preferences you intentionally want reused within this purpose.</p><button className="button" type="submit" disabled={busy}>Save memory</button>
    </form></Modal>}
    {forgetting&&<Modal title="Forget this memory?" onClose={()=>setForgetting(undefined)} busy={busy}><div className="form-stack"><p>The memory will be removed and its source suppressed from automatic recapture. The underlying work/career record remains.</p><button className="button danger" type="button" disabled={busy} onClick={()=>{void forget();}}>Forget and suppress</button></div></Modal>}
  </div>;
}
