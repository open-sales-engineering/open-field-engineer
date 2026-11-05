import { useState } from 'react';
import { ArrowRight, Building2, Check, Circle, FileText, Pencil, Plus, Trash2 } from 'lucide-react';
import { dateLabel, money, today } from '../lib';
import { playbooks } from '@ofe/contracts/playbooks';
import {isCompletedEngagement, stageSchema, type Account, type Artifact, type CatalogRecord, type Engagement, type Entity, type Opportunity, type Task, type Workspace } from '@ofe/contracts';
import type { RecordDraft } from './RecordEditor';
import { Markdown } from './Markdown';
import {callTopicKey} from '@ofe/contracts/domain';
import {topicFilterOptions} from './TopicPicker';

export interface ViewActions {
  edit(draft: RecordDraft): void;
  remove(entity: Entity, id: string, label: string): void;
  selectAccount(id: string): void;
  usePlaybook(id: string): void;
  toggleTask(task: Task): void;
  copy(text: string): void;
  exportArtifact(id: string): void;
  openLink(url: string): void;
  enrich(account:Account):void;
  callWorkspace(call:Engagement):void;
  demos(accountId:string,callId?:string):void;
}

export function EmptyState({ title, description, action, onAction }: { title: string; description: string; action?: string; onAction?(): void }) {
  return <div className="empty-state"><div className="empty-icon"><FileText size={24} aria-hidden="true" /></div><h3>{title}</h3><p>{description}</p>
    {action && <button className="button" type="button" onClick={onAction}><Plus size={16} aria-hidden="true" />{action}</button>}
  </div>;
}

function RecordButtons({ onEdit, onDelete, label }: { onEdit(): void; onDelete(): void; label: string }) {
  return <div className="record-actions">
    <button className="icon-button" type="button" aria-label={`Edit ${label}`} onClick={onEdit}><Pencil size={16} aria-hidden="true" /></button>
    <button className="icon-button" type="button" aria-label={`Delete ${label}`} onClick={onDelete}><Trash2 size={16} aria-hidden="true" /></button>
  </div>;
}

export function Dashboard({ workspace, accountId, actions }: { workspace: Workspace; accountId?: string; actions: ViewActions }) {
  const scoped = <T extends { accountId?: string }>(records: T[]) => accountId ? records.filter((item) => item.accountId === accountId) : records;
  const opportunities = scoped(workspace.opportunities).filter((item) => item.stage !== 'won' && item.stage !== 'lost');
  const tasks = scoped(workspace.tasks).filter((item) => item.status === 'open').sort((a, b) => (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999'));
  const engagements = scoped(workspace.engagements).filter(isCompletedEngagement).toSorted((a, b) => b.date.localeCompare(a.date)).slice(0, 4);
  const pipeline = new Map<string, number>();
  opportunities.forEach((item) => pipeline.set(item.currency, (pipeline.get(item.currency) ?? 0) + item.amount));
  return <>
    <section className="intro">
      <div><span className="eyebrow">The engagement workbench</span><h2>Move the engagement forward.</h2><p>Keep the evidence, the plan, and the next step in one place.</p></div>
      <button className="button" type="button" onClick={() => actions.edit({ kind: 'engagement' })}><Plus size={18} aria-hidden="true" />Capture an engagement</button>
    </section>
    <section className="metrics" aria-label="Workspace overview">
      <article className="metric"><span>Accounts</span><strong>{accountId ? 1 : workspace.accounts.length}</strong><small>Local engagement context</small></article>
      <article className="metric"><span>Open opportunities</span><strong>{opportunities.length}</strong><small>{pipeline.size ? [...pipeline].map(([currency, value]) => money(value, currency)).join(' / ') : 'No pipeline recorded'}</small></article>
      <article className="metric"><span>Open next steps</span><strong>{tasks.length}</strong><small>{tasks.filter((task) => task.dueDate && task.dueDate < today()).length} overdue</small></article>
      <article className="metric"><span>Saved drafts</span><strong>{scoped(workspace.artifacts).length}</strong><small>Review before sending</small></article>
    </section>
    <section className="panel runway">
      <div className="panel-heading"><div><span className="eyebrow">Reusable playbooks</span><h3>From first question to realized value</h3></div><span className="tag">You choose the model</span></div>
      <div className="runway-phases">
        {(['Pre-sales', 'Post-sales'] as const).map((phase) => <div className="runway-phase" key={phase}>
          <h4>{phase}</h4><div className="runway-steps">{playbooks.filter((item) => item.phase === phase).map((playbook) => <button key={playbook.id} type="button" onClick={() => actions.usePlaybook(playbook.id)}><span>{playbook.title}</span><ArrowRight size={16} aria-hidden="true" /></button>)}</div>
        </div>)}
      </div>
    </section>
    <div className="dashboard-grid">
      <section className="panel"><div className="panel-heading"><h3>Next steps</h3><button className="text-button" type="button" onClick={() => actions.edit({ kind: 'task' })}>Add next step</button></div>
        {tasks.length ? <TaskRows tasks={tasks.slice(0, 5)} accounts={workspace.accounts} actions={actions} /> : <EmptyState title="No open next steps" description="Record the next decision, owner, or action from your engagements." action="Add next step" onAction={() => actions.edit({ kind: 'task' })} />}
      </section>
      <section className="panel"><div className="panel-heading"><h3>Latest engagements</h3><span className="muted">Recorded, not inferred</span></div>
        {engagements.length ? engagements.map((engagement) => <div className="activity-row" key={engagement.id}><span className="activity-icon"><FileText size={18} aria-hidden="true" /></span><div><button className="text-button" type="button" onClick={() => actions.selectAccount(engagement.accountId)}>{engagement.title}</button><p>{workspace.accounts.find((item) => item.id === engagement.accountId)?.name} / {dateLabel(engagement.date)}</p></div><span className="tag">{engagement.kind}</span></div>)
          : <EmptyState title="Your engagement history starts here" description="Add an account, then capture notes to ground the assistant." action="Add account" onAction={() => actions.edit({ kind: 'account' })} />}
      </section>
    </div>
  </>;
}

export function AccountsView({ accounts,catalog, selectedId, actions }: { accounts: Account[];catalog:CatalogRecord[]; selectedId?: string; actions: ViewActions }) {
  const [search, setSearch] = useState('');
  const [periodId,setPeriodId]=useState('');
  const selected = accounts.find((account) => account.id === selectedId);
  const periods=catalog.filter((row)=>row.kind==='period');
  const selectedPeriod=periods.find((row)=>row.id===periodId);
  const descendants=new Set<string>(periodId?[periodId]:[]);
  if(selectedPeriod)for(let pass=0;pass<2;pass++)for(const row of periods)if(typeof row.data.parentId==='string'&&descendants.has(row.data.parentId))descendants.add(row.id);
  const filtered = accounts.filter((account) => `${account.name} ${account.industry} ${account.status??''} ${(account.topics??[]).join(' ')}`.toLowerCase().includes(search.toLowerCase()))
    .filter((account)=>!periodId||(account.periodIds??[]).some((id)=>descendants.has(id)||periods.some((parent)=>parent.id===id&&typeof selectedPeriod?.data.parentId==='string'&&parent.id===selectedPeriod.data.parentId)));
  return <>
    <div className="section-tools"><label className="search-label"><span className="sr-only">Search accounts</span><input type="search" placeholder="Search accounts..." value={search} onChange={(event) => setSearch(event.target.value)} /></label><label>Fiscal period<select value={periodId} onChange={(event)=>setPeriodId(event.target.value)}><option value="">All time</option>{periods.map((row)=><option key={row.id} value={row.id}>{String(row.data.label)}</option>)}</select></label><button className="button" type="button" onClick={() => actions.edit({ kind: 'account' })}><Plus size={16} aria-hidden="true" />Add account</button></div>
    {!accounts.length ? <EmptyState title="Add your first account" description="Start with the customer's goals and context. Nothing is imported or shared automatically." action="Add account" onAction={() => actions.edit({ kind: 'account' })} /> : <div className="account-grid">
      <section className="panel account-list" aria-label="Accounts">{filtered.length ? filtered.map((account) => <button className={`account-row ${selectedId === account.id ? 'selected' : ''}`} key={account.id} type="button" onClick={() => actions.selectAccount(account.id)} aria-pressed={selectedId === account.id}>
        <span className="account-symbol"><Building2 size={19} aria-hidden="true" /></span><span><strong>{account.name}</strong><small>{account.industry || 'Industry not recorded'}</small></span><ArrowRight size={17} aria-hidden="true" />
      </button>) : <p className="panel-padding muted">No accounts match this search.</p>}</section>
      <section className="panel account-detail">{selected ? <>
        <div className="panel-heading"><div><span className="eyebrow">Selected working context</span><h3>{selected.name}</h3></div><RecordButtons label={selected.name} onEdit={() => actions.edit({ kind: 'account', record: selected })} onDelete={() => actions.remove('account', selected.id, selected.name)} /></div>
        <div className="panel-padding"><div className="detail-meta"><span className="tag">{selected.industry || 'No industry recorded'}</span>{selected.website && <button className="text-button" type="button" onClick={() => actions.openLink(selected.website)}>Open website</button>}</div>
          <div className="detail-meta"><span className="tag">{selected.customStatusId?String(catalog.find(row=>row.id===selected.customStatusId)?.data.name??selected.status):selected.status??'draft'}</span><span className="muted">{catalog.find((row)=>row.id===selected.executiveId)?.data.name?String(catalog.find((row)=>row.id===selected.executiveId)?.data.name):'No executive assigned'}</span>{selected.annualRevenue!==undefined&&<span className="muted">ARR {money(selected.annualRevenue,selected.currency??'USD')}</span>}</div>
          {Object.entries(selected.competitorResponses??{}).map(([category,response])=><p className="help" key={category}>{category}: {response.status==='selected'?response.competitorIds.map(id=>String(catalog.find(row=>row.id===id)?.data.name??'Unavailable competitor')).join(', '):response.status}</p>)}
          <h4>Goals and context</h4><p className="note-text">{selected.notes || 'No account context recorded yet.'}</p>
          {!!selected.redFlags?.length&&<p className="note-text warning-text">Risks: {selected.redFlags.join('; ')}</p>}
          {!!selected.topics?.length&&<p className="note-text">Topics: {selected.topics.join(', ')}</p>}
          {selected.crm&&<p className="help">CRM account: {selected.crm.accountId} / {selected.crm.verifiedAt?'Observed source applied after review':'Unverified link'}</p>}
          <div className="detail-footer"><button className="button secondary" type="button" onClick={() => actions.edit({ kind: 'engagement' })}>Add engagement notes</button><button className="button secondary" type="button" onClick={()=>actions.demos(selected.id)}>Manage demos</button><button className="button secondary" type="button" onClick={()=>actions.enrich(selected)}>Enrich from CRM</button><button className="button" type="button" onClick={() => actions.usePlaybook('discovery')}>Prepare discovery<ArrowRight size={16} aria-hidden="true" /></button></div>
        </div>
      </> : <EmptyState title="Choose an account" description="Select an account to view its recorded goals and set the assistant's working context." />}</section>
    </div>}
  </>;
}

export function PipelineView({ opportunities, accounts, actions }: { opportunities: Opportunity[]; accounts: Account[]; actions: ViewActions }) {
  return <>
    <div className="section-tools"><p className="muted">Track the next decision, not just a stage. Amounts stay in their recorded currency.</p><button className="button" type="button" onClick={() => actions.edit({ kind: 'opportunity' })}><Plus size={16} aria-hidden="true" />Add opportunity</button></div>
    {!opportunities.length ? <EmptyState title="No opportunities recorded" description="Link a deal to an account, define the next decision, and track evaluation progress." action="Add opportunity" onAction={() => actions.edit({ kind: 'opportunity' })} /> :
      <div className="pipeline-board">{stageSchema.options.map((stage) => <section className="pipeline-column" key={stage} aria-label={`${stage} opportunities`}><header><h3>{stage[0]?.toUpperCase()}{stage.slice(1)}</h3><span>{opportunities.filter((item) => item.stage === stage).length}</span></header>
        {opportunities.filter((item) => item.stage === stage).map((item) => <article className="opportunity-card" key={item.id}>
          <div className="opportunity-card-head"><span className="eyebrow">{accounts.find((account) => account.id === item.accountId)?.name}</span><RecordButtons label={item.name} onEdit={() => actions.edit({ kind: 'opportunity', record: item })} onDelete={() => actions.remove('opportunity', item.id, item.name)} /></div>
          <h4>{item.name}</h4><strong className="opportunity-value">{money(item.amount, item.currency)}</strong><p>{item.nextStep || 'Record the next decision or action.'}</p>{item.closeDate && <small>Target close: {dateLabel(item.closeDate)}</small>}
        </article>)}
      </section>)}</div>}
  </>;
}

export function EngagementsView({ engagements, accounts, catalog, actions }: { engagements: Engagement[]; accounts: Account[]; catalog:CatalogRecord[]; actions: ViewActions }) {
  const [topic,setTopic]=useState('');
  const options=topicFilterOptions(catalog,engagements),selected=options.some(option=>option.key===topic)?topic:'';
  const filtered=engagements.filter(call=>!selected||callTopicKey(call)===selected);
  return <>
    <div className="section-tools"><label>Call topic filter<select value={selected} onChange={event=>setTopic(event.target.value)}><option value="">All call topics</option>{options.map(option=><option key={option.key} value={option.key}>{option.label}</option>)}</select></label></div>
    <div className="section-tools"><p className="muted">Only notes you record become local evidence for the assistant.</p><button className="button" type="button" onClick={() => actions.edit({ kind: 'engagement' })}><Plus size={16} aria-hidden="true" />Add engagement</button></div>
    {filtered.length ? <div className="engagement-list">{filtered.toSorted((a, b) => b.date.localeCompare(a.date)).map((item) => <article className="panel" key={item.id}>
      <div className="panel-heading"><div><span className="eyebrow">{accounts.find((account) => account.id === item.accountId)?.name} / {dateLabel(item.date)}</span><h3>{item.title}</h3></div><div className="inline"><span className="tag">{item.kind}</span><span className="tag">{item.status??'completed'}</span><RecordButtons label={item.title} onEdit={() => actions.edit({ kind: 'engagement', record: item })} onDelete={() => actions.remove('engagement', item.id, item.title)} /></div></div>
      <div className="panel-padding"><p className="note-text">{item.notes || 'No notes recorded.'}</p><div className="detail-meta"><span className="tag">{item.durationMinutes??0} min</span>{item.topic&&<span className="muted">{item.topic}</span>}</div><div className="detail-footer"><button className="button secondary" type="button" onClick={()=>actions.callWorkspace(item)}>Transcripts, prep and extraction</button><button className="button secondary" type="button" onClick={()=>actions.demos(item.accountId,item.id)}>Manage demos</button><button className="text-button" type="button" onClick={() => { actions.selectAccount(item.accountId); actions.usePlaybook('follow-up'); }}>Draft a follow-up<ArrowRight size={16} aria-hidden="true" /></button></div></div>
    </article>)}</div> : engagements.length?<EmptyState title="No calls match this topic" description="Choose another topic or clear the topic filter."/>:<EmptyState title="Capture your first engagement" description="Record discovery, demos, evaluations, handoffs, adoption reviews and renewal conversations." action="Add engagement" onAction={() => actions.edit({ kind: 'engagement' })} />}
  </>;
}

export function TaskRows({ tasks, accounts, actions }: { tasks: Task[]; accounts: Account[]; actions: ViewActions }) {
  return <div className="task-list">{tasks.map((task) => <div className="task-row" key={task.id}>
    <button className={`task-toggle ${task.status === 'done' ? 'done' : ''}`} type="button" aria-label={`${task.status === 'done' ? 'Reopen' : 'Complete'} ${task.title}`} onClick={() => actions.toggleTask(task)}>{task.status === 'done' ? <Check size={19} aria-hidden="true" /> : <Circle size={19} aria-hidden="true" />}</button>
    <div className="task-content"><strong className={task.status === 'done' ? 'completed' : ''}>{task.title}</strong><small>{accounts.find((account) => account.id === task.accountId)?.name ?? 'Personal next step'}{task.dueDate ? ` / Due ${dateLabel(task.dueDate)}` : ''}</small></div>
    {task.status === 'open' && task.dueDate && task.dueDate < today() && <span className="tag warning">Overdue</span>}
    <RecordButtons label={task.title} onEdit={() => actions.edit({ kind: 'task', record: task })} onDelete={() => actions.remove('task', task.id, task.title)} />
  </div>)}</div>;
}

export function TasksView({ tasks, accounts, actions }: { tasks: Task[]; accounts: Account[]; actions: ViewActions }) {
  const [showCompleted, setShowCompleted] = useState(false);
  const visible = tasks.filter((task) => showCompleted || task.status === 'open').toSorted((a, b) => (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999'));
  return <>
    <div className="section-tools"><label className="check-label"><input type="checkbox" checked={showCompleted} onChange={(event) => setShowCompleted(event.target.checked)} />Include completed steps</label><button className="button" type="button" onClick={() => actions.edit({ kind: 'task' })}><Plus size={16} aria-hidden="true" />Add next step</button></div>
    <section className="panel">{visible.length ? <TaskRows tasks={visible} accounts={accounts} actions={actions} /> : <EmptyState title="No next steps in this view" description="Turn an agreement or an open question into a trackable action." action="Add next step" onAction={() => actions.edit({ kind: 'task' })} />}</section>
  </>;
}

export function DraftsView({ artifacts, accounts, actions }: { artifacts: Artifact[]; accounts: Account[]; actions: ViewActions }) {
  const [selectedId, setSelectedId] = useState<string>();
  const selected = artifacts.find((artifact) => artifact.id === selectedId) ?? artifacts[0];
  return artifacts.length ? <div className="draft-grid">
    <section className="panel draft-list" aria-label="Saved drafts">{artifacts.map((artifact) => <button key={artifact.id} className={`draft-row ${selected?.id === artifact.id ? 'selected' : ''}`} type="button" onClick={() => setSelectedId(artifact.id)} aria-pressed={selected?.id === artifact.id}>
      <FileText size={18} aria-hidden="true" /><span><strong>{artifact.title}</strong><small>{accounts.find((account) => account.id === artifact.accountId)?.name ?? 'General draft'} / {dateLabel(artifact.createdAt)}</small></span>
    </button>)}</section>
    <article className="panel draft-detail">{selected && <>
      <div className="panel-heading"><div><span className="eyebrow">Review before sending</span><h3>{selected.title}</h3></div><RecordButtons label={selected.title} onEdit={() => actions.edit({ kind: 'artifact', record: selected })} onDelete={() => actions.remove('artifact', selected.id, selected.title)} /></div>
      <div className="draft-provenance"><span>{selected.provider} / {selected.model}</span><span>{selected.sourceIds.length} supplied source references</span></div>
      <div className="panel-padding"><Markdown content={selected.content} onOpenLink={actions.openLink} />
        <details className="source-details"><summary>Source record references</summary><ul>{selected.sourceIds.map((id) => <li key={id}><code>{id}</code></li>)}</ul>{!selected.sourceIds.length && <p>No recorded account sources were supplied.</p>}</details>
      </div>
      <footer className="draft-footer"><button className="button secondary" type="button" onClick={() => actions.copy(selected.content)}>Copy draft</button><button className="button" type="button" onClick={() => actions.exportArtifact(selected.id)}>Export Markdown</button></footer>
    </>}</article>
  </div> : <EmptyState title="No saved drafts yet" description="Run a playbook in the assistant to save an evidence-grounded draft. No communication is sent automatically." action="Choose a playbook" onAction={() => actions.usePlaybook('follow-up')} />;
}
