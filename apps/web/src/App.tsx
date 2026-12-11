import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {Activity,Bell, CircleHelp,LockKeyhole,Menu,Settings2,ShieldCheck,X} from 'lucide-react';
import { clientRequest } from './lib';
import type { Account,AppState, AuthSession, ConnectorSave, FieldClient, Entity,Engagement, Mutation, ProviderSave, Result,RunEvent } from '@ofe/contracts';
import {jobSummarySchema} from '@ofe/contracts/runtime';
import { client } from './api';
import { Login } from './components/Login';
import {InitialPasswordChange} from './components/InitialPasswordChange';
import {WorkspaceInvitation} from './components/WorkspaceInvitation';
import type {ActiveAssistantRun} from './components/Assistant';
import { Modal } from './components/Modal';
import type {RecordDraft} from './components/RecordEditor';
import { AccountsView, Dashboard, DraftsView, EngagementsView, PipelineView, TasksView, type ViewActions } from './components/WorkspaceViews';
import {accountScopedPages,navigation,privatePages,type Page} from './navigation';
import {lower,personaView,PersonaProvider,withArticle} from './personas';
import {WorkspaceNavigation} from './components/WorkspaceNavigation';
import {AppLogo} from './components/AppLogo';
import {DemoWorkspaceControls} from './components/DemoWorkspaceControls';
import {ExperienceControls} from './components/ExperienceControls';
import {uiExperienceSchema,notificationSchema,notificationInputSchema,shortcutActions,careerIntent,isViewEnabled} from '@ofe/contracts/domain';
import {appErrorSchema} from '@ofe/contracts/runtime';
import {z} from 'zod';
const initialPage=():Page=>navigation.find((item)=>item.id===new URL(location.href).searchParams.get('view'))?.id??'overview';
const Career=lazy(()=>import('./components/Career'));
const Followups=lazy(()=>import('./components/TranscriptOutputs').then(module=>({default:module.Followups})));
const Feedback=lazy(()=>import('./components/TranscriptOutputs').then(module=>({default:module.Feedback})));
const CrmEnrichment=lazy(()=>import('./components/CrmEnrichment').then(module=>({default:module.CrmEnrichment})));
const CallWorkspace=lazy(()=>import('./components/CallWorkspace').then(module=>({default:module.CallWorkspace})));
const NoteVault=lazy(()=>import('./components/NoteVault'));
const TaskCenter=lazy(()=>import('./components/TaskCenter'));
const Releases=lazy(()=>import('./components/Releases'));
const WorkWeek=lazy(()=>import('./components/WorkWeek'));
const Reminders=lazy(()=>import('./components/Reminders'));
const RfiWorkspace=lazy(()=>import('./components/RfiWorkspace'));
const Memory=lazy(()=>import('./components/Memory'));
const EventsAnalytics=lazy(()=>import('./components/EventsAnalytics'));
const CfpSuggestions=lazy(()=>import('./components/CfpSuggestions'));
const Tickets=lazy(()=>import('./components/Tickets'));
const Demos=lazy(()=>import('./components/Demos'));
const SourceDiscovery=lazy(()=>import('./components/SourceDiscovery'));
const CustomerDataTools=lazy(()=>import('./components/CustomerDataTools'));
const Settings=lazy(()=>import('./components/Settings').then(module=>({default:module.Settings})));
const RecordEditor=lazy(()=>import('./components/RecordEditor').then(module=>({default:module.RecordEditor})));
const CallInventory=lazy(()=>import('./components/CallInventory'));
const AppHelp=lazy(()=>import('./components/AppHelp'));
const CompetitorReview=lazy(()=>import('./components/CompetitorReview'));
const DailyBriefs=lazy(()=>import('./components/DailyBriefs'));
const Assistant=lazy(()=>import('./components/Assistant').then(module=>({default:module.Assistant})));
type Confirmation =
  | { kind: 'record'; entity: Entity; id: string; label: string }
  | { kind: 'provider' | 'connector'; id: string; label: string };
interface Notice { message: string; error: boolean }
function workspaceHint(){
  const url=new URL(location.href),hint=url.searchParams.get('workspace')??localStorage.getItem('ofe.workspaceId');
  if(url.searchParams.has('workspace')){url.searchParams.delete('workspace');history.replaceState(history.state,'',`${url.pathname}${url.search}${url.hash}`);}
  return hint;
}

export function App() {
  const [initial, setInitial] = useState<AppState>();
  const [session, setSession] = useState<AuthSession>();
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [workspaceNotice,setWorkspaceNotice]=useState<Notice>();
  const [invitation,setInvitation]=useState(()=>new URL(location.href).searchParams.get('invite')??undefined);
  const [invitationSignIn,setInvitationSignIn]=useState(false);
  const sessionRequest=useRef(0);
  useEffect(()=>{
    if(invitation===undefined)return;
    const url=new URL(location.href);url.searchParams.delete('invite');
    history.replaceState(history.state,'',`${url.pathname}${url.search}${url.hash}`);
  },[invitation]);
  useEffect(() => {
    let mounted=true;
    const request=++sessionRequest.current;
    const expired = () => { sessionRequest.current++;client.clear();setError('');setInitial(undefined);setSession(undefined);setReady(true); };
    void client.getSession().then(async (authenticated) => {
      if (!mounted||request!==sessionRequest.current) return;
      if (!authenticated.ok) {
        if (authenticated.error.code === 'OFE_AUTH_REQUIRED') { expired();return; }
        setError(authenticated.error.message);
        setReady(true); return;
      }
      if(invitation!==undefined||authenticated.value.user.passwordChangeRequired){
        client.configure(authenticated.value);setSession(authenticated.value);setInitial(undefined);setError('');setReady(true);return;
      }
      const selected=workspaceHint();
      const membership = authenticated.value.workspaces.find((item) => item.id === selected) ?? authenticated.value.workspaces[0];
      if (!membership) { setError('This account has no workspace membership. Ask an administrator for an invitation.'); setReady(true); return; }
      client.configure(authenticated.value, membership.id);
      const result = await client.load();
      if (!mounted||request!==sessionRequest.current) return;
      setSession(authenticated.value);
      if (result.ok) { setInitial(result.value);setError(''); } else setError(result.error.message);
      setReady(true);
    });
    window.addEventListener('ofe:auth-required', expired);
    return () => { mounted=false;window.removeEventListener('ofe:auth-required', expired); };
  }, [invitation]);
  async function signedIn(value: AuthSession, workspaceId?: string,warning?:string) {
    const request=++sessionRequest.current;
    if(invitation!==undefined||value.user.passwordChangeRequired){
      client.configure(value);setInitial(undefined);setSession(value);setError('');setReady(true);return;
    }
    const selected=workspaceId??workspaceHint();
    const workspace = value.workspaces.find((item) => item.id === selected) ?? value.workspaces[0];
    if (!workspace) { setError('This account has no workspace membership.'); return; }
    setInitial(undefined);setSession(value);
    client.configure(value, workspace.id);
    const result = await client.load();
    if(request!==sessionRequest.current)return;
    if (result.ok) { setSession(value); setInitial(result.value); setError('');setWorkspaceNotice(warning?{message:warning,error:true}:undefined); }
    else setError(result.error.message);
  }
  async function signOut() {
    const request=++sessionRequest.current;
    const result = await client.logout();
    if(request!==sessionRequest.current)return;
    if (!result.ok) { setError(result.error.message); return; }
    client.clear(); setInitial(undefined); setSession(undefined);
    if(invitation!==undefined)setInvitationSignIn(true);
  }
  function invitationFinished(value?:AuthSession,workspaceId?:string){
    sessionRequest.current++;
    if(value){
      const selected=workspaceId??workspaceHint(),membership=value.workspaces.find(workspace=>workspace.id===selected)??value.workspaces[0];
      client.configure(value,membership?.id);setSession(value);
    }else{client.clear();setSession(undefined);}
    setInitial(undefined);setError('');setWorkspaceNotice(undefined);setReady(false);setInvitation(undefined);
  }
  function invitationSignedOut(){
    sessionRequest.current++;client.clear();setInitial(undefined);setSession(undefined);setError('');setReady(true);setInvitationSignIn(true);
  }
  if (error) return <div className="startup-screen"><h1>Could not open the workspace</h1><p role="alert">{error}</p><button type="button" className="button" onClick={() => window.location.reload()}>Retry</button></div>;
  if (!ready) return <div className="startup-screen" role="status"><AppLogo/><p>Connecting to your server...</p></div>;
  if (!session) return <Login onLogin={(value) => { void signedIn(value); }} invitation={invitation} preferSignIn={invitationSignIn} onInvitationAccepted={value=>invitationFinished(value,value.workspaces[0]?.id)} onCancelInvitation={()=>invitationFinished()}/>;
  if(session.user.passwordChangeRequired)return <InitialPasswordChange onChanged={signedIn} onSignOut={()=>{void signOut();}}/>;
  if(invitation!==undefined)return <WorkspaceInvitation token={invitation} session={session} onAccepted={invitationFinished} onSignedOut={invitationSignedOut} onCanceled={invitationFinished}/>;
  if (!initial) return <div className="startup-screen" role="status">Opening the selected workspace...</div>;
  return <Workbench key={`${session.user.id}:${initial.workspaceId}:${initial.demo?.generation??0}`} api={client} initial={initial} session={session} initialNotice={workspaceNotice}
    signOut={() => { void signOut(); }} switchWorkspace={(id) => { void signedIn(session, id); }} demoOpened={signedIn} />;
}

function Workbench({ api, initial, session, signOut, switchWorkspace,demoOpened,initialNotice }: {
  api: FieldClient; initial: AppState; session: AuthSession; signOut(): void; switchWorkspace(id: string): void;
  demoOpened(session:AuthSession,workspaceId:string,warning?:string):Promise<void>;initialNotice?:Notice;
}) {
  const [state, setState] = useState(initial);
  const [requestedPage, setPage] = useState<Page>(initialPage);
  const [accountId, setAccountId] = useState<string|undefined>(()=>initial.workspace.accounts.find((row)=>row.id===new URL(location.href).searchParams.get('account'))?.id);
  const [demoCallId,setDemoCallId]=useState<string|undefined>(()=>initial.workspace.engagements.find(call=>call.id===new URL(location.href).searchParams.get('call'))?.id);
  const [providerId, setProviderId] = useState('');
  const [threadId, setThreadId] = useState<string>();
  const [playbookId, setPlaybookId] = useState('');
  const [prompt, setPrompt] = useState('');
  const [connectorIds, setConnectorIds] = useState<string[]>([]);
  const [allTools,setAllTools]=useState(false);
  const [readOnly,setReadOnly]=useState(true),[autoSources,setAutoSources]=useState(true),[reasoning,setReasoning]=useState(''),[maxTokens,setMaxTokens]=useState('');
  const [reasoningCapability,setReasoningCapability]=useState<import('@ofe/contracts/domain').ModelCapabilityRef>();
  const [active, setActive] = useState<ActiveAssistantRun | undefined>(() => {
    const job = initial.jobs.find((item) => ['assistant','chat','research','career-chat'].includes(item.kind)&&['queued','running','waiting_approval'].includes(item.status));
    return job ? { request: job.request, progress: job.progress, approval: job.approval,restored:true } : undefined;
  });
  const [editor, setEditor] = useState<RecordDraft>();
  const [confirmation, setConfirmation] = useState<Confirmation>();
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [confirmError, setConfirmError] = useState('');
  const [approvalBusy, setApprovalBusy] = useState(false);
  const [approvalError, setApprovalError] = useState('');
  const [notice, setNotice] = useState<Notice|undefined>(initialNotice);
  const [experience,setExperience]=useState(()=>initial.experience??uiExperienceSchema.parse({settings:{},version:0}));
  const page=isViewEnabled(requestedPage,experience.settings)?requestedPage:'overview';
  const [setupOpen,setSetupOpen]=useState(false),[tourOpen,setTourOpen]=useState(false),[notificationsOpen,setNotificationsOpen]=useState(false);
  const [notificationCount,setNotificationCount]=useState(0),[countdown,setCountdown]=useState(0);
  const [helpOpen,setHelpOpen]=useState(false);
  const [navigationOpen,setNavigationOpen]=useState(false);
  const routeAction=useRef<'push'|'replace'>('replace');
  const [enrichment,setEnrichment]=useState<Account>();
  const [callWorkspace,setCallWorkspace]=useState<Engagement>();
  const [approvalQueue,setApprovalQueue]=useState<Extract<RunEvent,{type:'approval'}>[]>(()=>initial.jobs.flatMap((job)=>job.approval?[job.approval]:[]));
  const settledApprovals=useRef(new Set<string>());
  const currentApproval=approvalQueue[0];
  const restoredRunId=active?.restored?active.request.runId:undefined;
  const persona=useMemo(()=>personaView(experience.settings),[experience.settings]);
  const accountTerm=persona.terms.account;
  const workspace = state.workspace;
  useEffect(()=>{
    const url=new URL(location.href);
    url.searchParams.set('view',page);
    if(accountId)url.searchParams.set('account',accountId);else url.searchParams.delete('account');
    if(page==='demos'&&demoCallId)url.searchParams.set('call',demoCallId);else url.searchParams.delete('call');
    if(page!=='settings'&&url.hash.startsWith('#settings-'))url.hash='';
    if(url.href!==location.href){
      const path=`${url.pathname}${url.search}${url.hash}`;
      if(routeAction.current==='replace')history.replaceState(null,'',path);else history.pushState(null,'',path);
    }
    routeAction.current='push';
  },[page,accountId,demoCallId]);
  useEffect(()=>{
    const restore=()=>{
      const url=new URL(location.href),target=navigation.find(item=>item.id===url.searchParams.get('view'))?.id??'overview';
      const account=workspace.accounts.find(row=>row.id===url.searchParams.get('account'))?.id;
      const call=target==='demos'?workspace.engagements.find(row=>row.id===url.searchParams.get('call')&&(!account||row.accountId===account))?.id:undefined;
      if(active&&account!==accountId){
        if(accountId)url.searchParams.set('account',accountId);else url.searchParams.delete('account');
        url.searchParams.delete('call');history.replaceState(null,'',`${url.pathname}${url.search}${url.hash}`);
        setNotice({error:true,message:'Finish or cancel the current research before changing its customer scope.'});
      }else if(account!==accountId){setAccountId(account);setThreadId(undefined);}
      setDemoCallId(active&&account!==accountId?undefined:call);
      setPage(target);
    };
    window.addEventListener('popstate',restore);
    return()=>window.removeEventListener('popstate',restore);
  },[accountId,active,workspace.accounts,workspace.engagements]);
  useEffect(()=>{
    let alive=true;
    const refresh=async()=>{const result=await client.request('/notifications',z.array(notificationSchema));if(alive&&result.ok)setNotificationCount(result.value.filter(row=>!row.read&&!row.dismissed).length);};
    const error=(event:Event)=>{
      if(!(event instanceof CustomEvent))return;
      const parsed=appErrorSchema.safeParse(event.detail);if(!parsed.success)return;
      const input=notificationInputSchema.safeParse({...parsed.data,level:'error',view:page});
      if(!input.success){console.error('[OFE_NOTIFICATION_FORMAT] The error did not match the notification contract.');return;}
      void client.request('/notifications',z.array(notificationSchema),'POST',input.data).then(result=>{if(!alive)return;if(result.ok)setNotificationCount(result.value.filter(row=>!row.read&&!row.dismissed).length);else console.error('[OFE_NOTIFICATION_STORAGE] The error could not be persisted.');});
    };
    const timer=setInterval(()=>{void refresh();},10_000);void refresh();window.addEventListener('ofe:client-error',error);
    return()=>{alive=false;clearInterval(timer);window.removeEventListener('ofe:client-error',error);};
  },[page]);
  useEffect(()=>{
    const handler=(event:KeyboardEvent)=>{
      if(event.defaultPrevented||event.repeat||document.querySelector('dialog[open]')||event.target instanceof HTMLElement&&event.target.closest('input,textarea,select,[contenteditable=true]'))return;
      const key=[event.ctrlKey?'Ctrl':undefined,event.metaKey?'Meta':undefined,event.altKey?'Alt':undefined,event.shiftKey?'Shift':undefined,event.key.toUpperCase()].filter(Boolean).join('+');
      const action=shortcutActions.find(action=>experience.settings.shortcuts[action]===key);if(!action)return;
      event.preventDefault();if(action==='notifications')setNotificationsOpen(true);else if(action==='tour')setTourOpen(true);else setPage(action);
    };
    document.addEventListener('keydown',handler);return()=>document.removeEventListener('keydown',handler);
  },[experience.settings.shortcuts]);
  useEffect(()=>{
    if(!notice||!experience.settings.toastSeconds)return;
    const deadline=Date.now()+experience.settings.toastSeconds*1000;
    const timer=setInterval(()=>{const remaining=Math.max(0,Math.ceil((deadline-Date.now())/1000));setCountdown(remaining);if(!remaining)setNotice(undefined);},500);
    return()=>clearInterval(timer);
  },[notice,experience.settings.toastSeconds]);

  useEffect(() => api.onRunEvent((event) => {
    if(event.type==='approval'){
      if(settledApprovals.current.has(event.callId))return;
      void client.request(`/jobs/${event.runId}`,jobSummarySchema).then((result)=>{
        if(!settledApprovals.current.has(event.callId)&&result.ok&&result.value.status==='waiting_approval'&&result.value.approval?.callId===event.callId)setApprovalQueue((current)=>current.some((item)=>item.callId===event.callId)?current:[...current,event]);
      });
    }else setApprovalQueue((current)=>current.filter((item)=>item.runId!==event.runId));
    setActive((current) => {
      if (!current || event.runId !== current.request.runId) return current;
      if (event.type === 'approval') return { ...current, approval: event, progress: 'Waiting for your tool approval...' };
      return { ...current, progress: event.message, approval: undefined };
    });
  }), [api]);
  useEffect(() => { window.scrollTo(0,0);document.getElementById('page-heading')?.focus({preventScroll:true}); }, [page]);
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

  const applyState=useCallback((next: AppState)=>{
    setState((current) => next.workspace.revision >= current.workspace.revision ? next : current);
  },[]);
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
        if (created) { setAccountId(created.id); setThreadId(undefined);setDemoCallId(undefined); }
      }
      if (mutation.type === 'delete' && mutation.entity === 'account' && mutation.id === accountId) {
        setAccountId(undefined); setThreadId(undefined);setDemoCallId(undefined);
      }
      if(mutation.type==='delete'&&mutation.entity==='engagement'&&mutation.id===demoCallId)setDemoCallId(undefined);
      setNotice({ error: false, message: mutation.type === 'delete' ? 'Record deleted.' : 'Changes saved.' });
    }
    return result;
  }
  function chooseProvider(id:string){
    setProviderId(id);setReasoning('');setReasoningCapability(undefined);setMaxTokens('');
    if(state.providers.find(provider=>provider.id===id)?.toolsEnabled===false)setConnectorIds([]);
  }
  async function saveProvider(input: ProviderSave): Promise<Result<AppState>> {
    const result = await clientRequest(() => api.saveProvider(input));
    if (result.ok) { applyState(result.value); chooseProvider(input.config.id); setNotice({ error: false, message: 'Provider saved. Choose it in the assistant when ready to run.' }); }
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
    if((id||undefined)===accountId)return;
    if (active) {setNotice({error:true,message:'Finish or cancel the current research before changing its customer scope.'});return;}
    setAccountId(id || undefined);
    setThreadId(undefined);
    setDemoCallId(undefined);
  }
  const actions: ViewActions = {
    navigate:setPage,
    edit: (draft) => {
      if (active) { setNotice({ error: true, message: 'Finish or cancel the active run before editing records.' }); return; }
      if ((draft.kind === 'opportunity' || draft.kind === 'engagement') && !workspace.accounts.length) {
        setNotice({ error: false, message: `Add ${withArticle(lower(accountTerm.one))} first so this record has a working context.` });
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
        if(feature.id==='demos'){
          const callId=destination.searchParams.get('call');const call=callId?workspace.engagements.find(row=>row.id===callId):undefined;
          if(callId&&(!call||customer&&call.accountId!==customer)){setNotice({error:true,message:'This linked demo call is unavailable for the selected customer.'});return;}
          const customerId=customer??call?.accountId;
          if(customerId)actions.demos(customerId,call?.id);else{setDemoCallId(undefined);setPage('demos');}
          return;
        }
        if(customer&&customer!==accountId){if(active){setNotice({error:true,message:'Finish or cancel the current research before changing its customer scope.'});return;}selectAccount(customer);}
        setPage(feature.id);return;
      }
      void clientRequest(() => api.openLink(destination.toString())).then((result) => report(result));
    },
    enrich:(account)=>setEnrichment(account),
    callWorkspace:(call)=>setCallWorkspace(call),
    demos:(customerId,callId)=>{
      if(active&&customerId!==accountId){setNotice({error:true,message:'Finish or cancel the current research before changing its customer scope.'});return;}
      if(customerId!==accountId)selectAccount(customerId);
      setDemoCallId(callId);setCallWorkspace(undefined);setPage('demos');
    },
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
        if (confirmation.kind === 'provider' && providerId === confirmation.id) chooseProvider('');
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
    if(reasoning&&!reasoningCapability){setNotice({error:true,message:'Reload and select a current reasoning capability, or explicitly confirm an unverified override.'});return;}
    if(maxTokens&&(!Number.isInteger(Number(maxTokens))||Number(maxTokens)<256||Number(maxTokens)>32768)){setNotice({error:true,message:'Choose an integer output budget from 256 to 32,768 tokens.'});return;}
    const mode=reasoning?z.enum(['native','budget','adaptive']).parse(reasoning.split(':')[0]):undefined,effort=reasoning?z.enum(['none','minimal','low','medium','high','xhigh','max']).parse(reasoning.split(':')[1]):undefined;
    const existing=workspace.threads.find(thread=>thread.id===threadId);
    const privateCareer=!accountId&&(careerIntent(prompt)||existing?.purpose==='career');
    const enabled=state.connectors.filter((row)=>row.enabled&&(row.kind==='mcp'||row.kind==='api'||row.kind==='issues'));
    const chosen=privateCareer||state.providers.find((row)=>row.id===providerId)?.toolsEnabled===false||autoSources?[]:allTools?enabled.map(row=>row.id):connectorIds;
    if(chosen.length>20){setNotice({error:true,message:'Select at most 20 integrations for one research run.'});return;}
    const request:import('@ofe/contracts').RunRequest = {
      runId: crypto.randomUUID(), threadId: existing&&existing.purpose!==(privateCareer?'career':'work')?crypto.randomUUID():threadId??crypto.randomUUID(),accountId,providerId,
      playbookId:privateCareer?undefined:playbookId||undefined,prompt:prompt.trim(),connectorIds:chosen,workflow:privateCareer?'career-chat':'research',readOnly,
      sourceSelection:privateCareer||state.providers.find(row=>row.id===providerId)?.toolsEnabled===false?'none':autoSources?'semantic':allTools?'all':'explicit',
      modelOptions:{reasoningEffort:effort,reasoningMode:mode,maxOutputTokens:maxTokens?Number(maxTokens):undefined},modelCapability:reasoning?reasoningCapability:undefined,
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
    else {settledApprovals.current.add(approval.callId);if(settledApprovals.current.size>1000)settledApprovals.current.delete(settledApprovals.current.values().next().value!);setApprovalQueue((current)=>current.filter((item)=>item.callId!==approval.callId));setActive((current) => current?.approval?.callId === approval.callId ? { ...current, approval: undefined, progress: approved ? 'Running the approved tool...' : 'Tool denied. Finishing cleanup...' } : current);}
  }
  const scope = <T extends { accountId?: string }>(records: T[]) => accountId ? records.filter((item) => item.accountId === accountId) : records;
  const workingAccount=workspace.accounts.find(account=>account.id===accountId);
  const runningIds=new Set(state.jobs.filter(job=>['queued','running','waiting_approval'].includes(job.status)).map(job=>job.id));
  if(active)runningIds.add(active.request.runId);
  function featureSettings(section?:string){
    const destination=section??(page==='engagements'?'settings-company':['accounts','pipeline','demos','tickets'].includes(page)?'settings-catalog':['career','rfi','memory','assistant','followups','feedback','cfp'].includes(page)?'settings-ai':['week','runs','vault','reminders'].includes(page)?'settings-operations':page==='releases'?'settings-connectors':'settings-personal');
    const url=new URL(location.href);url.searchParams.set('view','settings');url.searchParams.delete('call');url.hash=destination;
    history.pushState(null,'',`${url.pathname}${url.search}${url.hash}`);setPage('settings');
    const target=document.getElementById(destination);target?.focus({preventScroll:true});target?.scrollIntoView({block:'start'});
  }
  const demoControls=(compact=false)=><DemoWorkspaceControls state={state} hasDemo={session.workspaces.some(workspace=>Boolean(workspace.demo))} disabled={Boolean(active)} onOpened={demoOpened} compact={compact}/>;

  return <PersonaProvider value={persona}><div className="app-shell">
    <a href="#main-content" className="skip-link">Skip to main content</a>
    <WorkspaceNavigation state={state} session={session} page={page} preferences={experience.settings} open={navigationOpen} onClose={()=>setNavigationOpen(false)} onNavigate={setPage} onWorkspace={switchWorkspace} signOut={signOut}/>
    <div className="workspace-shell">
      <header className="topbar"><button type="button" className="icon-button navigation-trigger" aria-label="Open navigation" aria-expanded={navigationOpen} aria-controls="workspace-navigation" onClick={()=>setNavigationOpen(true)}><Menu size={21} aria-hidden="true"/></button><div className="page-heading"><div className="page-title"><h1 id="page-heading" tabIndex={-1}>{persona.label(page)}</h1><button type="button" className="icon-button feature-settings" aria-label="Settings for this feature" title="Settings for this feature" onClick={()=>featureSettings()}><Settings2 size={15} aria-hidden="true"/></button>{privatePages.has(page)&&<span className="private-label"><LockKeyhole size={12} aria-hidden="true"/>Private to you</span>}</div><p>{persona.description(page)}</p></div><div className="topbar-selectors">
        {accountScopedPages.has(page)&&<div className="working-context" id="tour-account"><label className="context-select"><span>Working {lower(accountTerm.one)}</span><select value={accountId??''} disabled={Boolean(active)} aria-describedby={active?'account-scope-lock':undefined} onChange={event=>selectAccount(event.target.value)}><option value="">All {lower(accountTerm.many)}</option>{workspace.accounts.map(account=><option value={account.id} key={account.id}>{account.name}</option>)}</select></label>{accountId&&<button type="button" className="icon-button" aria-label={`Clear working ${lower(accountTerm.one)}`} title={`Clear working ${lower(accountTerm.one)}`} disabled={Boolean(active)} onClick={event=>{event.currentTarget.parentElement?.querySelector('select')?.focus();selectAccount('');}}><X size={14} aria-hidden="true"/></button>}{active&&<span className="scope-lock" id="account-scope-lock"><LockKeyhole size={12} aria-hidden="true"/>Locked while research runs</span>}</div>}
        {runningIds.size>0&&<button type="button" className="running-indicator" onClick={()=>setPage('runs')} aria-label={`Open server tasks: ${runningIds.size} active`} title="Server tasks continue while you navigate"><Activity size={16} aria-hidden="true"/><span>{runningIds.size} running</span></button>}
        <button type="button" className="icon-button notification-trigger" aria-label="Open notification center" aria-describedby="unread-notifications" title="Notifications" onClick={()=>setNotificationsOpen(true)}><Bell size={19} aria-hidden="true"/>{notificationCount>0&&<span className="notification-badge" aria-hidden="true">{notificationCount}</span>}</button><span className="sr-only" id="unread-notifications">{notificationCount} unread notifications</span>
        <button type="button" className="icon-button help-trigger" aria-label="App help / bug report" title="App help / bug report" onClick={()=>setHelpOpen(true)}><CircleHelp size={19} aria-hidden="true"/></button>
      </div></header>
      {state.demo&&demoControls(true)}
      {notice && <div className={`notice ${notice.error ? 'notice-error' : ''}`} role={notice.error ? 'alert' : 'status'}><div><span>{notice.message}</span>{experience.settings.toastSeconds>0&&<small aria-hidden="true">Dismisses in {countdown}s</small>}</div><button className="icon-button" type="button" aria-label="Dismiss notification" onClick={() => setNotice(undefined)}><X size={17} aria-hidden="true" /></button></div>}
      <main id="main-content" tabIndex={-1} data-page={page}>
        <ExperienceControls state={state} experience={experience} onChange={setExperience} onNavigate={setPage} setupOpen={setupOpen} setSetupOpen={setSetupOpen} tourOpen={tourOpen} setTourOpen={setTourOpen} notificationsOpen={notificationsOpen} setNotificationsOpen={setNotificationsOpen} showSetup={page==='overview'}/>
        {workingAccount&&accountScopedPages.has(page)&&!['accounts','assistant','tickets'].includes(page)&&<div className="scope-summary"><span>Showing {workingAccount.name} only</span><button type="button" className="text-button" disabled={Boolean(active)} onClick={()=>selectAccount('')}>Show all {lower(accountTerm.many)}</button></div>}
        {page === 'overview' && <Dashboard workspace={workspace} catalog={state.catalog} accountId={accountId} actions={actions} />}
        {!state.demo&&page==='overview'&&demoControls()}
        {page === 'career' && <Suspense fallback={<p role="status">Loading private Career workspace...</p>}><Career state={state} onOpenLink={actions.openLink}/></Suspense>}
        {page === 'accounts' && <AccountsView workspace={workspace} catalog={state.catalog} selectedId={accountId} actions={actions} readOnly={state.role==='viewer'}
          tools={<Suspense fallback={<span role="status">Loading account tools...</span>}><CustomerDataTools state={state} onChange={applyState} empty={!workspace.accounts.length}/></Suspense>}
          demo={!state.demo?demoControls(true):undefined}
          review={workingAccount?<Suspense fallback={<p role="status">Checking bounded competitor evidence...</p>}><CompetitorReview key={`${workingAccount.id}:${workingAccount.updatedAt}`} account={workingAccount} onChange={applyState} readOnly={state.role==='viewer'}/></Suspense>:undefined}/>}
        {page === 'pipeline' && <PipelineView opportunities={scope(workspace.opportunities)} accounts={workspace.accounts} catalog={state.catalog} actions={actions} />}
        {page === 'engagements' && <><Suspense fallback={<p role="status">Loading meeting discovery...</p>}><CallInventory state={state} onChange={applyState}/></Suspense><EngagementsView key={accountId??'all'} engagements={scope(workspace.engagements)} accounts={workspace.accounts} catalog={state.catalog} actions={actions} /></>}
        {page==='demos'&&<Suspense fallback={<p role="status">Loading demo registry...</p>}><Demos key={`${accountId??'all'}:${demoCallId??'all'}`} state={state} accountId={accountId} callId={demoCallId} onChange={applyState} onCustomer={id=>{if(active&&id!==accountId){setNotice({error:true,message:'Finish or cancel research before changing its customer scope.'});return;}selectAccount(id);setPage('accounts');}} onCall={actions.callWorkspace} onOpenLink={actions.openLink} onClearCall={()=>setDemoCallId(undefined)}/></Suspense>}
        {page==='tickets'&&<Suspense fallback={<p role="status">Loading customer tickets...</p>}><Tickets key={accountId??'none'} account={workspace.accounts.find(account=>account.id===accountId)} state={state} onSettings={()=>setPage('settings')} onOpenLink={actions.openLink}/></Suspense>}
        {page==='vault'&&<Suspense fallback={<p role="status">Loading workspace vault...</p>}><NoteVault state={state} onOpenLink={actions.openLink} onChange={applyState}/></Suspense>}
        {page==='followups'&&<Suspense fallback={<p role="status">Loading source-backed follow-ups...</p>}><Followups state={state} onOpenLink={actions.openLink}/></Suspense>}
        {page==='feedback'&&<Suspense fallback={<p role="status">Loading source-backed feedback...</p>}><Feedback state={state} onOpenLink={actions.openLink} onChange={applyState}/></Suspense>}
        {page==='releases'&&<Suspense fallback={<p role="status">Loading release feeds...</p>}><Releases state={state} onOpenLink={actions.openLink}/></Suspense>}
        {page==='week'&&<Suspense fallback={<p role="status">Loading private calendar workspace...</p>}><WorkWeek/></Suspense>}
        {page==='reminders'&&<Suspense fallback={<p role="status">Loading reminders and schedules...</p>}><Reminders/></Suspense>}
        {page==='daily'&&<Suspense fallback={<p role="status">Loading recorded daily reviews...</p>}><DailyBriefs key={state.workspaceId} state={state} onChange={applyState} onOpenLink={actions.openLink}/></Suspense>}
        {page==='rfi'&&<Suspense fallback={<p role="status">Loading RFI workspaces...</p>}><RfiWorkspace state={state} onOpenLink={actions.openLink}/></Suspense>}
        {page==='memory'&&<Suspense fallback={<p role="status">Loading private memory...</p>}><Memory state={state}/></Suspense>}
        {page==='events'&&<Suspense fallback={<p role="status">Loading events and analytics...</p>}><EventsAnalytics state={state}/></Suspense>}
        {page==='cfp'&&<Suspense fallback={<p role="status">Loading private CFP research...</p>}><CfpSuggestions state={state} onChange={applyState} onOpenLink={actions.openLink} onSettings={()=>setPage('settings')}/></Suspense>}
        {page==='runs'&&<Suspense fallback={<p role="status">Loading server tasks...</p>}><TaskCenter/></Suspense>}
        {page==='discovery'&&<Suspense fallback={<p role="status">Loading source discovery...</p>}><SourceDiscovery state={state} onChange={applyState}/></Suspense>}
        {page === 'tasks' && <TasksView tasks={scope(workspace.tasks)} accounts={workspace.accounts} actions={actions} />}
        {page === 'drafts' && <DraftsView artifacts={scope(workspace.artifacts)} accounts={workspace.accounts} actions={actions} />}
        {page === 'assistant' && <Suspense fallback={<p role="status">Loading research composer...</p>}><Assistant state={state} accountId={accountId} providerId={providerId} threadId={threadId} playbookId={playbookId} prompt={prompt} connectorIds={connectorIds} active={active} allTools={allTools} setAllTools={setAllTools} readOnly={readOnly} setReadOnly={setReadOnly} autoSources={autoSources} setAutoSources={setAutoSources} reasoning={reasoning} setReasoning={(value,ref)=>{setReasoning(value);setReasoningCapability(ref);}} maxTokens={maxTokens} setMaxTokens={setMaxTokens} onState={applyState}
          setProvider={chooseProvider}
          setThread={(id) => { setThreadId(id); }} setPlaybook={setPlaybookId} setPrompt={setPrompt} setConnectorIds={setConnectorIds}
          run={() => { void runAssistant(); }} cancel={() => { void cancelRun(); }} configure={() => setPage('settings')} openLink={actions.openLink} /></Suspense>}
        {!state.demo&&page==='settings'&&demoControls()}
        {page === 'settings' && <Suspense fallback={<p role="status">Loading settings...</p>}><Settings state={state} actions={{
          experience,updateExperience:setExperience,openSetup:()=>setSetupOpen(true),openTour:()=>{setExperience(current=>({...current,settings:{...current.settings,tour:{step:0,completed:false}}}));setTourOpen(true);},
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
        }} /></Suspense>}
      </main>
    </div>
    {editor && <Suspense fallback={<p role="status">Opening record editor...</p>}><RecordEditor draft={editor} accounts={workspace.accounts} catalog={state.catalog} accountId={accountId} onSave={mutate} onClose={() => setEditor(undefined)} /></Suspense>}
    {helpOpen&&<Suspense fallback={<p role="status">Loading product help...</p>}><AppHelp onClose={()=>setHelpOpen(false)} onOpenLink={actions.openLink} onSettings={section=>{setHelpOpen(false);featureSettings(section);}}/></Suspense>}
    {enrichment&&<Suspense fallback={<p role="status">Loading CRM account workflows...</p>}><CrmEnrichment account={enrichment} state={state} onChange={applyState} onClose={()=>setEnrichment(undefined)}/></Suspense>}
    {callWorkspace&&<Suspense fallback={<p role="status">Loading call workspace...</p>}><CallWorkspace key={callWorkspace.id} call={state.workspace.engagements.find(row=>row.id===callWorkspace.id)??callWorkspace} state={state} onChange={applyState} onClose={()=>setCallWorkspace(undefined)} onDemos={()=>actions.demos(callWorkspace.accountId,callWorkspace.id)}/></Suspense>}
    {confirmation && <Modal title={`Delete ${confirmation.label}?`} onClose={() => setConfirmation(undefined)} busy={confirmBusy}>
      <div className="form-stack"><p>{confirmation.kind === 'record' && confirmation.entity === 'account' ? `This deletes the ${lower(accountTerm.one)} and linked demo registry records, calls, transcripts, follow-ups, feedback, ticket mappings/snapshots, RFI workspaces, database notes, opportunities, tasks, drafts, conversations and source-backed memory. External demo environments are not changed. Vault files remain suppressed from re-import. This cannot be undone.` : confirmation.kind === 'record' ? 'This permanently deletes the selected server record. This cannot be undone.' : 'This deletes the configuration, its saved credential and linked ticket mappings/snapshots, and cancels any run using it. Environment variables are not changed.'}</p>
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
  </div></PersonaProvider>;
}
