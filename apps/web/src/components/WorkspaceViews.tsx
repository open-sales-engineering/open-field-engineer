import { useEffect,useRef,useState,type ReactNode } from 'react';
import { ArrowLeft,ArrowRight, Building2, Check, Circle, FileText, ListChecks,MoreHorizontal,NotebookPen,Pencil, Plus,Presentation,Search,Trash2 } from 'lucide-react';
import { dateLabel, money, today } from '../lib';
import { playbooks } from '@ofe/contracts/playbooks';
import {isCompletedEngagement, stageSchema, type Account, type Artifact, type CatalogRecord, type Engagement, type Entity, type Opportunity, type Task, type Workspace } from '@ofe/contracts';
import type { RecordDraft } from './RecordEditor';
import { Markdown } from './Markdown';
import {callTopicKey} from '@ofe/contracts/domain';
import {topicFilterOptions} from './TopicPicker';
import {ActionMenu} from './ActionMenu';
import type {Page} from '../navigation';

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
  navigate(page:Page):void;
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
    <section className="intro dashboard-heading">
      <div><h2>Today</h2><p>{accountId?`Your next steps with ${workspace.accounts.find(account=>account.id===accountId)?.name??'this account'}.`:'Pick up where you left off. Keep the next customer decision in view.'}</p></div>
      {workspace.accounts.length>0&&<button className="button" type="button" onClick={() => actions.edit({ kind: 'engagement' })}><Plus size={16} aria-hidden="true" />Capture an engagement</button>}
    </section>
    <section className="metrics" aria-label="Workspace overview">
      <article className="metric"><span>Accounts</span><strong>{accountId ? 1 : workspace.accounts.length}</strong><small>Recorded customer context</small></article>
      <article className="metric"><span>Open opportunities</span><strong>{opportunities.length}</strong><small>{pipeline.size ? [...pipeline].map(([currency, value]) => money(value, currency)).join(' / ') : 'No pipeline recorded'}</small></article>
      <article className="metric"><span>Open next steps</span><strong>{tasks.length}</strong><small>{tasks.filter((task) => task.dueDate && task.dueDate < today()).length} overdue</small></article>
      <article className="metric"><span>Saved drafts</span><strong>{scoped(workspace.artifacts).length}</strong><small>Review before sending</small></article>
    </section>
    <div className="dashboard-grid">
      <section className="panel"><div className="panel-heading"><h3>Next steps</h3>{tasks.length>0&&<button className="text-button" type="button" onClick={() => actions.edit({ kind: 'task' })}>Add next step</button>}</div>
        {tasks.length ? <TaskRows tasks={tasks.slice(0, 5)} accounts={workspace.accounts} actions={actions} /> : <EmptyState title="No open next steps" description="Record the next decision, owner, or action from your engagements." action="Add next step" onAction={() => actions.edit({ kind: 'task' })} />}
      </section>
      <section className="panel"><div className="panel-heading"><h3>Latest engagements</h3><span className="muted">Recorded activity</span></div>
        {engagements.length ? engagements.map((engagement) => <div className="activity-row" key={engagement.id}><span className="activity-icon"><FileText size={18} aria-hidden="true" /></span><div><button className="text-button" type="button" onClick={() => {actions.selectAccount(engagement.accountId);actions.navigate('engagements');}}>{engagement.title}</button><p>{workspace.accounts.find((item) => item.id === engagement.accountId)?.name} / {dateLabel(engagement.date)}</p></div><span className="tag">{engagement.kind}</span></div>)
          : <EmptyState title={workspace.accounts.length?'Capture a customer conversation':'Start with an account'} description={workspace.accounts.length?'Turn your next conversation into useful notes and clear next steps.':"Add a customer's goals and context, then capture conversations as you go."} action={workspace.accounts.length?'Capture an engagement':'Add account'} onAction={() => actions.edit({ kind: workspace.accounts.length?'engagement':'account' })} />}
      </section>
    </div>
    <section className="panel runway">
      <div className="panel-heading"><div><span className="eyebrow">Reusable playbooks</span><h3>From first question to realized value</h3></div><span className="tag">You choose the model</span></div>
      <div className="runway-phases">
        {(['Pre-sales', 'Post-sales'] as const).map((phase) => <div className="runway-phase" key={phase}>
          <h4>{phase}</h4><div className="runway-steps">{playbooks.filter((item) => item.phase === phase).map((playbook) => <button key={playbook.id} type="button" onClick={() => actions.usePlaybook(playbook.id)}><span>{playbook.title}</span><ArrowRight size={16} aria-hidden="true" /></button>)}</div>
        </div>)}
      </div>
    </section>
  </>;
}

export function AccountsView({ workspace,catalog, selectedId, actions,tools,demo,review,readOnly=false }: { workspace:Workspace;catalog:CatalogRecord[]; selectedId?: string; actions: ViewActions;tools:ReactNode;demo?:ReactNode;review?:ReactNode;readOnly?:boolean }) {
  const [search, setSearch] = useState('');
  const [periodId,setPeriodId]=useState('');
  const [backFromId,setBackFromId]=useState<string>();
  const accounts=workspace.accounts;
  const selected = accounts.find((account) => account.id === selectedId);
  const detailOpen=Boolean(selected&&backFromId!==selected.id);
  const detailHeading=useRef<HTMLHeadingElement>(null),directory=useRef<HTMLElement>(null);
  useEffect(()=>{
    if(!window.matchMedia('(max-width: 759px)').matches)return;
    if(detailOpen)detailHeading.current?.focus();
    else if(selectedId)directory.current?.querySelector<HTMLButtonElement>('.account-row.selected')?.focus();
  },[detailOpen,selectedId]);
  const periods=catalog.filter((row)=>row.kind==='period');
  const selectedPeriod=periods.find((row)=>row.id===periodId);
  const descendants=new Set<string>(periodId?[periodId]:[]);
  if(selectedPeriod)for(let pass=0;pass<2;pass++)for(const row of periods)if(typeof row.data.parentId==='string'&&descendants.has(row.data.parentId))descendants.add(row.id);
  const filtered = accounts.filter((account) => `${account.name} ${account.industry} ${account.status??''} ${(account.topics??[]).join(' ')}`.toLowerCase().includes(search.toLowerCase()))
    .filter((account)=>!periodId||(account.periodIds??[]).some((id)=>descendants.has(id)||periods.some((parent)=>parent.id===id&&typeof selectedPeriod?.data.parentId==='string'&&parent.id===selectedPeriod.data.parentId)));
  const status=(account:Account)=>{
    const label=account.customStatusId?String(catalog.find(row=>row.id===account.customStatusId)?.data.name??account.status??'draft'):(account.status??'draft').replaceAll('-',' ');
    return label.charAt(0).toUpperCase()+label.slice(1);
  };
  const catalogName=(id:string|null|undefined)=>catalog.find(row=>row.id===id)?.data.name;
  if(!accounts.length)return <section className="panel accounts-empty" aria-labelledby="first-account-heading">
    <div className="accounts-empty-body"><span className="account-empty-symbol"><Building2 size={30} aria-hidden="true"/></span><span className="eyebrow">Customer workspace</span><h2 id="first-account-heading">Add your first account</h2><p>Give your customer work a home. Keep goals, conversations and next steps together, starting with just a name.</p>
      {readOnly?<p className="help">Ask an owner, admin or member to add accounts to this workspace.</p>:<div className="empty-actions"><button className="button" type="button" onClick={()=>actions.edit({kind:'account'})}><Plus size={16} aria-hidden="true"/>Add account</button>{tools}</div>}
      {readOnly&&tools}
      <p className="help">Nothing is imported or shared with external services automatically.</p>
    </div>
    <div className="accounts-empty-guide"><div><FileText size={18} aria-hidden="true"/><strong>Keep the context</strong><p>Goals, stakeholders and technical constraints.</p></div><div><NotebookPen size={18} aria-hidden="true"/><strong>Capture conversations</strong><p>Notes and source-backed follow-ups.</p></div><div><ListChecks size={18} aria-hidden="true"/><strong>Make the next move</strong><p>Clear decisions and owned next steps.</p></div></div>
    {demo}
  </section>;
  return <div className="accounts-workspace" data-detail-open={detailOpen}>
    <div className="account-toolbar"><div className="account-filters"><label className="search-label search-field"><Search size={16} aria-hidden="true"/><span className="sr-only">Search accounts</span><input type="search" placeholder="Search accounts..." value={search} onChange={event=>setSearch(event.target.value)}/></label>
      {periods.length>0&&<label className="period-filter"><span className="sr-only">Fiscal period</span><select value={periodId} onChange={event=>setPeriodId(event.target.value)}><option value="">All fiscal periods</option>{periods.map(row=><option key={row.id} value={row.id}>{String(row.data.label)}</option>)}</select></label>}</div>
      <div className="account-toolbar-actions">{tools}{!readOnly&&<button className="button" type="button" onClick={()=>actions.edit({kind:'account'})}><Plus size={16} aria-hidden="true"/>Add account</button>}</div>
    </div>
    <div className="account-grid">
      <section className="panel account-list" aria-label="Accounts" ref={directory}><div className="account-list-heading"><strong>{filtered.length} {filtered.length===1?'account':'accounts'}</strong><span>Select your working context</span></div>{filtered.length?filtered.map(account=><button className={`account-row${selectedId===account.id?' selected':''}`} key={account.id} type="button" onClick={()=>{setBackFromId(undefined);actions.selectAccount(account.id);}} aria-pressed={selectedId===account.id}>
        <span className="account-symbol" aria-hidden="true">{account.name.trim().split(/\s+/).slice(0,2).map(name=>name[0]).join('').toUpperCase()}</span><span><strong>{account.name}</strong><small>{account.industry||'Industry not recorded'}</small><span className="account-row-state">{selectedId===account.id?'Working account':status(account)}</span></span>{account.annualRevenue!==undefined&&<span className="account-revenue">{money(account.annualRevenue,account.currency??'USD')}</span>}
      </button>):<div className="panel-padding"><p className="muted">No accounts match these filters.</p><button className="text-button" type="button" onClick={()=>{setSearch('');setPeriodId('');}}>Clear account filters</button></div>}</section>
      <section className="panel account-detail">{selected?<>
        <button type="button" className="text-button account-back" onClick={()=>setBackFromId(selected.id)}><ArrowLeft size={16} aria-hidden="true"/>All accounts</button>
        <div className="panel-heading account-detail-heading"><div><span className="eyebrow">Working account</span><h2 ref={detailHeading} tabIndex={-1}>{selected.name}</h2><p className="muted">{selected.industry||'Industry not recorded'}</p></div><span className="tag">{status(selected)}</span></div>
        <div className="account-detail-actions"><button className="button" type="button" disabled={readOnly} onClick={()=>actions.usePlaybook('discovery')}>Prepare discovery<ArrowRight size={16} aria-hidden="true"/></button><button className="button secondary" type="button" disabled={readOnly} onClick={()=>actions.edit({kind:'engagement'})}>Add engagement notes</button><button className="icon-button" type="button" disabled={readOnly} aria-label={`Edit ${selected.name}`} title="Edit account" onClick={()=>actions.edit({kind:'account',record:selected})}><Pencil size={16} aria-hidden="true"/></button>
          <ActionMenu label="More account actions" icon={MoreHorizontal} actions={[
            {label:'Manage demos',icon:Presentation,onSelect:()=>actions.demos(selected.id)},
            {label:'Enrich from CRM',disabled:readOnly,onSelect:()=>actions.enrich(selected)},
            {label:`Delete ${selected.name}`,icon:Trash2,danger:true,disabled:readOnly,onSelect:()=>actions.remove('account',selected.id,selected.name)},
          ]}/>
        </div>
        <div className="panel-padding account-dossier">
          <dl className="account-facts"><div><dt>Status</dt><dd>{status(selected)}</dd></div><div><dt>Account executive</dt><dd>{String(catalogName(selected.executiveId)??'Unassigned')}</dd></div><div><dt>Territory</dt><dd>{String(catalogName(selected.territoryId)??'Unassigned')}</dd></div><div><dt>Annual recurring revenue</dt><dd>{selected.annualRevenue===undefined?'Not recorded':money(selected.annualRevenue,selected.currency??'USD')}</dd></div>{selected.website&&<div><dt>Website</dt><dd><button className="text-button" type="button" onClick={()=>actions.openLink(selected.website)}>Open website<ArrowRight size={13} aria-hidden="true"/></button></dd></div>}{selected.crm&&<div><dt>CRM account</dt><dd>{selected.crm.accountId}<small>{selected.crm.verifiedAt?'Observed source applied after review':'Unverified link'}</small></dd></div>}</dl>
          <section><h3>Goals and context</h3><p className="note-text">{selected.notes||'No account context recorded yet.'}</p></section>
          {!!selected.redFlags?.length&&<section className="account-risks"><h3>Risks and red flags</h3><ul>{selected.redFlags.map((risk,index)=><li key={index}>{risk}</li>)}</ul></section>}
          {!!selected.topics?.length&&<section><h3>Topics</h3><div className="row-actions">{selected.topics.map((topic,index)=><span className="tag" key={index}>{topic}</span>)}</div></section>}
          {(Object.keys(selected.competitorResponses??{}).length>0||review)&&<section className="account-competition"><h3>Competitive context</h3>{Object.entries(selected.competitorResponses??{}).map(([category,response])=><p className="help" key={category}><strong>{category}:</strong> {response.status==='selected'?response.competitorIds.map(id=>String(catalogName(id)??'Unavailable competitor')).join(', '):response.status}</p>)}{review}</section>}
          <section className="account-related"><h3>Related work</h3><div>{([
            ['pipeline','Opportunities',workspace.opportunities],
            ['engagements','Engagements',workspace.engagements],
            ['tasks','Next steps',workspace.tasks.filter(task=>task.status==='open')],
            ['drafts','Drafts',workspace.artifacts],
          ]as const).map(([page,label,records])=><button type="button" key={page} onClick={()=>actions.navigate(page)}><strong>{records.filter(record=>record.accountId===selected.id).length}</strong><span>{label}</span><ArrowRight size={14} aria-hidden="true"/></button>)}</div></section>
        </div>
      </>:<EmptyState title="Choose an account" description="Select an account to see its goals, related work and next decisions. This also sets your working account."/>}</section>
    </div>
  </div>;
}

export function PipelineView({ opportunities, accounts, actions }: { opportunities: Opportunity[]; accounts: Account[]; actions: ViewActions }) {
  return <>
    <div className="section-tools"><p className="muted">Track the next decision, not just a stage. Amounts stay in their recorded currency.</p>{opportunities.length>0&&<button className="button" type="button" onClick={() => actions.edit({ kind: 'opportunity' })}><Plus size={16} aria-hidden="true" />Add opportunity</button>}</div>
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
    {engagements.length>0&&<div className="section-tools"><label>Call topic filter<select value={selected} onChange={event=>setTopic(event.target.value)}><option value="">All call topics</option>{options.map(option=><option key={option.key} value={option.key}>{option.label}</option>)}</select></label><button className="button" type="button" onClick={() => actions.edit({ kind: 'engagement' })}><Plus size={16} aria-hidden="true" />Add engagement</button></div>}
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
    <div className="section-tools"><label className="check-label"><input type="checkbox" checked={showCompleted} onChange={(event) => setShowCompleted(event.target.checked)} />Include completed steps</label>{visible.length>0&&<button className="button" type="button" onClick={() => actions.edit({ kind: 'task' })}><Plus size={16} aria-hidden="true" />Add next step</button>}</div>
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
