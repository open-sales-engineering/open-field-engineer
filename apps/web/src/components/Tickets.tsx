import {useEffect,useState,type FormEvent} from 'react';
import {z} from 'zod';
import type {Account,AppState,DiscoveredTool,JobSummary} from '@ofe/contracts';
import {discoveredToolSchema,jobSummarySchema} from '@ofe/contracts/runtime';
import {ticketSourceProfileSchema,ticketWorkspaceSchema,type TicketSource,type TicketSourceProfile} from '@ofe/contracts/domain';
import {client} from '../api';
import {Modal} from './Modal';
import {WorkspaceIntro} from './WorkspaceIntro';
import {lower,usePersona} from '../personas';

const active=(job:JobSummary)=>['queued','running','waiting_approval'].includes(job.status);
const emptyProfile=():TicketSourceProfile=>({
  connectorId:'',toolName:'',organizationId:'',zendeskUrl:'',lookupParameter:'organization_id',lookupMode:'number',extraArguments:{},
  mapping:{recordsPath:'tickets',idPath:'id',organizationIdPath:'organization_id',subjectPath:'subject',statusPath:'status',priorityPath:'priority',assigneePath:'assignee_id',updatedAtPath:'updated_at'},
});
const mappingFields=[
  ['recordsPath','Ticket array path (blank for the root)'],['idPath','Ticket ID path'],
  ['organizationIdPath','Organization ID path'],['subjectPath','Subject path'],['statusPath','Status path'],
  ['priorityPath','Priority path (optional)'],['assigneePath','Assignee path (optional)'],['updatedAtPath','Updated timestamp path (optional)'],
]as const;

export default function Tickets({account,state,onSettings,onOpenLink}:{
  account:Account|undefined;state:AppState;onSettings():void;onOpenLink(url:string):void;
}){
  const {terms}=usePersona();
  const [source,setSource]=useState<TicketSource|null>(null);
  const [profile,setProfile]=useState<TicketSourceProfile>(emptyProfile);
  const [argumentsText,setArgumentsText]=useState('{}');
  const [tools,setTools]=useState<DiscoveredTool[]>([]);
  const [loaded,setLoaded]=useState(false);const [dirty,setDirty]=useState(false);
  const [busy,setBusy]=useState(false);const [error,setError]=useState('');
  const [clearing,setClearing]=useState(false);
  const [search,setSearch]=useState('');const [status,setStatus]=useState('');
  const [jobs,setJobs]=useState<JobSummary[]>(()=>state.jobs.filter(job=>job.kind==='zendesk-tickets'&&job.request.accountId===account?.id));
  const working=jobs.some(active);const readOnly=state.role==='viewer';
  const connectors=state.connectors.filter(row=>row.enabled&&(row.kind==='mcp'||row.kind==='api'&&(row.api?.service==='zendesk'||row.api?.service==='generic')));
  const selectedTool=tools.find(tool=>tool.name===profile.toolName);
  const path=account?`/accounts/${account.id}`:'';

  function applySource(value:TicketSource|null){
    setSource(value);setProfile(value?.profile??emptyProfile());setArgumentsText(JSON.stringify(value?.profile.extraArguments??{},null,2));setDirty(false);
  }
  useEffect(()=>{
    if(!account)return;
    let alive=true;
    void Promise.all([client.request(`${path}/tickets`,ticketWorkspaceSchema),client.request('/jobs',z.array(jobSummarySchema))]).then(([saved,tasks])=>{
      if(!alive)return;
      if(saved.ok)applySource(saved.value.source);else setError(saved.error.message);
      if(tasks.ok)setJobs(tasks.value.filter(job=>job.kind==='zendesk-tickets'&&job.request.accountId===account.id));else setError(tasks.error.message);
      setLoaded(saved.ok);
    });
    return()=>{alive=false;};
  },[account,path]);
  useEffect(()=>{
    if(!profile.connectorId)return;
    let alive=true;
    void client.request(`/connectors/${profile.connectorId}/ticket-tools`,z.array(discoveredToolSchema)).then(result=>{
      if(!alive)return;
      if(result.ok)setTools(result.value);else{setTools([]);setError(result.error.message);}
    });
    return()=>{alive=false;};
  },[profile.connectorId]);
  useEffect(()=>{
    if(!working||!account)return;
    let alive=true;let polling=false;
    const timer=setInterval(()=>{void(async()=>{
      if(polling)return;polling=true;
      try{
        const tasks=await client.request('/jobs',z.array(jobSummarySchema));
        if(!alive)return;
        if(!tasks.ok){setError(tasks.error.message);return;}
        const latest=tasks.value.filter(job=>job.kind==='zendesk-tickets'&&job.request.accountId===account.id);
        if(!latest.some(active)){
          const saved=await client.request(`${path}/tickets`,ticketWorkspaceSchema);
          if(!alive)return;
          if(saved.ok)applySource(saved.value.source);else setError(saved.error.message);
        }
        setJobs(latest);
      }finally{polling=false;}
    })();},1000);
    return()=>{alive=false;clearInterval(timer);};
  },[working,account,path]);

  function change<K extends keyof TicketSourceProfile>(key:K,value:TicketSourceProfile[K]){
    setProfile(current=>({...current,[key]:value}));setDirty(true);
  }
  async function save(event:FormEvent<HTMLFormElement>){
    event.preventDefault();setError('');
    let args:unknown;
    try{args=JSON.parse(argumentsText);}catch{setError('Additional MCP arguments must be a JSON object.');return;}
    const parsed=ticketSourceProfileSchema.safeParse({...profile,extraArguments:args});
    if(!parsed.success){setError(parsed.error.issues[0]?.message??'Check the ticket source fields.');return;}
    setBusy(true);
    const result=await client.request(`${path}/ticket-source`,ticketWorkspaceSchema,'PUT',{sourceId:source?.id,expectedVersion:source?.version??0,profile:parsed.data});
    setBusy(false);if(result.ok){applySource(result.value.source);setSearch('');setStatus('');}else setError(result.error.message);
  }
  async function fetchTickets(){
    if(!account||!source)return;
    setBusy(true);setError('');
    const result=await client.request('/jobs',jobSummarySchema,'POST',{
      runId:crypto.randomUUID(),threadId:crypto.randomUUID(),accountId:account.id,connectorIds:[],workflow:'zendesk-tickets',
      prompt:"Fetch source-observed tickets for this customer's saved Zendesk organization.",
      ticketSource:{sourceId:source.id,expectedVersion:source.version},
    });
    setBusy(false);if(result.ok)setJobs(current=>[result.value,...current.filter(job=>job.id!==result.value.id)]);else setError(result.error.message);
  }
  async function clear(){
    if(!source)return;
    setBusy(true);setError('');
    const result=await client.request(`${path}/ticket-source`,ticketWorkspaceSchema,'DELETE',{sourceId:source.id,expectedVersion:source.version});
    setBusy(false);if(result.ok){applySource(null);setClearing(false);}else setError(result.error.message);
  }
  async function cancel(job:JobSummary){const result=await client.cancelRun(job.id);if(!result.ok)setError(result.error.message);}
  const snapshot=source?.snapshot;
  const statuses=[...new Set([...(snapshot?.tickets.map(ticket=>ticket.status)??[]),...(status?[status]:[])])].sort();
  const filtered=snapshot?.tickets.filter(ticket=>(!status||ticket.status===status)&&(!search||`${ticket.id} ${ticket.subject} ${ticket.assignee??''}`.toLowerCase().includes(search.toLowerCase())))??[];

  if(!account)return<section className="panel empty-state"><h3>Choose a customer for support tickets</h3><p>Select a working {lower(terms.account.one)} above, then connect its Zendesk organization to an approved MCP ticket tool. Tickets are never mixed across customers.</p></section>;
  if(!loaded)return<div className="settings-stack">{error?<p className="form-error" role="alert">{error}</p>:<p role="status">Loading this customer's private ticket workspace...</p>}</div>;
  return<div className="settings-stack">
    <WorkspaceIntro title={`Zendesk support / ${account.name}`} privateContent><p>Fetch structured ticket evidence through native/custom API or MCP connections. Paired equivalent operations prefer API, with exact approval showing the actual request. Mappings and snapshots stay private; no model provider, ticket updates or customer messages are involved.</p></WorkspaceIntro>
    {error&&!clearing&&<p className="form-error" role="alert">{error}</p>}
    <section className="panel"><div className="panel-heading"><h3>Zendesk source</h3><button className="text-button" type="button" onClick={onSettings}>Manage integrations</button></div>
      <details className="ticket-source" open={!source||dirty}><summary>{source?`Organization ${source.profile.organizationId} / ${source.profile.toolName}`:"Set up this customer's ticket source"}</summary>
        <form className="form-stack" onSubmit={event=>{void save(event);}}>
          <fieldset className="ticket-fields" disabled={busy||working||readOnly}><legend className="sr-only">Customer Zendesk lookup settings</legend>
            <label>Zendesk connection<select value={profile.connectorId} required onChange={event=>{change('connectorId',event.target.value);change('toolName','');setTools([]);}}><option value="">Choose an enabled API or MCP connection</option>{connectors.map(row=><option key={row.id} value={row.id}>{row.label} / {row.kind.toUpperCase()}</option>)}</select></label>
            <label>Allowed ticket lookup tool<select value={profile.toolName} required onChange={event=>change('toolName',event.target.value)}><option value="">Choose a declared read-only tool</option>{tools.map(tool=><option key={tool.name} value={tool.name}>{tool.name}</option>)}</select></label>
            <p className="help">Only supported, explicitly permitted tools declared read-only by your trusted server appear. An annotation is not a security guarantee. Discover and allow tools in Settings first.</p>
            <div className="form-row"><label>Zendesk site URL<input type="url" required value={profile.zendeskUrl} onChange={event=>change('zendeskUrl',event.target.value)} placeholder="https://your-team.zendesk.com"/></label><label>Zendesk organization ID<input required value={profile.organizationId} onChange={event=>change('organizationId',event.target.value)} inputMode="numeric" pattern="[1-9][0-9]{0,19}" maxLength={20}/></label></div>
            <div className="form-row"><label>Lookup argument name<input required value={profile.lookupParameter} onChange={event=>change('lookupParameter',event.target.value)} pattern="[A-Za-z_][A-Za-z0-9_]*" maxLength={101}/></label><label>Lookup value format<select value={profile.lookupMode} onChange={event=>{const mode=event.target.value;if(mode==='number'||mode==='text'||mode==='search')change('lookupMode',mode);}}><option value="number">Organization ID / number</option><option value="text">Organization ID / text</option><option value="search">Zendesk search query / exact organization name</option></select></label></div>
            {profile.lookupMode==='search'&&<label>Exact Zendesk organization name<input required value={profile.organizationName??''} onChange={event=>change('organizationName',event.target.value)} maxLength={200}/><span className="help">The server builds type:ticket organization:&quot;name&quot;. Every returned ticket must still match the numeric organization ID above.</span></label>}
            <details><summary>Response mapping and page arguments</summary><div className="ticket-fields">
              <p className="help">Use the actual structured response from your server. Dot-separated paths are relative to each ticket, except the array path. Optional blank paths omit that field.</p>
              <div className="form-row">{mappingFields.map(([key,label])=><label key={key}>{label}<input required={!['recordsPath','priorityPath','assigneePath','updatedAtPath'].includes(key)} value={profile.mapping[key]??''} maxLength={500} onChange={event=>{setProfile(current=>({...current,mapping:{...current.mapping,[key]:event.target.value}}));setDirty(true);}}/></label>)}</div>
              <label>Additional lookup arguments (JSON)<textarea value={argumentsText} rows={4} maxLength={12000} onChange={event=>{setArgumentsText(event.target.value);setDirty(true);}}/></label>
              <p className="help">Use these for documented page/cursor/limit arguments. The saved customer lookup always overrides the scope argument. One response replaces your cached snapshot; pagination is not automatic. Never put credentials here.</p>
            </div></details>
            {selectedTool?.inputSchema&&<details><summary>Reviewed tool input schema</summary><pre className="approval-arguments">{JSON.stringify(selectedTool.inputSchema,null,2)}</pre></details>}
            <button className="button secondary" type="submit" disabled={Boolean(source)&&!dirty}>Save Zendesk mapping</button>
          </fieldset>
          {dirty&&source&&<p className="help warning-text">Save changes before fetching. Saving clears the previous snapshot so it cannot be confused with the new source.</p>}
          {source&&<button className="text-button" type="button" disabled={busy||working||readOnly} onClick={()=>setClearing(true)}>Clear mapping and cached tickets</button>}
        </form>
      </details>
      {!connectors.length&&<p className="panel-padding muted">Add Zendesk API or your existing Zendesk MCP in Settings, review its operations and explicitly enable a read-only ticket lookup.</p>}
    </section>
    <div className="section-tools"><p className="help">Saved results remain available after reload. Fetching continues on the server if you navigate away.</p><button className="button" type="button" disabled={busy||working||readOnly||!source||dirty} onClick={()=>{void fetchTickets();}}>{working?'Fetching on the server...':'Fetch Zendesk tickets'}</button></div>
    {jobs.slice(0,1).filter(job=>job.status!=='completed').map(job=><section className="panel panel-padding" aria-label="Zendesk ticket fetch" key={job.id}><div className="section-tools"><div><strong>{job.status.replaceAll('_',' ')}</strong><p className="help">{job.progress}</p>{job.error&&<p className="form-error" role="alert">{job.error.message}</p>}</div>{active(job)&&<button className="button secondary small" type="button" onClick={()=>{void cancel(job);}}>Cancel ticket fetch</button>}</div></section>)}
    <section className="panel"><div className="panel-heading"><h3>Fetched tickets</h3><span className="tag">{snapshot?.tickets.length??0} fetched</span></div>
      {!snapshot?<p className="panel-padding muted">Save the customer's organization mapping, then fetch and approve the Zendesk API/MCP read. No tickets have been fetched for this source.</p>:<>
        <div className="form-stack"><p className="help">Organization {source.profile.organizationId} / fetched {new Date(snapshot.fetchedAt).toLocaleString()}{snapshot.execution?` / ${snapshot.execution.transport.toUpperCase()} / ${snapshot.execution.operationName}`:''}. {snapshot.coverage}</p>
          <div className="form-row"><label>Search fetched tickets<input type="search" value={search} onChange={event=>setSearch(event.target.value)} placeholder="Ticket ID, subject or assignee"/></label><label>Ticket status<select value={status} onChange={event=>setStatus(event.target.value)}><option value="">All fetched statuses</option>{statuses.map(value=><option key={value} value={value}>{value}</option>)}</select></label></div>
          <p className="help" role="status">{filtered.length} of {snapshot.tickets.length} fetched tickets shown.</p>
        </div>
        <div className="table-scroll"><table className="data-table"><caption className="sr-only">Your fetched Zendesk tickets for {account.name}, organization {source.profile.organizationId}</caption><thead><tr><th scope="col">Ticket</th><th scope="col">Subject</th><th scope="col">Status</th><th scope="col">Priority</th><th scope="col">Assignee</th><th scope="col">Updated</th></tr></thead><tbody>
          {filtered.map(ticket=><tr key={ticket.id}><th scope="row"><button className="text-button" type="button" onClick={()=>onOpenLink(ticket.url)}>#{ticket.id}</button></th><td className="ticket-subject">{ticket.subject}</td><td><span className="tag">{ticket.status}</span></td><td>{ticket.priority??'Not supplied'}</td><td>{ticket.assignee??'Not supplied'}</td><td>{ticket.updatedAt?new Date(ticket.updatedAt).toLocaleString():'Not supplied'}</td></tr>)}
          {!filtered.length&&<tr><td colSpan={6} className="muted">{snapshot.tickets.length?'No fetched tickets match these filters.':'The approved source returned no tickets for this organization.'}</td></tr>}
        </tbody></table></div>
      </>}
    </section>
    {clearing&&source&&<Modal title="Clear Zendesk ticket source?" onClose={()=>setClearing(false)} busy={busy}><div className="form-stack"><p>Delete your mapping and cached tickets for {account.name}? This does not change Zendesk tickets or delete the integration connection.</p>{error&&<p className="form-error" role="alert">{error}</p>}<div className="modal-footer"><button className="button secondary" type="button" disabled={busy} onClick={()=>setClearing(false)}>Keep tickets</button><button className="button danger" type="button" disabled={busy} onClick={()=>{void clear();}}>Clear ticket source</button></div></div></Modal>}
  </div>;
}
