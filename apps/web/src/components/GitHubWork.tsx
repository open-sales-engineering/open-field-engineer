import {useCallback,useEffect,useRef,useState,type FormEvent} from 'react';
import {z} from 'zod';
import type {AppState} from '@ofe/contracts';
import {githubWorkSourceSchema,githubWorkItemSchema,githubFeedbackCheckSchema,githubWorkSettingsSchema,scheduleSchema} from '@ofe/contracts/domain';
import {client} from '../api';
import {Modal} from './Modal';

type Source=z.infer<typeof githubWorkSourceSchema>;
type Item=z.infer<typeof githubWorkItemSchema>;
type Check=z.infer<typeof githubFeedbackCheckSchema>;
const loadEvidence=()=>Promise.all([client.request('/github-work/sources',z.array(githubWorkSourceSchema)),client.request('/github-work/items',z.array(githubWorkItemSchema)),client.request('/github-work/feedback-checks',z.array(githubFeedbackCheckSchema))]);
export default function GitHubWork({state,onChange,onOpenLink,mode='work',onFeedbackChange}:{state:AppState;onChange(state:AppState):void;onOpenLink(url:string):void;mode?:'work'|'feedback';onFeedbackChange?():void}){
  const [sources,setSources]=useState<Source[]>([]),[items,setItems]=useState<Item[]>([]),[checks,setChecks]=useState<Check[]>([]),[editor,setEditor]=useState<{source?:Source}>(),[removing,setRemoving]=useState<Source>(),[resolving,setResolving]=useState<Check>();
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState(''),[showDeferred,setShowDeferred]=useState(false);
  const [now,setNow]=useState(()=>Date.now());
  const active=useRef(true),epoch=useRef(0);
  const receive=useCallback(([saved,work,evidence]:Awaited<ReturnType<typeof loadEvidence>>)=>{
    if(!active.current)return;
    if(saved.ok)setSources(saved.value);else setError(saved.error.message);if(work.ok)setItems(work.value);else setError(work.error.message);if(evidence.ok)setChecks(evidence.value);else setError(evidence.error.message);
    setNow(Date.now());
  },[]);
  const reload=useCallback(async()=>{const ticket=++epoch.current,result=await loadEvidence();if(ticket===epoch.current)receive(result);},[receive]);
  useEffect(()=>{active.current=true;const ticket=++epoch.current;void loadEvidence().then(result=>{if(ticket===epoch.current)receive(result);});const clock=setInterval(()=>setNow(Date.now()),60_000);return()=>{active.current=false;clearInterval(clock);};},[receive]);
  function begin(){epoch.current++;setBusy(true);setError('');}
  async function save(event:FormEvent<HTMLFormElement>){
    event.preventDefault();const form=new FormData(event.currentTarget),settings=githubWorkSettingsSchema.safeParse({roles:(['assigned','authored','review-requested'] as const).filter(role=>form.get(role)==='on'),perRole:Number(form.get('perRole')),pullChecks:Number(form.get('pullChecks')),reminders:form.get('reminders')==='on',feedbackChecks:form.get('feedbackChecks')==='on'});
    if(!settings.success){setError(settings.error.issues.map(issue=>issue.message).join(' '));return;}
    begin();setMessage('');
    const result=await client.request('/github-work/sources',z.array(githubWorkSourceSchema),'POST',{id:editor?.source?.id,connectorId:String(form.get('connector')),expectedVersion:editor?.source?.version??0,nativeReadsConfirmed:form.get('consent')==='on',settings:settings.data});
    if(!active.current)return;setBusy(false);if(result.ok){setSources(result.value);setEditor(undefined);setMessage('Private repository-scoped native read policy saved. Generic tools still require their own exact call approvals. Old schedules are paused after policy changes.');await reload();}else setError(result.error.message);
  }
  async function run(source:Source){
    begin();setMessage('');const id=crypto.randomUUID(),result=await client.run({runId:id,threadId:id,prompt:'Acquire native responsibilities, CI metadata and linked feedback evidence within the explicitly granted repository.',connectorIds:[],workflow:'github-work',githubWork:{sourceId:source.id,expectedVersion:source.version}});
    if(!active.current)return;setBusy(false);if(result.ok){onChange(result.value);setMessage(result.value.jobs.find(job=>job.id===id)?.progress??'Native source task completed.');await reload();}else setError(result.error.message);
  }
  async function schedule(source:Source){
    begin();const id=crypto.randomUUID(),result=await client.request('/schedules',z.array(scheduleSchema),'POST',{id:source.id,name:`Native GitHub responsibilities / ${source.repository}`,intervalMinutes:30,enabled:true,startDelayMinutes:0,request:{runId:id,threadId:id,prompt:'Read the explicitly granted native GitHub work source.',connectorIds:[],workflow:'github-work',githubWork:{sourceId:source.id,expectedVersion:source.version}}});
    if(!active.current)return;setBusy(false);if(result.ok)setMessage('Native source scheduled every 30 minutes. Pause future admissions in Reminders; active tasks remain cancellable.');else setError(result.error.message);
  }
  async function decide(item:Item,action:'ignore'|'restore'|'snooze'){
    begin();const result=await client.request(`/github-work/items/${item.id}/decisions`,z.array(githubWorkItemSchema),'POST',{expectedVersion:item.version,action,days:action==='snooze'?1:undefined});
    if(!active.current)return;setBusy(false);if(result.ok)setItems(result.value);else setError(result.error.message);
  }
  async function review(check:Check,action:'ignore'|'resolve'){
    begin();const result=await client.request(`/github-work/feedback-checks/${check.id}/reviews`,z.array(githubFeedbackCheckSchema),'POST',{expectedVersion:check.version,action,confirm:true});
    if(!active.current)return;setBusy(false);if(result.ok){setChecks(result.value);setResolving(undefined);if(action==='resolve'){onFeedbackChange?.();const state=await client.load();if(active.current){if(state.ok)onChange(state.value);else setError(state.error.message);}}}else setError(result.error.message);
  }
  async function remove(){
    if(!removing)return;begin();const result=await client.request(`/github-work/sources/${removing.id}`,z.array(githubWorkSourceSchema),'DELETE',{expectedVersion:removing.version});
    if(!active.current)return;setBusy(false);if(result.ok){setSources(result.value);setRemoving(undefined);await reload();}else setError(result.error.message);
  }
  const readonly=busy||state.role==='viewer',visible=items.filter(item=>showDeferred||item.state==='open'&&item.reasons.length&&!item.ignored&&(!item.snoozedUntil||Date.parse(item.snoozedUntil)<=now));
  return<section className="panel panel-padding"><h3>{mode==='work'?'Native issue and PR responsibility queue':'Native issue closure and release-reference checks'}</h3>
    <p className="help">Owner-private repository sources prove the native credential actor, explicit responsibilities and current commit metadata. Fixed read consent is separate from generic API/MCP tool approval. No external writes occur, and API errors never retry through MCP.</p>
    {error&&<p role="alert" className="form-error">{error}</p>}{message&&<p role="status">{message}</p>}
    <div className="row-actions"><button type="button" className="button secondary" disabled={readonly} onClick={()=>setEditor({})}>Configure native GitHub source</button><button type="button" className="text-button" disabled={busy} onClick={()=>{void reload();}}>Reload native GitHub evidence</button></div>
    {sources.map(source=><article className="career-row" key={source.id}><div><strong>{source.repository}</strong><p className="help">{source.actor?`Native actor ${source.actor.login} / ${source.actor.id}`:'Actor not yet observed'} / {source.checkedAt?`Checked ${source.checkedAt}`:'Not yet acquired'} / policy {source.version}</p></div><div className="row-actions"><button type="button" className="button secondary" disabled={readonly} onClick={()=>{void run(source);}}>Scan native GitHub source</button><button type="button" className="text-button" disabled={readonly} onClick={()=>{void schedule(source);}}>Schedule native GitHub discovery</button><button type="button" className="text-button" disabled={readonly} onClick={()=>setEditor({source})}>Edit native read policy</button><button type="button" className="text-button" disabled={readonly} onClick={()=>setRemoving(source)}>Remove native source</button></div></article>)}
    {mode==='work'&&<><label className="check-label"><input type="checkbox" checked={showDeferred} onChange={event=>setShowDeferred(event.target.checked)}/>Include ignored, snoozed and cleared native work</label>{visible.map(item=><article className="career-row" key={item.id}><div><h4>{item.title}</h4><p>{item.kind} / score {item.score} / CI {item.ci} / {item.state} / {item.ignored?'Ignored':item.snoozedUntil?`Snoozed until ${item.snoozedUntil}`:item.reasons.join(', ')||'No current configured responsibility'}</p><p className="help">{item.actor.login} / checked {item.checkedAt}. {item.coverage}</p><button className="text-button" type="button" onClick={()=>onOpenLink(item.url)}>Open native work item</button></div><div className="row-actions"><button type="button" className="text-button" disabled={readonly} onClick={()=>{void decide(item,'snooze');}}>Snooze native work one day</button><button type="button" className="text-button" disabled={readonly} onClick={()=>{void decide(item,item.ignored||item.snoozedUntil?'restore':'ignore');}}>{item.ignored||item.snoozedUntil?'Restore native responsibility':'Ignore native responsibility'}</button></div></article>)}{!visible.length&&<p className="help">No visible responsibility observations. This is not a claim that unacquired or paged native work is empty.</p>}</>}
    {mode==='feedback'&&checks.map(check=><article className="panel panel-padding" key={check.id}><h4>{check.title}</h4><p>Native issue {check.nativeState} / {check.status} / checked {check.checkedAt}</p><p className="help">{check.coverage}</p><button type="button" className="text-button" onClick={()=>onOpenLink(check.issueUrl)}>Open observed feedback issue</button>{check.releases.map(release=><blockquote key={release.url}><strong>{release.title}{release.prerelease?' / Prerelease':''}</strong><p>{release.quote}</p><button type="button" className="text-button" onClick={()=>onOpenLink(release.url)}>Open native release reference</button></blockquote>)}{check.status==='pending'&&<div className="row-actions"><button type="button" className="button secondary" disabled={readonly||check.nativeState!=='closed'} onClick={()=>setResolving(check)}>Review native closure as resolution</button><button type="button" className="text-button" disabled={readonly} onClick={()=>{void review(check,'ignore');}}>Ignore this resolution check</button></div>}</article>)}
    {editor&&<Modal title="Grant fixed native GitHub reads" onClose={()=>setEditor(undefined)} busy={busy} wide><form className="form-stack" onSubmit={event=>{void save(event);}}>
      {error&&<p role="alert" className="form-error">{error}</p>}<label>Native responsibility connection<select name="connector" required defaultValue={editor.source?.connectorId??''} disabled={Boolean(editor.source)}><option value="">Choose one enabled repository-scoped GitHub API</option>{state.connectors.filter(connector=>connector.kind==='api'&&connector.enabled&&connector.api?.service==='github').map(connector=><option key={connector.id} value={connector.id}>{connector.label} / {connector.repository}</option>)}</select></label>
      {editor.source&&<input name="connector" type="hidden" value={editor.source.connectorId}/>}
      {(['assigned','authored','review-requested'] as const).map(role=><label className="check-label" key={role}><input type="checkbox" name={role} defaultChecked={editor.source?.settings.roles.includes(role)??true}/>{role} native work</label>)}
      <div className="form-row"><label>Maximum results per responsibility<input name="perRole" type="number" min={1} max={50} required defaultValue={editor.source?.settings.perRole??20}/></label><label>Maximum PR CI observations<input name="pullChecks" type="number" min={0} max={10} required defaultValue={editor.source?.settings.pullChecks??5}/></label></div>
      <label className="check-label"><input type="checkbox" name="reminders" defaultChecked={editor.source?.settings.reminders??false}/>Import assigned/review requests and failing own PR checks as private reminders, respecting deletions and decisions</label>
      <label className="check-label"><input type="checkbox" name="feedbackChecks" defaultChecked={editor.source?.settings.feedbackChecks??true}/>Check linked feedback issues and exact native release-note references in this repository</label>
      <label className="check-label"><input type="checkbox" name="consent" required/>I authorize bounded fixed native identity, configured repository responsibility, PR checks and linked-feedback release reads with this connection. This grants no model tools or external writes.</label>
      <p className="help">Imports never claim you completed work. Native closure/no-longer-actionable observations can dismiss still-open imported reminders. Generic tools retain exact per-call approvals. Changing this policy pauses its old schedules.</p>
      <button type="submit" className="button" disabled={readonly}>Save explicit native read policy</button>
    </form></Modal>}
    {resolving&&<Modal title="Confirm reviewed native feedback resolution" onClose={()=>setResolving(undefined)} busy={busy}><div className="form-stack"><p>{resolving.title}</p><p>The observed issue is closed. This does not certify shipment or that the customer problem was solved. Confirm only after reviewing the issue and any release references. The server will re-read native state and reject changed local feedback.</p>{error&&<p role="alert" className="form-error">{error}</p>}<button type="button" className="button" disabled={readonly} onClick={()=>{void review(resolving,'resolve');}}>Confirm reviewed issue-based resolution</button></div></Modal>}
    {removing&&<Modal title="Remove private native GitHub source?" onClose={()=>setRemoving(undefined)} busy={busy}><div className="form-stack"><p>Remove the source, its private queue/check cache and schedules for {removing.repository}. Existing imported reminders and shared feedback remain. No GitHub data is changed.</p><button type="button" className="button danger" disabled={readonly} onClick={()=>{void remove();}}>Remove source and native cache</button></div></Modal>}
  </section>;
}
