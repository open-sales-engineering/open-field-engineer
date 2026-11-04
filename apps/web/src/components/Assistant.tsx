import { ArrowUp, MessageSquare, Plus, Square, WandSparkles } from 'lucide-react';
import type { AppState, RunEvent, RunRequest } from '@ofe/contracts';
import { playbooks } from '@ofe/contracts/playbooks';
import { Markdown } from './Markdown';
import {useState} from 'react';
import {client} from '../api';
import {careerIntent,chatSourcePlanSchema} from '@ofe/contracts/domain';

export interface ActiveAssistantRun {
  request: RunRequest;
  progress: string;
  approval?: Extract<RunEvent, { type: 'approval' }>;
  restored?:boolean;
}

export function Assistant({
  state, accountId, providerId, threadId, playbookId, prompt, connectorIds, active,
  allTools,setAllTools,readOnly,setReadOnly,autoSources,setAutoSources,reasoning,setReasoning,maxTokens,setMaxTokens,setProvider, setThread, setPlaybook, setPrompt, setConnectorIds, run, cancel, configure, openLink,
}: {
  state: AppState; accountId?: string; providerId: string; threadId?: string; playbookId: string; prompt: string;
  connectorIds: string[]; active?: ActiveAssistantRun;
  allTools:boolean;setAllTools(value:boolean):void;
  readOnly:boolean;setReadOnly(value:boolean):void;autoSources:boolean;setAutoSources(value:boolean):void;
  reasoning:string;setReasoning(value:string):void;maxTokens:string;setMaxTokens(value:string):void;
  setProvider(id: string): void; setThread(id?: string): void; setPlaybook(id: string): void;
  setPrompt(value: string): void; setConnectorIds(ids: string[]): void;
  run(): void; cancel(): void; configure(): void; openLink(url: string): void;
}) {
  const [copyStatus,setCopyStatus]=useState('');
  const threads = state.workspace.threads.filter((thread) => thread.accountId === accountId);
  const thread = threads.find((item) => item.id === threadId);
  const provider = state.providers.find((item) => item.id === providerId);
  const enabledConnectors = state.connectors.filter((connector) => connector.enabled&&(connector.kind==='mcp'||connector.kind==='api'||connector.kind==='issues'));
  const privateCareer=thread?.purpose==='career'||active?.request.workflow==='career-chat'||careerIntent(prompt,accountId);
  const selectedIds=privateCareer||autoSources?[]:allTools?enabledConnectors.map((connector)=>connector.id):connectorIds;
  const planned=state.jobs.find(job=>job.request.threadId===(active?.request.threadId??threadId)&&job.result?.sourcePlan),sourcePlan=chatSourcePlanSchema.safeParse(planned?.result?.sourcePlan);
  const chosenPlaybook = playbooks.find((playbook) => playbook.id === playbookId);
  return <div className="assistant-grid">
    <aside className="panel conversation-list" aria-label="Conversations">
      <div className="panel-heading"><h3>Conversations</h3><button className="icon-button" type="button" aria-label="New conversation" disabled={Boolean(active)} onClick={() => setThread(undefined)}><Plus size={19} aria-hidden="true" /></button></div>
      {threads.length ? threads.map((item) => <button className={`conversation-row ${threadId === item.id ? 'selected' : ''}`} type="button" key={item.id} disabled={Boolean(active)} onClick={() => setThread(item.id)}><MessageSquare size={16} aria-hidden="true" /><span>{item.title}{item.purpose==='career'?' / Private Career':''}</span></button>) : <p className="settings-empty">Private conversations are saved on your server and bound to the selected customer or workspace scope.</p>}
      <div className="assistant-scope"><span className="eyebrow">Research scope</span><strong>{privateCareer?'Private Career':state.workspace.accounts.find((account) => account.id === accountId)?.name ?? 'Shared business workspace'}</strong><p>{privateCareer?'Only your committed Career evidence and Career memory are available. Customer data and external sources are excluded.':accountId ? 'Customer reads stay scoped to this account and general product knowledge.' : 'Authorized shared business records and your work memory can be researched. Private career records are not accessible.'}</p><p>Specific requests can link back to dedicated RFI, call preparation, follow-up, Career and calendar workspaces.</p></div>
    </aside>
    <section className="panel assistant-main">
      <div className="assistant-toolbar">
        <label>Model provider<select value={providerId} onChange={(event) => setProvider(event.target.value)} disabled={Boolean(active)}><option value="">Choose a provider</option>{state.providers.map((item) => <option key={item.id} value={item.id}>{item.label} / {item.model}</option>)}</select></label>
        <label>Playbook<select value={playbookId} onChange={(event) => setPlaybook(event.target.value)} disabled={Boolean(active)}><option value="">Freeform assistant</option>{playbooks.filter((item)=>item.id!=='cfp-suggestions').map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}</select></label>
      </div>
      <div className="assistant-toolbar"><label>Per-turn reasoning<select value={reasoning} disabled={Boolean(active)} onChange={event=>setReasoning(event.target.value)}><option value="">Provider default</option><option value="none">None</option><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select></label><label>Per-turn output tokens<input type="number" min={256} max={32768} value={maxTokens} placeholder={String(provider?.maxOutputTokens??4096)} disabled={Boolean(active)} onChange={event=>setMaxTokens(event.target.value)}/></label><p className="help">Overrides apply only to this run. Unsupported model/protocol choices fail explicitly; stored provider settings are unchanged.</p></div>
      <div className="conversation-content">
        {sourcePlan.success&&<details className="panel panel-padding"><summary>Reviewed source plan / {sourcePlan.data.status}</summary><p className="help">{sourcePlan.data.coverage}</p>{sourcePlan.data.selected.map(source=><p key={source.id}><strong>{source.label}</strong>: {source.reason}</p>)}{sourcePlan.data.excluded.length>0&&<p className="help">{sourcePlan.data.excluded.length} candidates not selected; this does not assert absence of relevant source data.</p>}</details>}
        {thread?.messages.map((message, index) => <article className={`message ${message.role}`} key={`${index}-${message.createdAt}`}>
          <span className="message-label">{message.role === 'user' ? 'You' : 'Field assistant'}</span><button type="button" className="text-button message-copy" aria-label={`Copy message ${index+1}`} onClick={()=>{void client.copyText(message.content).then(result=>setCopyStatus(result.ok?'Message copied.':result.error.message));}}>Copy</button><Markdown content={message.content} onOpenLink={openLink} />
        </article>)}
        {!thread?.messages.length && !active && <div className="assistant-welcome"><span className="welcome-symbol"><WandSparkles size={28} aria-hidden="true" /></span><span className="eyebrow">{chosenPlaybook?.phase ?? 'Evidence before eloquence'}</span><h2>{chosenPlaybook?.title ?? 'Work through the next decision.'}</h2><p>{chosenPlaybook?.description ?? 'Ask a question, pressure-test a plan, or choose a playbook. The assistant can use your recorded context; review every factual claim before sending output.'}</p>{!state.providers.length && <button className="button" type="button" onClick={configure}>Configure a model provider</button>}</div>}
        {active && <div className="run-status" role="status"><span className="pulse-dot" aria-hidden="true" /><div><strong>{active.progress}</strong><p>{active.request.prompt}</p><small>The task continues on the server when you navigate away or disconnect. Completed conversations and drafts are persisted.</small></div></div>}
      </div>
      <form className="assistant-composer" onSubmit={(event) => { event.preventDefault(); run(); }}>
        {privateCareer&&<p role="status" className="privacy-strip">Private Career intent recognized. This uses a separate owner-private purpose, no customer data, no external tools and no shared playbook artifact.</p>}
        {copyStatus&&<p role="status">{copyStatus}</p>}
        <label className="check-label"><input type="checkbox" checked={readOnly} disabled={Boolean(active)||privateCareer} onChange={event=>setReadOnly(event.target.checked)}/>Read-only external research</label>
        {enabledConnectors.length > 0 && <fieldset className="connector-selection"><legend>Permitted integrations for this run</legend><label className="check-label"><input type="checkbox" checked={autoSources} disabled={Boolean(active)||privateCareer||provider?.toolsEnabled===false} onChange={event=>{setAutoSources(event.target.checked);setAllTools(false);}}/>Plan relevant sources semantically before connecting (default)</label><p className="help">Uses saved reviewed capability metadata, not label keywords. Planning consumes one model step, never grants a tool or fetches source data, and retains exact per-call approvals. Failed plans stop; choose explicit sources to retry without automatic planning.</p><label className="check-label"><input type="checkbox" checked={allTools&&!autoSources} disabled={Boolean(active)||privateCareer||provider?.toolsEnabled===false} onChange={(event)=>{setAutoSources(false);setAllTools(event.target.checked);}}/>Use all enabled integrations</label>{enabledConnectors.map((connector) => <label className="check-label" key={connector.id}><input type="checkbox" checked={provider?.toolsEnabled!==false&&selectedIds.includes(connector.id)} disabled={Boolean(active)||privateCareer||provider?.toolsEnabled === false}
          onChange={(event) => {setAutoSources(false);setAllTools(false);setConnectorIds(event.target.checked ? [...selectedIds, connector.id] : selectedIds.filter((id) => id !== connector.id));}} />{connector.label}</label>)}</fieldset>}
        <label className="composer-label"><span className="sr-only">Assistant request</span><textarea rows={3} maxLength={12_000} required placeholder={chosenPlaybook ? `What should this ${chosenPlaybook.title.toLowerCase()} focus on?` : 'Ask a question or describe the draft you need...'} value={prompt} onChange={(event) => setPrompt(event.target.value)} disabled={Boolean(active)} /></label>
        <div className="composer-footer"><p>{provider ? `Running sends the request and permitted research evidence to ${provider.label}. Each external execution still needs exact approval. Review all drafts.` : 'Choose a model provider before running. Nothing is sent automatically.'}</p>
          {active ? <button className="button secondary" type="button" onClick={cancel}><Square size={15} aria-hidden="true" />Cancel run</button> : <button className="button" type="submit" disabled={!provider || !prompt.trim()}><ArrowUp size={17} aria-hidden="true" />Run assistant</button>}
        </div>
      </form>
    </section>
  </div>;
}
