import { useEffect, useState } from 'react';
import { ArrowRight, Building2, FileText, HardDrive, LayoutDashboard, ListChecks, MessageSquare, Settings2, ShieldCheck, TrendingUp, X } from 'lucide-react';
import { desktopRequest } from './lib';
import type { AppState, ConnectorSave, DesktopBridge, Entity, Mutation, ProviderSave, Result } from './shared/contracts';
import { Assistant, type ActiveAssistantRun } from './components/Assistant';
import { Modal } from './components/Modal';
import { RecordEditor, type RecordDraft } from './components/RecordEditor';
import { Settings } from './components/Settings';
import { AccountsView, Dashboard, DraftsView, EngagementsView, PipelineView, TasksView, type ViewActions } from './components/WorkspaceViews';

const navigation = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard, description: 'Evidence, progress, and the next decision.' },
  { id: 'accounts', label: 'Accounts', icon: Building2, description: 'Customer goals and technical working context.' },
  { id: 'pipeline', label: 'Pipeline', icon: TrendingUp, description: 'Track opportunities from discovery to decision.' },
  { id: 'engagements', label: 'Engagements', icon: MessageSquare, description: 'Recorded conversations become reusable evidence.' },
  { id: 'tasks', label: 'Next steps', icon: ListChecks, description: 'Keep the next action visible and owned.' },
  { id: 'drafts', label: 'Drafts', icon: FileText, description: 'Saved playbook output, ready for human review.' },
  { id: 'assistant', label: 'Field assistant', icon: ArrowRight, description: 'A scoped harness for your pre-sales and post-sales work.' },
  { id: 'settings', label: 'Settings', icon: Settings2, description: 'Your model, your keys, your integration choices.' },
] as const;
type Page = typeof navigation[number]['id'];
type Confirmation =
  | { kind: 'record'; entity: Entity; id: string; label: string }
  | { kind: 'provider' | 'connector'; id: string; label: string };
interface Notice { message: string; error: boolean }

export function App() {
  const bridge = window.fieldEngineer;
  const [initial, setInitial] = useState<AppState>();
  const [error, setError] = useState('');
  useEffect(() => {
    if (!bridge) return;
    let mounted = true;
    void desktopRequest(() => bridge.load()).then((result) => {
      if (!mounted) return;
      if (result.ok) setInitial(result.value);
      else setError(`${result.error.code}: ${result.error.message}`);
    });
    return () => { mounted = false; };
  }, [bridge]);
  if (!bridge) return <div className="startup-screen"><span className="brand-mark">ofe</span><h1>Open Field Engineer</h1><p>The desktop bridge is unavailable. Start the Electron app with <code>npm run dev</code> or open a packaged app. The renderer does not run as a standalone web app.</p></div>;
  if (error) return <div className="startup-screen"><h1>Could not open the workspace</h1><p role="alert">{error}</p><button type="button" className="button" onClick={() => window.location.reload()}>Retry</button></div>;
  if (!initial) return <div className="startup-screen" role="status"><span className="brand-mark">ofe</span><p>Opening your local workspace...</p></div>;
  return <Workbench bridge={bridge} initial={initial} />;
}

function Workbench({ bridge, initial }: { bridge: DesktopBridge; initial: AppState }) {
  const [state, setState] = useState(initial);
  const [page, setPage] = useState<Page>('overview');
  const [accountId, setAccountId] = useState<string>();
  const [providerId, setProviderId] = useState('');
  const [threadId, setThreadId] = useState<string>();
  const [playbookId, setPlaybookId] = useState('');
  const [prompt, setPrompt] = useState('');
  const [connectorIds, setConnectorIds] = useState<string[]>([]);
  const [active, setActive] = useState<ActiveAssistantRun>();
  const [editor, setEditor] = useState<RecordDraft>();
  const [confirmation, setConfirmation] = useState<Confirmation>();
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [confirmError, setConfirmError] = useState('');
  const [approvalBusy, setApprovalBusy] = useState(false);
  const [approvalError, setApprovalError] = useState('');
  const [notice, setNotice] = useState<Notice>();
  const selectedPage = navigation.find((item) => item.id === page) ?? navigation[0];
  const workspace = state.workspace;

  useEffect(() => bridge.onRunEvent((event) => {
    setActive((current) => {
      if (!current || event.runId !== current.request.runId) return current;
      if (event.type === 'approval') return { ...current, approval: event, progress: 'Waiting for your tool approval...' };
      return { ...current, progress: event.message, approval: undefined };
    });
  }), [bridge]);
  useEffect(() => { document.getElementById('page-heading')?.focus(); }, [page]);

  function applyState(next: AppState) {
    setState((current) => next.workspace.revision >= current.workspace.revision ? next : current);
  }
  function report<T>(result: Result<T>, success?: string) {
    if (!result.ok) setNotice({ error: true, message: `${result.error.code}: ${result.error.message}` });
    else if (success) setNotice({ error: false, message: success });
  }
  async function mutate(mutation: Mutation): Promise<Result<AppState>> {
    const result = await desktopRequest(() => bridge.mutate(mutation));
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
    const result = await desktopRequest(() => bridge.saveProvider(input));
    if (result.ok) { applyState(result.value); setProviderId(input.config.id); setNotice({ error: false, message: 'Provider saved. Choose it in the assistant when ready to run.' }); }
    else report(result);
    return result;
  }
  async function saveConnector(input: ConnectorSave): Promise<Result<AppState>> {
    const result = await desktopRequest(() => bridge.saveConnector(input));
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
    copy: (text) => { void desktopRequest(() => bridge.copyText(text)).then((result) => report(result, 'Draft copied.')); },
    exportArtifact: (id) => { void desktopRequest(() => bridge.exportArtifact(id)).then((result) => report(result, result.ok && result.value ? 'Markdown exported.' : 'Export cancelled.')); },
    openLink: (url) => { void desktopRequest(() => bridge.openLink(url)).then((result) => report(result)); },
  };

  async function confirmDelete() {
    if (!confirmation) return;
    setConfirmBusy(true); setConfirmError('');
    if (confirmation.kind === 'record') {
      const result = await mutate({ type: 'delete', entity: confirmation.entity, id: confirmation.id });
      if (result.ok) setConfirmation(undefined);
      else setConfirmError(result.error.message);
    } else {
      const result = await desktopRequest(() => confirmation.kind === 'provider' ? bridge.removeProvider(confirmation.id) : bridge.removeConnector(confirmation.id));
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
    const request = {
      runId: crypto.randomUUID(), threadId: threadId ?? crypto.randomUUID(), accountId, providerId,
      playbookId: playbookId || undefined, prompt: prompt.trim(), connectorIds,
    };
    setThreadId(request.threadId); setPrompt(''); setNotice(undefined);
    setApprovalError('');
    setActive({ request, progress: 'Preparing the selected account context...' });
    const result = await desktopRequest(() => bridge.run(request));
    if (result.ok) {
      applyState(result.value);
      setNotice({ error: false, message: request.playbookId ? 'Playbook draft saved. Review it in Drafts before sending.' : 'Conversation saved.' });
    } else {
      setPrompt(request.prompt);
      const reloaded = await desktopRequest(() => bridge.load());
      if (reloaded.ok) applyState(reloaded.value);
      setNotice({
        error: result.error.code !== 'OFE_CANCELLED' || !reloaded.ok,
        message: `${result.error.code}: ${result.error.message}${reloaded.ok ? '' : ` Workspace reload also failed (${reloaded.error.code}): ${reloaded.error.message}`}`,
      });
    }
    setActive((current) => current?.request.runId === request.runId ? undefined : current);
  }
  async function cancelRun() {
    if (!active) return;
    const runId = active.request.runId;
    const result = await desktopRequest(() => bridge.cancelRun(runId));
    if (!result.ok) report(result);
    else setActive((current) => current?.request.runId === runId ? { ...current, approval: undefined, progress: 'Cancelling and disconnecting tools...' } : current);
  }
  async function decideTool(approved: boolean) {
    const approval = active?.approval;
    if (!approval) return;
    setApprovalBusy(true); setApprovalError('');
    const result = await desktopRequest(() => bridge.decideTool(approval.runId, approval.callId, approved));
    setApprovalBusy(false);
    if (!result.ok) setApprovalError(result.error.message);
    else setActive((current) => current?.approval?.callId === approval.callId ? { ...current, approval: undefined, progress: approved ? 'Running the approved tool...' : 'Tool denied. Finishing cleanup...' } : current);
  }
  const scope = <T extends { accountId?: string }>(records: T[]) => accountId ? records.filter((item) => item.accountId === accountId) : records;

  return <div className="app-shell">
    <a href="#main-content" className="skip-link">Skip to main content</a>
    <aside className="sidebar">
      <div className="brand"><span className="brand-mark">ofe</span><div><strong>Open Field Engineer</strong><span>Pre-sales / post-sales</span></div></div>
      <nav aria-label="Main navigation">{navigation.map(({ id, label, icon: Icon }) => <button key={id} type="button" className={page === id ? 'nav-item active' : 'nav-item'} aria-current={page === id ? 'page' : undefined} disabled={Boolean(active)} onClick={() => setPage(id)}><Icon size={19} aria-hidden="true" />{label}</button>)}</nav>
      <div className="sidebar-bottom"><div className="local-status"><HardDrive size={17} aria-hidden="true" /><span>Local workspace</span></div><p>{active ? 'Finish or cancel the active run to navigate.' : 'No vendor sign-in. No background data collection.'}</p><small>Open Field Engineer {state.version}</small></div>
    </aside>
    <div className="workspace-shell">
      <header className="topbar"><div><h1 id="page-heading" tabIndex={-1}>{selectedPage.label}</h1><p>{selectedPage.description}</p></div><label className="context-select"><span>Working account</span><select value={accountId ?? ''} disabled={Boolean(active)} onChange={(event) => selectAccount(event.target.value)}><option value="">All local records / no assistant account</option>{workspace.accounts.map((account) => <option value={account.id} key={account.id}>{account.name}</option>)}</select></label></header>
      {notice && <div className={`notice ${notice.error ? 'notice-error' : ''}`} role={notice.error ? 'alert' : 'status'}><span>{notice.message}</span><button className="icon-button" type="button" aria-label="Dismiss notification" onClick={() => setNotice(undefined)}><X size={17} aria-hidden="true" /></button></div>}
      <main id="main-content" tabIndex={-1}>
        {page === 'overview' && <Dashboard workspace={workspace} accountId={accountId} actions={actions} />}
        {page === 'accounts' && <AccountsView accounts={workspace.accounts} selectedId={accountId} actions={actions} />}
        {page === 'pipeline' && <PipelineView opportunities={scope(workspace.opportunities)} accounts={workspace.accounts} actions={actions} />}
        {page === 'engagements' && <EngagementsView engagements={scope(workspace.engagements)} accounts={workspace.accounts} actions={actions} />}
        {page === 'tasks' && <TasksView tasks={scope(workspace.tasks)} accounts={workspace.accounts} actions={actions} />}
        {page === 'drafts' && <DraftsView artifacts={scope(workspace.artifacts)} accounts={workspace.accounts} actions={actions} />}
        {page === 'assistant' && <Assistant state={state} accountId={accountId} providerId={providerId} threadId={threadId} playbookId={playbookId} prompt={prompt} connectorIds={connectorIds} active={active}
          setProvider={(id) => {
            setProviderId(id);
            if (state.providers.find((provider) => provider.id === id)?.toolsEnabled === false) setConnectorIds([]);
          }}
          setThread={(id) => { setThreadId(id); }} setPlaybook={setPlaybookId} setPrompt={setPrompt} setConnectorIds={setConnectorIds}
          run={() => { void runAssistant(); }} cancel={() => { void cancelRun(); }} configure={() => setPage('settings')} openLink={actions.openLink} />}
        {page === 'settings' && <Settings state={state} actions={{
          saveProvider, saveConnector,
          removeProvider: (id) => { setConfirmError(''); setConfirmation({ kind: 'provider', id, label: state.providers.find((provider) => provider.id === id)?.label ?? 'Provider' }); },
          removeConnector: (id) => { setConfirmError(''); setConfirmation({ kind: 'connector', id, label: state.connectors.find((connector) => connector.id === id)?.label ?? 'Connector' }); },
          listModels: async (id) => { const result = await desktopRequest(() => bridge.listModels(id)); report(result); return result; },
          discoverTools: async (id) => { const result = await desktopRequest(() => bridge.discoverTools(id)); report(result); return result; },
          exportWorkspace: () => { void desktopRequest(() => bridge.exportWorkspace()).then((result) => report(result, result.ok && result.value ? 'Workspace exported without credentials.' : 'Export cancelled.')); },
        }} />}
      </main>
    </div>
    {editor && <RecordEditor draft={editor} accounts={workspace.accounts} accountId={accountId} onSave={mutate} onClose={() => setEditor(undefined)} />}
    {confirmation && <Modal title={`Delete ${confirmation.label}?`} onClose={() => setConfirmation(undefined)} busy={confirmBusy}>
      <div className="form-stack"><p>{confirmation.kind === 'record' && confirmation.entity === 'account' ? 'This deletes the account and all linked notes, opportunities, next steps, drafts and conversations. This cannot be undone.' : confirmation.kind === 'record' ? 'This permanently deletes the selected local record. This cannot be undone.' : 'This deletes the configuration and its saved credential, and cancels any run using it. Environment variables are not changed.'}</p>
        {confirmError && <p role="alert" className="form-error">{confirmError}</p>}
        <footer className="modal-footer"><button className="button secondary" type="button" disabled={confirmBusy} onClick={() => setConfirmation(undefined)}>Cancel</button><button className="button danger" type="button" disabled={confirmBusy} onClick={() => { void confirmDelete(); }}>{confirmBusy ? 'Deleting...' : 'Delete permanently'}</button></footer>
      </div>
    </Modal>}
    {active?.approval && <Modal title="Approve this external tool call?" onClose={() => { void cancelRun(); }} busy={approvalBusy} wide>
      <div className="form-stack"><div className="approval-heading"><ShieldCheck size={24} aria-hidden="true" /><div><strong>{active.approval.connector}</strong><p>{active.approval.tool}</p></div></div>
        <p>These exact arguments will be sent to the connector. The server may read or change external state. A read-only annotation is not an enforcement guarantee.</p>
        <p className="help warning-text">An approved external action may persist even if this run later fails or is cancelled. Cancellation cannot undo it.</p>
        <pre className="approval-arguments">{active.approval.arguments}</pre>{approvalError && <p role="alert" className="form-error">{approvalError}</p>}
        <footer className="modal-footer"><button className="button secondary" type="button" disabled={approvalBusy} onClick={() => { void decideTool(false); }}>Deny and stop</button><button className="button" type="button" disabled={approvalBusy} onClick={() => { void decideTool(true); }}>Approve this call</button></footer>
      </div>
    </Modal>}
  </div>;
}
