import { lazy, Suspense, useEffect, useState } from 'react';
import { ArrowRight, Building2, FileText, HardDrive, LayoutDashboard, ListChecks, MessageSquare, Settings2, ShieldCheck, TrendingUp, X } from 'lucide-react';
import { clientRequest } from './lib';
import type { Account,AppState, AuthSession, ConnectorSave, FieldClient, Entity,Engagement, Mutation, ProviderSave, Result,RunEvent } from '@ofe/contracts';
import {jobSummarySchema} from '@ofe/contracts/runtime';
import { client } from './api';
import { Login } from './components/Login';
import {CrmEnrichment} from './components/CrmEnrichment';
import {CallWorkspace} from './components/CallWorkspace';
import {Followups,Feedback} from './components/TranscriptOutputs';
import { Assistant, type ActiveAssistantRun } from './components/Assistant';
import { Modal } from './components/Modal';
import { RecordEditor, type RecordDraft } from './components/RecordEditor';
import { Settings } from './components/Settings';
import { AccountsView, Dashboard, DraftsView, EngagementsView, PipelineView, TasksView, type ViewActions } from './components/WorkspaceViews';

const navigation = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard, description: 'Evidence, progress, and the next decision.' },
  { id: 'career', label: 'Career', icon: FileText, description: 'Private reflections, evidence-backed impact and promotion goals.' },
  { id: 'accounts', label: 'Accounts', icon: Building2, description: 'Customer goals and technical working context.' },
  { id: 'pipeline', label: 'Pipeline', icon: TrendingUp, description: 'Track opportunities from discovery to decision.' },
  { id: 'engagements', label: 'Engagements', icon: MessageSquare, description: 'Recorded conversations become reusable evidence.' },
  {id:'vault',label:'Note Vault',icon:FileText,description:'Workspace Markdown knowledge, call notes and preparation documents.'},
  {id:'followups',label:'Follow-ups',icon:ArrowRight,description:'Source-quoted transcript drafts, checklists and response lifecycle.'},
  {id:'feedback',label:'Feedback',icon:MessageSquare,description:'Customer product feedback grounded in original transcript quotes.'},
  {id:'releases',label:'Release Radar',icon:TrendingUp,description:'Configurable product feeds, release stages and favorites.'},
  {id:'week',label:'Work Week',icon:LayoutDashboard,description:'Private Google and Outlook calendars, focus gaps and confirmed self-only blocks.'},
  {id:'reminders',label:'Reminders',icon:ListChecks,description:'Private prioritized work, snoozes and server-owned workflow schedules.'},
  {id:'rfi',label:'RFI / RFP',icon:FileText,description:'Questionnaires, knowledge sources and reviewed evidence-backed answers.'},
  {id:'memory',label:'Memory',icon:HardDrive,description:'Private committed-source facts, explicit preferences and forgetting controls.'},
  {id:'events',label:'Events & analytics',icon:TrendingUp,description:'Customer field events and period-aware recorded-work metrics.'},
  { id: 'tasks', label: 'Next steps', icon: ListChecks, description: 'Keep the next action visible and owned.' },
  { id: 'drafts', label: 'Drafts', icon: FileText, description: 'Saved playbook output, ready for human review.' },
  { id: 'assistant', label: 'Research assistant', icon: ArrowRight, description: 'Long-running research across permitted tools and dedicated workspaces.' },
  {id:'runs',label:'Server tasks',icon:ListChecks,description:'Durable tasks, progress, approvals and results.'},
  { id: 'settings', label: 'Settings', icon: Settings2, description: 'Your model, your keys, your integration choices.' },
] as const;
type Page = typeof navigation[number]['id'];
const initialPage=():Page=>navigation.find((item)=>item.id===new URL(location.href).searchParams.get('view'))?.id??'overview';
const Career=lazy(()=>import('./components/Career'));
const NoteVault=lazy(()=>import('./components/NoteVault'));
const TaskCenter=lazy(()=>import('./components/TaskCenter'));
const Releases=lazy(()=>import('./components/Releases'));
const WorkWeek=lazy(()=>import('./components/WorkWeek'));
const Reminders=lazy(()=>import('./components/Reminders'));
const RfiWorkspace=lazy(()=>import('./components/RfiWorkspace'));
const Memory=lazy(()=>import('./components/Memory'));
const EventsAnalytics=lazy(()=>import('./components/EventsAnalytics'));
type Confirmation =
  | { kind: 'record'; entity: Entity; id: string; label: string }
  | { kind: 'provider' | 'connector'; id: string; label: string };
interface Notice { message: string; error: boolean }

export function App() {
  const [initial, setInitial] = useState<AppState>();
  const [session, setSession] = useState<AuthSession>();
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let mounted = true;
    void client.getSession().then(async (authenticated) => {
      if (!mounted) return;
      if (!authenticated.ok) {
        if (authenticated.error.code !== 'OFE_AUTH_REQUIRED') setError(authenticated.error.message);
        setReady(true); return;
      }
      const membership = authenticated.value.workspaces.find((item) => item.id === localStorage.getItem('ofe.workspaceId')) ?? authenticated.value.workspaces[0];
      if (!membership) { setError('This account has no workspace membership. Ask an administrator for an invitation.'); setReady(true); return; }
      client.configure(authenticated.value, membership.id);
      const result = await client.load();
      if (!mounted) return;
      setSession(authenticated.value);
      if (result.ok) setInitial(result.value); else setError(result.error.message);
      setReady(true);
    });
    const expired = () => { client.clear(); setInitial(undefined); setSession(undefined); setReady(true); };
    window.addEventListener('ofe:auth-required', expired);
    return () => { mounted = false; window.removeEventListener('ofe:auth-required', expired); };
  }, []);
  async function signedIn(value: AuthSession, workspaceId?: string) {
    const workspace = value.workspaces.find((item) => item.id === workspaceId) ?? value.workspaces[0];
    if (!workspace) { setError('This account has no workspace membership.'); return; }
    client.configure(value, workspace.id);
    const result = await client.load();
    if (result.ok) { setSession(value); setInitial(result.value); setError(''); }
    else setError(result.error.message);
  }
  async function signOut() {
    const result = await client.logout();
    if (!result.ok) { setError(result.error.message); return; }
    client.clear(); setInitial(undefined); setSession(undefined);
  }
  if (error) return <div className="startup-screen"><h1>Could not open the workspace</h1><p role="alert">{error}</p><button type="button" className="button" onClick={() => window.location.reload()}>Retry</button></div>;
  if (!ready) return <div className="startup-screen" role="status"><span className="brand-mark">ofe</span><p>Connecting to your server...</p></div>;
  if (!session) return <Login onLogin={(value) => { void signedIn(value); }} />;
  if (!initial) return <div className="startup-screen" role="status">Opening the selected workspace...</div>;
  return <Workbench key={`${session.user.id}:${initial.workspaceId}`} api={client} initial={initial} session={session}
    signOut={() => { void signOut(); }} switchWorkspace={(id) => { void signedIn(session, id); }} />;
}

function Workbench({ api, initial, session, signOut, switchWorkspace }: {
  api: FieldClient; initial: AppState; session: AuthSession; signOut(): void; switchWorkspace(id: string): void;
}) {
  const [state, setState] = useState(initial);
  const [page, setPage] = useState<Page>(initialPage);
  const [accountId, setAccountId] = useState<string|undefined>(()=>initial.workspace.accounts.find((row)=>row.id===new URL(location.href).searchParams.get('account'))?.id);
  const [providerId, setProviderId] = useState('');
  const [threadId, setThreadId] = useState<string>();
  const [playbookId, setPlaybookId] = useState('');
  const [prompt, setPrompt] = useState('');
  const [connectorIds, setConnectorIds] = useState<string[]>([]);
  const [allTools,setAllTools]=useState(true);
  const [active, setActive] = useState<ActiveAssistantRun | undefined>(() => {
    const job = initial.jobs.find((item) => ['assistant','chat','research'].includes(item.kind)&&['queued','running','waiting_approval'].includes(item.status));
    return job ? { request: job.request, progress: job.progress, approval: job.approval,restored:true } : undefined;
  });
  const [editor, setEditor] = useState<RecordDraft>();
  const [confirmation, setConfirmation] = useState<Confirmation>();
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [confirmError, setConfirmError] = useState('');
  const [approvalBusy, setApprovalBusy] = useState(false);
  const [approvalError, setApprovalError] = useState('');
  const [notice, setNotice] = useState<Notice>();
  const [enrichment,setEnrichment]=useState<Account>();
  const [callWorkspace,setCallWorkspace]=useState<Engagement>();
  const [approvalQueue,setApprovalQueue]=useState<Extract<RunEvent,{type:'approval'}>[]>(()=>initial.jobs.flatMap((job)=>job.approval?[job.approval]:[]));
  const currentApproval=approvalQueue[0];
  const restoredRunId=active?.restored?active.request.runId:undefined;
  const selectedPage = navigation.find((item) => item.id === page) ?? navigation[0];
  const workspace = state.workspace;

  useEffect(() => api.onRunEvent((event) => {
    if(event.type==='approval'){
      void client.request(`/jobs/${event.runId}`,jobSummarySchema).then((result)=>{
        if(result.ok&&result.value.status==='waiting_approval'&&result.value.approval?.callId===event.callId)setApprovalQueue((current)=>current.some((item)=>item.callId===event.callId)?current:[...current,event]);
      });
    }else setApprovalQueue((current)=>current.filter((item)=>item.runId!==event.runId));
    setActive((current) => {
      if (!current || event.runId !== current.request.runId) return current;
      if (event.type === 'approval') return { ...current, approval: event, progress: 'Waiting for your tool approval...' };
      return { ...current, progress: event.message, approval: undefined };
    });
  }), [api]);
  useEffect(() => { document.getElementById('page-heading')?.focus(); }, [page]);
  useEffect(()=>{
    if(!restoredRunId)return;
    let alive=true;let polling=false;
    const reconcile=async()=>{
      if(polling)return;polling=true;
      try{
        const job=await client.request(`/jobs/${restoredRunId}`,jobSummarySchema);if(!alive)return;
        if(!job.ok){setNotice({error:true,message:job.error.message});return;}
        if(['completed','failed','cancelled'].includes(job.value.status)){
          const next=await api.load();if(!alive)return;
          if(next.ok)setState((current)=>next.value.workspace.revision>=current.workspace.revision?next.value:current);
          setActive((current)=>current?.request.runId===job.value.id?undefined:current);
          if(job.value.error)setNotice({error:true,message:job.value.error.message});
        }else setActive((current)=>current?.request.runId===job.value.id?{...current,progress:job.value.progress,approval:job.value.approval}:current);
      }finally{polling=false;}
    };
    const timer=setInterval(()=>{void reconcile();},1500);void reconcile();
    return()=>{alive=false;clearInterval(timer);};
  },[restoredRunId,api]);

  function applyState(next: AppState) {
    setState((current) => next.workspace.revision >= current.workspace.revision ? next : current);
  }
  function report<T>(result: Result<T>, success?: string) {
    if (!result.ok) setNotice({ error: true, message: `${result.error.code}: ${result.error.message}` });
    else if (success) setNotice({ error: false, message: success });
  }
  async function mutate(mutation: Mutation): Promise<Result<AppState>> {
    const result = await clientRequest(() => api.mutate(mutation));
    if (result.ok) {
      applyState(result.value);
      if (mutation.type === 'save-account' && !mutation.id) {
        const previousIds = new Set(workspace.accounts.map((account) => account.id));
        const created = result.value.workspace.accounts.find((account) => !previousIds.has(account.id));
        if (created) { setAccountId(created.id); setThreadId(undefined); }
      }
      if (mutation.type === 'delete' && mutation.entity === 'account' && mutation.id === accountId) {
        setAccountId(undefined); setThreadId(undefined);
      }
      setNotice({ error: false, message: mutation.type === 'delete' ? 'Record deleted.' : 'Changes saved.' });
    }
    return result;
  }
  async function saveProvider(input: ProviderSave): Promise<Result<AppState>> {
    const result = await clientRequest(() => api.saveProvider(input));
    if (result.ok) { applyState(result.value); setProviderId(input.config.id); setNotice({ error: false, message: 'Provider saved. Choose it in the assistant when ready to run.' }); }
    else report(result);
    return result;
  }
  async function saveConnector(input: ConnectorSave): Promise<Result<AppState>> {
    const result = await clientRequest(() => api.saveConnector(input));
    if (result.ok) {
      applyState(result.value);
      if (!input.config.enabled) setConnectorIds((current) => current.filter((id) => id !== input.config.id));
      setNotice({ error: false, message: 'Connector settings saved.' });
    }
    else report(result);
    return result;
  }
  function selectAccount(id: string) {
    if (active) return;
    setAccountId(id || undefined);
    setThreadId(undefined);
  }
  const actions: ViewActions = {
    edit: (draft) => {
      if (active) { setNotice({ error: true, message: 'Finish or cancel the active run before editing records.' }); return; }
      if ((draft.kind === 'opportunity' || draft.kind === 'engagement') && !workspace.accounts.length) {
        setNotice({ error: false, message: 'Add an account first so this record has a working context.' });
        setEditor({ kind: 'account' });
      } else setEditor(draft);
    },
    remove: (entity, id, label) => { setConfirmError(''); setConfirmation({ kind: 'record', entity, id, label }); },
    selectAccount,
    usePlaybook: (id) => { setPlaybookId(id); setThreadId(undefined); setPage('assistant'); },
    toggleTask: (task) => {
      void mutate({ ...task, type: 'save-task', status: task.status === 'open' ? 'done' : 'open' }).then((result) => report(result));
    },
    copy: (text) => { void clientRequest(() => api.copyText(text)).then((result) => report(result, 'Draft copied.')); },
    exportArtifact: (id) => { void clientRequest(() => api.exportArtifact(id)).then((result) => report(result, result.ok && result.value ? 'Markdown exported.' : 'Export cancelled.')); },
    openLink: (url) => {
      let destination:URL;try{destination=new URL(url,location.origin);}catch{setNotice({error:true,message:'This link is invalid.'});return;}
      const feature=navigation.find((item)=>item.id===destination.searchParams.get('view'));
      if(destination.origin===location.origin&&destination.pathname==='/'&&feature){
        const customer=destination.searchParams.get('account');
        if(customer&&!workspace.accounts.some((row)=>row.id===customer)){setNotice({error:true,message:'This linked customer is no longer available in the workspace.'});return;}
        if(customer&&customer!==accountId){if(active){setNotice({error:true,message:'Finish or cancel the current research before changing its customer scope.'});return;}selectAccount(customer);}
        setPage(feature.id);return;
      }
      void clientRequest(() => api.openLink(destination.toString())).then((result) => report(result));
    },
    enrich:(account)=>setEnrichment(account),
    callWorkspace:(call)=>setCallWorkspace(call),
  };

  async function confirmDelete() {
    if (!confirmation) return;
    setConfirmBusy(true); setConfirmError('');
    if (confirmation.kind === 'record') {
      const result = await mutate({ type: 'delete', entity: confirmation.entity, id: confirmation.id });
      if (result.ok) setConfirmation(undefined);
      else setConfirmError(result.error.message);
    } else {
      const result = await clientRequest(() => confirmation.kind === 'provider' ? api.removeProvider(confirmation.id) : api.removeConnector(confirmation.id));
      if (result.ok) {
        applyState(result.value);
        if (confirmation.kind === 'provider' && providerId === confirmation.id) setProviderId('');
        if (confirmation.kind === 'connector') setConnectorIds((current) => current.filter((id) => id !== confirmation.id));
        setConfirmation(undefined);
        setNotice({ error: false, message: 'Configuration and saved credential deleted.' });
      } else setConfirmError(result.error.message);
    }
    setConfirmBusy(false);
  }
  async function runAssistant() {
    if (active) return;
    if (!providerId || !prompt.trim()) { setNotice({ error: true, message: 'Choose a model provider and enter a request.' }); return; }
    const chosen=state.providers.find((row)=>row.id===providerId)?.toolsEnabled===false?[]:allTools?state.connectors.filter((row)=>row.enabled&&(row.kind==='mcp'||row.kind==='issues')).map((row)=>row.id):connectorIds;
    if(chosen.length>20){setNotice({error:true,message:'Select at most 20 integrations for one research run.'});return;}
    const request = {
      runId: crypto.randomUUID(), threadId: threadId ?? crypto.randomUUID(), accountId, providerId,
      playbookId: playbookId || undefined, prompt: prompt.trim(), connectorIds:chosen,workflow:'research' as const,
    };
    setThreadId(request.threadId); setPrompt(''); setNotice(undefined);
    setApprovalError('');
    setActive({ request, progress: 'Preparing the selected account context...' });
    const result = await clientRequest(() => api.run(request));
    if (result.ok) {
      applyState(result.value);
      setNotice({ error: false, message: request.playbookId ? 'Playbook draft saved. Review it in Drafts before sending.' : 'Conversation saved.' });
    } else {
      setPrompt(request.prompt);
      const reloaded = await clientRequest(() => api.load());
      if (reloaded.ok) applyState(reloaded.value);
      setNotice({
        error: result.error.code !== 'OFE_CANCELLED' || !reloaded.ok,
        message: `${result.error.code}: ${result.error.message}${reloaded.ok ? '' : ` Workspace reload also failed (${reloaded.error.code}): ${reloaded.error.message}`}`,
      });
    }
    setActive((current) => current?.request.runId === request.runId ? undefined : current);
  }
  async function cancelRun(requestedId?:string) {
    const runId=requestedId??active?.request.runId;
    if(!runId)return;
    const result = await clientRequest(() => api.cancelRun(runId));
    if (!result.ok) report(result);
    else {setApprovalQueue((current)=>current.filter((item)=>item.runId!==runId));setActive((current) => current?.request.runId === runId ? { ...current, approval: undefined, progress: 'Cancelling and disconnecting tools...' } : current);}
  }
  async function decideTool(approved: boolean) {
    const approval = currentApproval;
    if (!approval) return;
    setApprovalBusy(true); setApprovalError('');
    const result = await clientRequest(() => api.decideTool(approval.runId, approval.callId, approved));
    setApprovalBusy(false);
    if (!result.ok) setApprovalError(result.error.message);
    else {setApprovalQueue((current)=>current.filter((item)=>item.callId!==approval.callId));setActive((current) => current?.approval?.callId === approval.callId ? { ...current, approval: undefined, progress: approved ? 'Running the approved tool...' : 'Tool denied. Finishing cleanup...' } : current);}
  }
  const scope = <T extends { accountId?: string }>(records: T[]) => accountId ? records.filter((item) => item.accountId === accountId) : records;

  return <div className="app-shell">
    <a href="#main-content" className="skip-link">Skip to main content</a>
    <aside className="sidebar">
      <div className="brand"><span className="brand-mark">ofe</span><div><strong>Open Field Engineer</strong><span>Pre-sales / post-sales</span></div></div>
      <nav aria-label="Main navigation">{navigation.map(({ id, label, icon: Icon }) => <button key={id} type="button" className={page === id ? 'nav-item active' : 'nav-item'} aria-current={page === id ? 'page' : undefined} onClick={() => setPage(id)}><Icon size={19} aria-hidden="true" />{label}</button>)}</nav>
      <div className="sidebar-bottom"><div className="local-status"><HardDrive size={17} aria-hidden="true" /><span>{state.workspaceName}</span></div><p>{session.user.displayName} / {state.role}</p><p>{active ? 'Server task continues while you navigate.' : 'Provider keys and records stay on your server.'}</p><button className="button secondary small" type="button" onClick={signOut}>Sign out</button><small>Open Field Engineer {state.version}</small></div>
    </aside>
    <div className="workspace-shell">
      <header className="topbar"><div><h1 id="page-heading" tabIndex={-1}>{selectedPage.label}</h1><p>{selectedPage.description}</p></div><div className="topbar-selectors">
        <label className="context-select"><span>Workspace</span><select value={state.workspaceId} onChange={(event) => switchWorkspace(event.target.value)}>{session.workspaces.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <label className="context-select"><span>Working account</span><select value={accountId ?? ''} disabled={Boolean(active)} onChange={(event) => selectAccount(event.target.value)}><option value="">All workspace customers / shared research</option>{workspace.accounts.map((account) => <option value={account.id} key={account.id}>{account.name}</option>)}</select></label>
      </div></header>
      {notice && <div className={`notice ${notice.error ? 'notice-error' : ''}`} role={notice.error ? 'alert' : 'status'}><span>{notice.message}</span><button className="icon-button" type="button" aria-label="Dismiss notification" onClick={() => setNotice(undefined)}><X size={17} aria-hidden="true" /></button></div>}
      <main id="main-content" tabIndex={-1}>
        {page === 'overview' && <Dashboard workspace={workspace} accountId={accountId} actions={actions} />}
        {page === 'career' && <Suspense fallback={<p role="status">Loading private Career workspace...</p>}><Career state={state} onOpenLink={actions.openLink}/></Suspense>}
        {page === 'accounts' && <AccountsView accounts={workspace.accounts} catalog={state.catalog} selectedId={accountId} actions={actions} />}
        {page === 'pipeline' && <PipelineView opportunities={scope(workspace.opportunities)} accounts={workspace.accounts} actions={actions} />}
        {page === 'engagements' && <EngagementsView engagements={scope(workspace.engagements)} accounts={workspace.accounts} actions={actions} />}
        {page==='vault'&&<Suspense fallback={<p role="status">Loading workspace vault...</p>}><NoteVault state={state} onOpenLink={actions.openLink}/></Suspense>}
        {page==='followups'&&<Followups state={state} onOpenLink={actions.openLink}/>}
        {page==='feedback'&&<Feedback state={state} onOpenLink={actions.openLink}/>}
        {page==='releases'&&<Suspense fallback={<p role="status">Loading release feeds...</p>}><Releases onOpenLink={actions.openLink}/></Suspense>}
        {page==='week'&&<Suspense fallback={<p role="status">Loading private calendar workspace...</p>}><WorkWeek/></Suspense>}
        {page==='reminders'&&<Suspense fallback={<p role="status">Loading reminders and schedules...</p>}><Reminders/></Suspense>}
        {page==='rfi'&&<Suspense fallback={<p role="status">Loading RFI workspaces...</p>}><RfiWorkspace state={state} onOpenLink={actions.openLink}/></Suspense>}
        {page==='memory'&&<Suspense fallback={<p role="status">Loading private memory...</p>}><Memory state={state}/></Suspense>}
        {page==='events'&&<Suspense fallback={<p role="status">Loading events and analytics...</p>}><EventsAnalytics state={state}/></Suspense>}
        {page==='runs'&&<Suspense fallback={<p role="status">Loading server tasks...</p>}><TaskCenter/></Suspense>}
        {page === 'tasks' && <TasksView tasks={scope(workspace.tasks)} accounts={workspace.accounts} actions={actions} />}
        {page === 'drafts' && <DraftsView artifacts={scope(workspace.artifacts)} accounts={workspace.accounts} actions={actions} />}
        {page === 'assistant' && <Assistant state={state} accountId={accountId} providerId={providerId} threadId={threadId} playbookId={playbookId} prompt={prompt} connectorIds={connectorIds} active={active} allTools={allTools} setAllTools={setAllTools}
          setProvider={(id) => {
            setProviderId(id);
            if (state.providers.find((provider) => provider.id === id)?.toolsEnabled === false) setConnectorIds([]);
          }}
          setThread={(id) => { setThreadId(id); }} setPlaybook={setPlaybookId} setPrompt={setPrompt} setConnectorIds={setConnectorIds}
          run={() => { void runAssistant(); }} cancel={() => { void cancelRun(); }} configure={() => setPage('settings')} openLink={actions.openLink} />}
        {page === 'settings' && <Settings state={state} actions={{
          saveProvider, saveConnector,applyState,
          removeProvider: (id) => { setConfirmError(''); setConfirmation({ kind: 'provider', id, label: state.providers.find((provider) => provider.id === id)?.label ?? 'Provider' }); },
          removeConnector: (id) => { setConfirmError(''); setConfirmation({ kind: 'connector', id, label: state.connectors.find((connector) => connector.id === id)?.label ?? 'Connector' }); },
          listModels: async (id) => { const result = await clientRequest(() => api.listModels(id)); report(result); return result; },
          discoverTools: async (id) => {
            const result=await clientRequest(()=>api.discoverTools(id));report(result);
            if(result.ok){const refreshed=await api.load();if(refreshed.ok)applyState(refreshed.value);else report(refreshed);}
            return result;
          },
          authorizeConnector: (id) => { void api.authorizeConnector(id).then((result) => { if (result.ok) location.assign(result.value.url); else report(result); }); },
          disconnectConnector: (id) => { void api.disconnectConnector(id).then((result) => { if (result.ok) applyState(result.value); report(result); }); },
          invite: (email, role) => client.invite(email, role),
          linkSso: () => { void client.startSso(undefined, true).then((result) => { if (result.ok) location.assign(result.value.url); else report(result); }); },
          exportWorkspace: () => { void clientRequest(() => api.exportWorkspace()).then((result) => report(result, result.ok && result.value ? 'Core workspace exported without credentials.' : 'Export cancelled.')); },
        }} />}
      </main>
    </div>
    {editor && <RecordEditor draft={editor} accounts={workspace.accounts} catalog={state.catalog} accountId={accountId} onSave={mutate} onClose={() => setEditor(undefined)} />}
    {enrichment&&<CrmEnrichment account={enrichment} state={state} onChange={applyState} onClose={()=>setEnrichment(undefined)}/>}
    {callWorkspace&&<CallWorkspace call={callWorkspace} state={state} onChange={applyState} onClose={()=>setCallWorkspace(undefined)}/>}
    {confirmation && <Modal title={`Delete ${confirmation.label}?`} onClose={() => setConfirmation(undefined)} busy={confirmBusy}>
      <div className="form-stack"><p>{confirmation.kind === 'record' && confirmation.entity === 'account' ? 'This deletes the account and linked calls, transcripts, follow-ups, feedback, RFI workspaces, database notes, opportunities, tasks, drafts, conversations and source-backed memory. Vault files remain suppressed from re-import. This cannot be undone.' : confirmation.kind === 'record' ? 'This permanently deletes the selected server record. This cannot be undone.' : 'This deletes the configuration and its saved credential, and cancels any run using it. Environment variables are not changed.'}</p>
        {confirmError && <p role="alert" className="form-error">{confirmError}</p>}
        <footer className="modal-footer"><button className="button secondary" type="button" disabled={confirmBusy} onClick={() => setConfirmation(undefined)}>Cancel</button><button className="button danger" type="button" disabled={confirmBusy} onClick={() => { void confirmDelete(); }}>{confirmBusy ? 'Deleting...' : 'Delete permanently'}</button></footer>
      </div>
    </Modal>}
    {currentApproval && <Modal title="Approve this external tool call?" onClose={() => { void cancelRun(currentApproval.runId); }} busy={approvalBusy} wide>
      <div className="form-stack"><div className="approval-heading"><ShieldCheck size={24} aria-hidden="true" /><div><strong>{currentApproval.connector}</strong><p>{currentApproval.tool}</p></div></div>
        <p>These exact arguments will be sent to the connector. The server may read or change external state. A read-only annotation is not an enforcement guarantee.</p>
        <p className="help warning-text">An approved external action may persist even if this run later fails or is cancelled. Cancellation cannot undo it.</p>
        <pre className="approval-arguments">{currentApproval.arguments}</pre>{approvalError && <p role="alert" className="form-error">{approvalError}</p>}
        <footer className="modal-footer"><button className="button secondary" type="button" disabled={approvalBusy} onClick={() => { void decideTool(false); }}>Deny and stop</button><button className="button" type="button" disabled={approvalBusy} onClick={() => { void decideTool(true); }}>Approve this call</button></footer>
      </div>
    </Modal>}
  </div>;
}
