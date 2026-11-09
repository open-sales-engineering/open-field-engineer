import {lazy,Suspense,useEffect,useState,type FormEvent} from 'react';
import {z} from 'zod';
import type {AppState} from '@ofe/contracts';
import {discoveryStateSchema,discoveryPurposeSchema,releaseSchema,type DiscoveryProfile} from '@ofe/contracts/domain';
import {jobSummarySchema} from '@ofe/contracts/runtime';
import {client} from '../api';
import {Modal} from './Modal';
import {WorkspaceIntro} from './WorkspaceIntro';

type State=z.infer<typeof discoveryStateSchema>;
const defaultMapping={records:'records',id:'id',title:'title',content:'content',occurredAt:'occurredAt',end:'end',participants:'participants',requester:'requester',recipients:'recipients',actionable:'actionable',copied:'copied',url:'url',meetingId:'meetingId',commercial:'commercial',public:'public',private:'isPrivate',isDirect:'isDirect',isChannel:'isChannel',channelType:'channelType',owner:'owner',dependencies:'dependencies'};
const Mailboxes=lazy(()=>import('./Mailboxes'));
const NativeChats=lazy(()=>import('./NativeChats'));
const SourceAdmission=lazy(()=>import('./SourceAdmission'));
const GongWorkspace=lazy(()=>import('./GongWorkspace'));
const IncidentPolicies=lazy(()=>import('./IncidentPolicies'));
export default function SourceDiscovery({state,onChange}:{state:AppState;onChange(state:AppState):void}){
  const [data,setData]=useState<State>({profiles:[],candidates:[]});
  const [editing,setEditing]=useState<DiscoveryProfile|null>();
  const [error,setError]=useState('');const [busy,setBusy]=useState(false);
  const [connectorId,setConnectorId]=useState('');const [filter,setFilter]=useState('');
  const [start,setStart]=useState(()=>new Date(Date.now()-7*86400_000).toISOString().slice(0,10));
  const [end,setEnd]=useState(()=>new Date(Date.now()+7*86400_000).toISOString().slice(0,10));
  const [customers,setCustomers]=useState<Record<string,string>>({});
  const [sameDay,setSameDay]=useState<Record<string,boolean>>({});
  const [releases,setReleases]=useState<z.infer<typeof releaseSchema>[]>([]);
  const [sourceRefresh,setSourceRefresh]=useState(0);
  useEffect(()=>{let active=true;void client.request('/releases',z.object({releases:z.array(releaseSchema)})).then(result=>{if(!active)return;if(result.ok)setReleases(result.value.releases);else setError(result.error.message);});return()=>{active=false;};},[]);
  useEffect(()=>{let alive=true;void client.request('/discovery',discoveryStateSchema).then(result=>{if(!alive)return;if(result.ok)setData(result.value);else setError(result.error.message);});return()=>{alive=false;};},[]);
  async function save(event:FormEvent<HTMLFormElement>){
    event.preventDefault();const form=new FormData(event.currentTarget);const text=(name:string)=>String(form.get(name)??'');
    let mapping:unknown,bindings:unknown,extraArguments:unknown;
    try{mapping=JSON.parse(text('mapping'));bindings=JSON.parse(text('bindings'));extraArguments=JSON.parse(text('arguments'));}catch{setError('Source mappings, derived bindings and fixed arguments must be valid JSON.');return;}
    setBusy(true);setError('');
    const result=await client.request('/discovery/profiles',discoveryStateSchema,'POST',{
      id:editing?.id??crypto.randomUUID(),expectedVersion:editing?.version??0,name:text('name'),purpose:text('purpose'),
      connectorId,toolName:text('tool'),accountId:text('accountId')||undefined,callId:text('callId')||undefined,releaseId:text('releaseId')||undefined,
      mapping,bindings,extraArguments,
    });
    setBusy(false);if(result.ok){setData(result.value);setEditing(undefined);}else setError(result.error.message);
  }
  async function scan(profile:DiscoveryProfile){
    setBusy(true);setError('');
    const result=await client.request('/jobs',jobSummarySchema,'POST',{
      runId:crypto.randomUUID(),threadId:crypto.randomUUID(),connectorIds:[profile.connectorId],prompt:'Discover bounded original source evidence for review.',
      workflow:'source-discover',discovery:{profileId:profile.id,expectedVersion:profile.version,start:`${start}T00:00:00Z`,end:`${end}T00:00:00Z`},
    });
    setBusy(false);if(!result.ok)setError(result.error.message);
    else setError('Scan admitted. Review its exact source approval in Server tasks, then reload suggestions here.');
  }
  async function reload(){
    setBusy(true);const result=await client.request('/discovery',discoveryStateSchema);setBusy(false);
    if(result.ok){setData(result.value);setError('');}else setError(result.error.message);
  }
  async function review(candidate:State['candidates'][number],action:'apply'|'dismiss'){
    setBusy(true);setError('');
    const result=await client.request(`/discovery/candidates/${candidate.id}/reviews`,discoveryStateSchema,'POST',{expectedVersion:candidate.version,action,accountId:customers[candidate.id]||undefined,allowSameDay:sameDay[candidate.id]??false});
    setBusy(false);
    if(result.ok){setData(result.value);const next=await client.load();if(next.ok)onChange(next.value);else setError(next.error.message);}else setError(result.error.message);
  }
  return <div className="settings-stack">
    <Suspense fallback={<p role="status">Loading public incident policies...</p>}><IncidentPolicies key={state.workspaceId} state={state}/></Suspense>
    <Suspense fallback={<p role="status">Loading multi-source admission...</p>}><SourceAdmission key={state.workspaceId} readonly={state.role==='viewer'} onRefresh={()=>{setSourceRefresh(current=>current+1);void reload();}}/></Suspense>
    <Suspense fallback={<p role="status">Loading native mailbox sources...</p>}><Mailboxes key={`${state.workspaceId}:${sourceRefresh}`} state={state} onChange={onChange}/></Suspense>
    <Suspense fallback={<p role="status">Loading native chat sources...</p>}><NativeChats key={`${state.workspaceId}:${sourceRefresh}`} state={state} onChange={onChange}/></Suspense>
    <Suspense fallback={<p role="status">Loading native recorded-call sources...</p>}><GongWorkspace key={state.workspaceId} state={state} onChange={onChange}/></Suspense>
    <WorkspaceIntro title="Source-specific discovery, not generic research"><p>Original requester/participant evidence, exact customer matching, bounded windows and private reviewed suggestions. Mapped API/MCP reads require fresh exact approval; native sources use their separately granted bounded read policies. Applying a suggestion is a separate action.</p></WorkspaceIntro>
    <div className="section-tools"><label>Source purpose<select value={filter} onChange={event=>setFilter(event.target.value)}><option value="">All purposes</option>{discoveryPurposeSchema.options.map(value=><option key={value}>{value}</option>)}</select></label><label>Window start (UTC)<input type="date" value={start} onChange={event=>setStart(event.target.value)}/></label><label>Exclusive window end (UTC)<input type="date" value={end} onChange={event=>setEnd(event.target.value)}/></label><button type="button" className="button secondary" disabled={busy} onClick={()=>{void reload();}}>Reload suggestions</button><button type="button" className="button" disabled={busy||state.role==='viewer'} onClick={()=>{setConnectorId('');setEditing(null);}}>Add source profile</button></div>
    {error&&<p role="status" className="form-error">{error}</p>}
    {data.profiles.filter(profile=>!filter||profile.purpose===filter).map(profile=><section className="panel" key={profile.id}><div className="panel-heading"><div><span className="eyebrow">{profile.purpose}</span><h3>{profile.name}</h3><p>{state.connectors.find(connector=>connector.id===profile.connectorId)?.label} / {profile.toolName}</p></div><div className="row-actions"><button type="button" className="button secondary" disabled={busy||state.role==='viewer'} onClick={()=>{setConnectorId(profile.connectorId);setEditing(profile);}}>Review source mapping</button><button type="button" className="button" disabled={busy||state.role==='viewer'} onClick={()=>{void scan(profile);}}>Scan window</button></div></div></section>)}
    {data.candidates.filter(candidate=>candidate.status==='pending'&&(!filter||candidate.purpose===filter)).map(candidate=><section className="panel" key={candidate.id}><div className="panel-heading"><div><span className="eyebrow">{candidate.purpose} / {candidate.record.occurredAt}</span><h3>{candidate.record.title}</h3></div><button type="button" className="text-button" disabled={busy} onClick={()=>{void review(candidate,'dismiss');}}>Dismiss source</button></div><div className="panel-padding form-stack"><blockquote>{candidate.record.content}</blockquote><p className="help">Source {candidate.record.sourceId}; requester {candidate.record.requester??'not applicable'}; participants {candidate.record.participants.join(', ')||'not applicable'}</p>
      {candidate.record.commercial&&<pre>{JSON.stringify(candidate.record.commercial,null,2)}</pre>}
      {['release-contact','service-catalog'].includes(candidate.purpose)&&<pre>{JSON.stringify({owner:candidate.record.owner,dependencies:candidate.record.dependencies,url:candidate.record.url,public:candidate.record.public,rankScore:candidate.record.rankScore},null,2)}</pre>}
      {candidate.record.accountIds.length>0&&<label>Observed customer<select value={customers[candidate.id]??(candidate.record.accountIds.length===1?candidate.record.accountIds[0]:'')} onChange={event=>setCustomers(current=>({...current,[candidate.id]:event.target.value}))}><option value="">Choose an observed customer</option>{candidate.record.accountIds.map(id=><option key={id} value={id}>{state.workspace.accounts.find(account=>account.id===id)?.name??'Customer no longer available'}</option>)}</select></label>}
      {candidate.purpose==='meeting'&&<label className="check-label"><input type="checkbox" checked={sameDay[candidate.id]??false} onChange={event=>setSameDay(current=>({...current,[candidate.id]:event.target.checked}))}/>Allow a separate call if this customer already has a same-day call</label>}
      {candidate.purpose==='prep-context'?<p className="help">This is a preparation source preview, not a call/transcript import. Select its reviewed profile in the external evidence controls of a call-preparation or follow-up drafting run.</p>:<button type="button" className="button" disabled={busy||state.role==='viewer'} onClick={()=>{void review(candidate,'apply');}}>Apply reviewed {candidate.purpose} suggestion</button>}
    </div></section>)}
    {!data.profiles.length&&<p className="muted">Configure an API or MCP source, discover its read-only catalog and review a source mapping. No source is silently enabled or populated with sample data.</p>}
    {editing!==undefined&&<Modal title="Review source discovery profile" onClose={()=>setEditing(undefined)} busy={busy} wide><form className="form-stack" onSubmit={event=>{void save(event);}}>
      <label>Name<input name="name" required maxLength={200} defaultValue={editing?.name}/></label>
      <label>Purpose<select name="purpose" defaultValue={editing?.purpose??'meeting'}>{discoveryPurposeSchema.options.map(value=><option key={value}>{value}</option>)}</select></label>
      <label>Reviewed connection<select value={connectorId} required onChange={event=>setConnectorId(event.target.value)}><option value="">Choose a connection</option>{state.connectors.filter(connector=>connector.enabled&&['api','mcp','issues'].includes(connector.kind)).map(connector=><option key={connector.id} value={connector.id}>{connector.label}</option>)}</select></label>
      <label>Allowed read operation<select name="tool" required defaultValue={editing?.toolName}><option value="">Choose a reviewed operation</option>{state.connectors.find(connector=>connector.id===connectorId)?.allowedTools.map(name=><option key={name}>{name}</option>)}</select></label>
      <label>Customer scope<select name="accountId" defaultValue={editing?.accountId??''}><option value="">Match observed customer evidence</option>{state.workspace.accounts.map(account=><option key={account.id} value={account.id}>{account.name}</option>)}</select></label>
      <label>Target saved call (transcript recovery)<select name="callId" defaultValue={editing?.callId??''}><option value="">No target call</option>{state.workspace.engagements.map(call=><option key={call.id} value={call.id}>{call.title} / {call.date}</option>)}</select></label>
      <label>Target release (contact/service-catalog enrichment)<select name="releaseId" defaultValue={editing?.releaseId??''}><option value="">No release target</option>{releases.map(release=><option key={release.id} value={release.id}>{release.title}</option>)}</select></label>
      <label>Observed JSON field mapping<textarea name="mapping" rows={10} required defaultValue={JSON.stringify(editing?.mapping??defaultMapping,null,2)}/></label>
      <label>Derived argument bindings<textarea name="bindings" rows={4} required defaultValue={JSON.stringify(editing?.bindings??{},null,2)}/><span className="help">Values: start, end, selfEmail, accountIdentity, meetingIdentity, releaseTitle. Values come from saved records, not model text. Public contact sources require an observed public=true or private=false flag.</span></label>
      <label>Reviewed fixed arguments<textarea name="arguments" rows={4} required defaultValue={JSON.stringify(editing?.extraArguments??{},null,2)}/></label>
      <p className="help">Messages require an observed requester, explicit self recipient and actionable=true. Commercial evidence requires exact saved account/opportunity parents; milestone discounts and proration are observed numbers only. Missing fields fail, never become invented results.</p>
      <footer className="modal-footer"><button type="button" className="button secondary" disabled={busy} onClick={()=>setEditing(undefined)}>Cancel</button><button type="submit" className="button" disabled={busy}>Save reviewed source</button></footer>
    </form></Modal>}
  </div>;
}
