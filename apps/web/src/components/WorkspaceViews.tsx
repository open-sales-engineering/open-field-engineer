import { useEffect,useRef,useState,type ReactNode } from 'react';
import { ArrowLeft,ArrowRight, Building2, Check, Circle, FileText, ListChecks,MoreHorizontal,NotebookPen,Pencil, Plus,Presentation,Search,Trash2 } from 'lucide-react';
import { dateLabel, money, today } from '../lib';
import { playbooks } from '@ofe/contracts/playbooks';
import {defaultStages, isCompletedEngagement, type Account, type Artifact, type CatalogRecord, type Engagement, type Entity, type Opportunity, type Task, type Workspace } from '@ofe/contracts';
import type { RecordDraft } from './RecordEditor';
import { Markdown } from './Markdown';
import {callTopicKey,catalogLabel} from '@ofe/contracts/domain';
import {topicFilterOptions} from './TopicPicker';
import {ActionMenu} from './ActionMenu';
import type {Page} from '../navigation';
import {lower,usePersona,withArticle} from '../personas';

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

export function Dashboard({ workspace, catalog, accountId, actions }: { workspace: Workspace; catalog:CatalogRecord[]; accountId?: string; actions: ViewActions }) {
  const scoped = <T extends { accountId?: string }>(records: T[]) => accountId ? records.filter((item) => item.accountId === accountId) : records;
  const opportunities = scoped(workspace.opportunities).filter((item) => item.stage !== 'won' && item.stage !== 'lost');
  const tasks = scoped(workspace.tasks).filter((item) => item.status === 'open').sort((a, b) => (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999'));
  const engagements = scoped(workspace.engagements).filter(isCompletedEngagement).toSorted((a, b) => b.date.localeCompare(a.date)).slice(0, 4);
  const pipeline = new Map<string, number>();
  opportunities.forEach((item) => pipeline.set(item.currency, (pipeline.get(item.currency) ?? 0) + item.amount));
  const persona=usePersona(),terms=persona.terms;
  const recentSince=today(-30);
  const recent=scoped(workspace.engagements).filter(item=>isCompletedEngagement(item)&&item.date>=recentSince).length;
  const captureEngagement=`Capture ${withArticle(lower(terms.engagement.one))}`;
  return <>
    <section className="intro dashboard-heading">
      <div><h2>Today</h2><p>{accountId?`Your ${lower(terms.task.many)} with ${workspace.accounts.find(row=>row.id===accountId)?.name??`this ${lower(terms.account.one)}`}.`:persona.definition.overview.intro}</p></div>
      {workspace.accounts.length>0&&<button className="button" type="button" onClick={() => actions.edit({ kind: 'engagement' })}><Plus size={16} aria-hidden="true" />{captureEngagement}</button>}
    </section>
    <section className="metrics" aria-label="Workspace overview">
      <article className="metric"><span>{terms.account.many}</span><strong>{accountId ? 1 : workspace.accounts.length}</strong><small>Recorded customer context</small></article>
      {persona.visible('pipeline')?<article className="metric"><span>Open {lower(terms.opportunity.many)}</span><strong>{opportunities.length}</strong><small>{pipeline.size ? [...pipeline].map(([currency, value]) => money(value, currency)).join(' / ') : `No ${lower(persona.defaultLabel('pipeline'))} recorded`}</small></article>
        :<article className="metric"><span>Recent {lower(terms.engagement.many)}</span><strong>{recent}</strong><small>Completed in the last 30 days</small></article>}
      <article className="metric"><span>Open {lower(terms.task.many)}</span><strong>{tasks.length}</strong><small>{tasks.filter((task) => task.dueDate && task.dueDate < today()).length} overdue</small></article>
      <article className="metric"><span>Saved drafts</span><strong>{scoped(workspace.artifacts).length}</strong><small>Review before sending</small></article>
    </section>
    <div className="dashboard-grid">
      <section className="panel"><div className="panel-heading"><h3>{terms.task.many}</h3>{tasks.length>0&&<button className="text-button" type="button" onClick={() => actions.edit({ kind: 'task' })}>Add {lower(terms.task.one)}</button>}</div>
        {tasks.length ? <TaskRows tasks={tasks.slice(0, 5)} accounts={workspace.accounts} actions={actions} /> : <EmptyState title={`No open ${lower(terms.task.many)}`} description={`Record the next decision, owner, or action from your ${lower(terms.engagement.many)}.`} action={`Add ${lower(terms.task.one)}`} onAction={() => actions.edit({ kind: 'task' })} />}
      </section>
      <section className="panel"><div className="panel-heading"><h3>Latest {lower(terms.engagement.many)}</h3><span className="muted">Recorded activity</span></div>
        {engagements.length ? engagements.map((engagement) => <div className="activity-row" key={engagement.id}><span className="activity-icon"><FileText size={18} aria-hidden="true" /></span><div><button className="text-button" type="button" onClick={() => {actions.selectAccount(engagement.accountId);actions.navigate('engagements');}}>{engagement.title}</button><p>{workspace.accounts.find((item) => item.id === engagement.accountId)?.name} / {dateLabel(engagement.date)}</p></div><span className="tag">{catalogLabel(catalog,engagement.customKindId,engagement.kind)}</span></div>)
          : <EmptyState title={workspace.accounts.length?'Capture a customer conversation':`Start with ${withArticle(lower(terms.account.one))}`} description={workspace.accounts.length?`Turn your next conversation into useful notes and clear ${lower(terms.task.many)}.`:"Add a customer's goals and context, then capture conversations as you go."} action={workspace.accounts.length?captureEngagement:`Add ${lower(terms.account.one)}`} onAction={() => actions.edit({ kind: workspace.accounts.length?'engagement':'account' })} />}
      </section>
    </div>
    <section className="panel runway">
      <div className="panel-heading"><div><span className="eyebrow">Reusable playbooks</span><h3>{persona.definition.playbooks.title}</h3></div><span className="tag">You choose the model</span></div>
      <div className="runway-phases">
        {persona.definition.playbooks.groups.map((group) => <div className="runway-phase" key={group.label}>
          <h4>{group.label}</h4><div className="runway-steps">{group.ids.flatMap((id) => playbooks.filter((item) => item.id === id)).map((playbook) => <button key={playbook.id} type="button" onClick={() => actions.usePlaybook(playbook.id)}><span>{playbook.title}</span><ArrowRight size={16} aria-hidden="true" /></button>)}</div>
        </div>)}
      </div>
    </section>
  </>;
}

export function AccountsView({ workspace,catalog, selectedId, actions,tools,demo,review,readOnly=false }: { workspace:Workspace;catalog:CatalogRecord[]; selectedId?: string; actions: ViewActions;tools:ReactNode;demo?:ReactNode;review?:ReactNode;readOnly?:boolean }) {
  const [search, setSearch] = useState('');
  const [periodId,setPeriodId]=useState('');
  const [backFromId,setBackFromId]=useState<string>();
  const persona=usePersona(),{account:term,engagement,task}=persona.terms,one=lower(term.one),many=lower(term.many);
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
    <div className="accounts-empty-body"><span className="account-empty-symbol"><Building2 size={30} aria-hidden="true"/></span><span className="eyebrow">Customer workspace</span><h2 id="first-account-heading">Add your first {one}</h2><p>Give your customer work a home. Keep goals, conversations and next steps together, starting with just a name.</p>
      {readOnly?<p className="help">Ask an owner, admin or member to add {many} to this workspace.</p>:<div className="empty-actions"><button className="button" type="button" onClick={()=>actions.edit({kind:'account'})}><Plus size={16} aria-hidden="true"/>Add {one}</button>{tools}</div>}
      {readOnly&&tools}
      <p className="help">Nothing is imported or shared with external services automatically.</p>
    </div>
    <div className="accounts-empty-guide"><div><FileText size={18} aria-hidden="true"/><strong>Keep the context</strong><p>Goals, stakeholders and technical constraints.</p></div><div><NotebookPen size={18} aria-hidden="true"/><strong>Capture conversations</strong><p>Notes and source-backed follow-ups.</p></div><div><ListChecks size={18} aria-hidden="true"/><strong>Make the next move</strong><p>Clear decisions and owned {lower(task.many)}.</p></div></div>
    {demo}
  </section>;
  return <div className="accounts-workspace" data-detail-open={detailOpen}>
    <div className="account-toolbar"><div className="account-filters"><label className="search-label search-field"><Search size={16} aria-hidden="true"/><span className="sr-only">Search {many}</span><input type="search" placeholder={`Search ${many}...`} value={search} onChange={event=>setSearch(event.target.value)}/></label>
      {periods.length>0&&<label className="period-filter"><span className="sr-only">Fiscal period</span><select value={periodId} onChange={event=>setPeriodId(event.target.value)}><option value="">All fiscal periods</option>{periods.map(row=><option key={row.id} value={row.id}>{String(row.data.label)}</option>)}</select></label>}</div>
      <div className="account-toolbar-actions">{tools}{!readOnly&&<button className="button" type="button" onClick={()=>actions.edit({kind:'account'})}><Plus size={16} aria-hidden="true"/>Add {one}</button>}</div>
    </div>
    <div className="account-grid">
      <section className="panel account-list" aria-label={term.many} ref={directory}><div className="account-list-heading"><strong>{filtered.length} {filtered.length===1?one:many}</strong><span>Select your working context</span></div>{filtered.length?filtered.map(account=><button className={`account-row${selectedId===account.id?' selected':''}`} key={account.id} type="button" onClick={()=>{setBackFromId(undefined);actions.selectAccount(account.id);}} aria-pressed={selectedId===account.id}>
        <span className="account-symbol" aria-hidden="true">{account.name.trim().split(/\s+/).slice(0,2).map(name=>name[0]).join('').toUpperCase()}</span><span><strong>{account.name}</strong><small>{account.industry||'Industry not recorded'}</small><span className="account-row-state">{selectedId===account.id?`Working ${one}`:status(account)}</span></span>{account.annualRevenue!==undefined&&<span className="account-revenue">{money(account.annualRevenue,account.currency??'USD')}</span>}
      </button>):<div className="panel-padding"><p className="muted">No {many} match these filters.</p><button className="text-button" type="button" onClick={()=>{setSearch('');setPeriodId('');}}>Clear {one} filters</button></div>}</section>
      <section className="panel account-detail">{selected?<>
        <button type="button" className="text-button account-back" onClick={()=>setBackFromId(selected.id)}><ArrowLeft size={16} aria-hidden="true"/>All {many}</button>
        <div className="panel-heading account-detail-heading"><div><span className="eyebrow">Working {one}</span><h2 ref={detailHeading} tabIndex={-1}>{selected.name}</h2><p className="muted">{selected.industry||'Industry not recorded'}</p></div><span className="tag">{status(selected)}</span></div>
        <div className="account-detail-actions"><button className="button" type="button" disabled={readOnly} onClick={()=>actions.usePlaybook(persona.definition.accountAction.playbook)}>{persona.definition.accountAction.label}<ArrowRight size={16} aria-hidden="true"/></button><button className="button secondary" type="button" disabled={readOnly} onClick={()=>actions.edit({kind:'engagement'})}>Add {lower(engagement.one)} notes</button><button className="icon-button" type="button" disabled={readOnly} aria-label={`Edit ${selected.name}`} title={`Edit ${one}`} onClick={()=>actions.edit({kind:'account',record:selected})}><Pencil size={16} aria-hidden="true"/></button>
          <ActionMenu label={`More ${one} actions`} icon={MoreHorizontal} actions={[
            ...persona.visible('demos')?[{label:'Manage demos',icon:Presentation,onSelect:()=>actions.demos(selected.id)}]:[],
            {label:'Enrich from CRM',disabled:readOnly,onSelect:()=>actions.enrich(selected)},
            {label:`Delete ${selected.name}`,icon:Trash2,danger:true,disabled:readOnly,onSelect:()=>actions.remove('account',selected.id,selected.name)},
          ]}/>
        </div>
        <div className="panel-padding account-dossier">
          <dl className="account-facts"><div><dt>Status</dt><dd>{status(selected)}</dd></div><div><dt>Account executive</dt><dd>{String(catalogName(selected.executiveId)??'Unassigned')}</dd></div><div><dt>Territory</dt><dd>{String(catalogName(selected.territoryId)??'Unassigned')}</dd></div><div><dt>Annual recurring revenue</dt><dd>{selected.annualRevenue===undefined?'Not recorded':money(selected.annualRevenue,selected.currency??'USD')}</dd></div>{selected.website&&<div><dt>Website</dt><dd><button className="text-button" type="button" onClick={()=>actions.openLink(selected.website)}>Open website<ArrowRight size={13} aria-hidden="true"/></button></dd></div>}{selected.crm&&<div><dt>CRM account</dt><dd>{selected.crm.accountId}<small>{selected.crm.verifiedAt?'Observed source applied after review':'Unverified link'}</small></dd></div>}</dl>
          <section><h3>Goals and context</h3><p className="note-text">{selected.notes||`No ${one} context recorded yet.`}</p></section>
          {!!selected.redFlags?.length&&<section className="account-risks"><h3>Risks and red flags</h3><ul>{selected.redFlags.map((risk,index)=><li key={index}>{risk}</li>)}</ul></section>}
          {!!selected.topics?.length&&<section><h3>Topics</h3><div className="row-actions">{selected.topics.map((topic,index)=><span className="tag" key={index}>{topic}</span>)}</div></section>}
          {(Object.keys(selected.competitorResponses??{}).length>0||review)&&<section className="account-competition"><h3>Competitive context</h3>{Object.entries(selected.competitorResponses??{}).map(([category,response])=><p className="help" key={category}><strong>{category}:</strong> {response.status==='selected'?response.competitorIds.map(id=>String(catalogName(id)??'Unavailable competitor')).join(', '):response.status}</p>)}{review}</section>}
          <section className="account-related"><h3>Related work</h3><div>{([
            ['pipeline',persona.terms.opportunity.many,workspace.opportunities],
            ['engagements',engagement.many,workspace.engagements],
            ['tasks',task.many,workspace.tasks.filter(row=>row.status==='open')],
            ['drafts','Drafts',workspace.artifacts],
          ]as const).filter(([page])=>persona.visible(page)).map(([page,label,records])=><button type="button" key={page} onClick={()=>actions.navigate(page)}><strong>{records.filter(record=>record.accountId===selected.id).length}</strong><span>{label}</span><ArrowRight size={14} aria-hidden="true"/></button>)}</div></section>
        </div>
      </>:<EmptyState title={`Choose ${withArticle(one)}`} description={`Select ${withArticle(one)} to see its goals, related work and next decisions. This also sets your working ${one}.`}/>}</section>
    </div>
  </div>;
}

export function PipelineView({ opportunities, accounts, catalog, actions }: { opportunities: Opportunity[]; accounts: Account[]; catalog:CatalogRecord[]; actions: ViewActions }) {
  const {terms}=usePersona(),one=lower(terms.opportunity.one),many=lower(terms.opportunity.many);
  const own=catalog.filter(row=>row.kind==='stage');
  // Workspace-defined stages replace the built-in columns; a built-in column stays only while records still use it.
  const columns=[
    ...own.map(row=>({key:row.id,label:String(row.data.name),items:opportunities.filter(item=>item.customStageId===row.id)})),
    ...[...defaultStages,'open' as const].map(stage=>({key:stage,label:catalogLabel([],undefined,stage),items:opportunities.filter(item=>item.stage===stage&&!own.some(row=>row.id===item.customStageId))})).filter(column=>column.items.length||!own.length&&column.key!=='open'),
  ];
  return <>
    <div className="section-tools"><p className="muted">Stages follow your own process: define them under Settings, Customer catalogs. Amounts stay in their recorded currency.</p>{opportunities.length>0&&<button className="button" type="button" onClick={() => actions.edit({ kind: 'opportunity' })}><Plus size={16} aria-hidden="true" />Add {one}</button>}</div>
    {!opportunities.length ? <EmptyState title={`No ${many} recorded`} description={`Link ${withArticle(one)} to ${withArticle(lower(terms.account.one))}, define the next decision, and track its progress.`} action={`Add ${one}`} onAction={() => actions.edit({ kind: 'opportunity' })} /> :
      <div className="pipeline-board">{columns.map((column) => <section className="pipeline-column" key={column.key} aria-label={`${column.label} ${many}`}><header><h3>{column.label}</h3><span>{column.items.length}</span></header>
        {column.items.map((item) => <article className="opportunity-card" key={item.id}>
          <div className="opportunity-card-head"><span className="eyebrow">{accounts.find((account) => account.id === item.accountId)?.name}</span><RecordButtons label={item.name} onEdit={() => actions.edit({ kind: 'opportunity', record: item })} onDelete={() => actions.remove('opportunity', item.id, item.name)} /></div>
          <h4>{item.name}</h4><strong className="opportunity-value">{money(item.amount, item.currency)}</strong><p>{item.nextStep || 'Record the next decision or action.'}</p>{item.closeDate && <small>Target close: {dateLabel(item.closeDate)}</small>}
        </article>)}
      </section>)}</div>}
  </>;
}

export function EngagementsView({ engagements, accounts, catalog, actions }: { engagements: Engagement[]; accounts: Account[]; catalog:CatalogRecord[]; actions: ViewActions }) {
  const [topic,setTopic]=useState('');
  const persona=usePersona(),one=lower(persona.terms.engagement.one);
  const options=topicFilterOptions(catalog,engagements),selected=options.some(option=>option.key===topic)?topic:'';
  const filtered=engagements.filter(call=>!selected||callTopicKey(call)===selected);
  return <>
    {engagements.length>0&&<div className="section-tools"><label>Call topic filter<select value={selected} onChange={event=>setTopic(event.target.value)}><option value="">All call topics</option>{options.map(option=><option key={option.key} value={option.key}>{option.label}</option>)}</select></label><button className="button" type="button" onClick={() => actions.edit({ kind: 'engagement' })}><Plus size={16} aria-hidden="true" />Add {one}</button></div>}
    {filtered.length ? <div className="engagement-list">{filtered.toSorted((a, b) => b.date.localeCompare(a.date)).map((item) => <article className="panel" key={item.id}>
      <div className="panel-heading"><div><span className="eyebrow">{accounts.find((account) => account.id === item.accountId)?.name} / {dateLabel(item.date)}</span><h3>{item.title}</h3></div><div className="inline"><span className="tag">{catalogLabel(catalog,item.customKindId,item.kind)}</span><span className="tag">{item.status??'completed'}</span><RecordButtons label={item.title} onEdit={() => actions.edit({ kind: 'engagement', record: item })} onDelete={() => actions.remove('engagement', item.id, item.title)} /></div></div>
      <div className="panel-padding"><p className="note-text">{item.notes || 'No notes recorded.'}</p><div className="detail-meta"><span className="tag">{item.durationMinutes??0} min</span>{item.topic&&<span className="muted">{item.topic}</span>}</div><div className="detail-footer"><button className="button secondary" type="button" onClick={()=>actions.callWorkspace(item)}>Transcripts, prep and extraction</button>{persona.visible('demos')&&<button className="button secondary" type="button" onClick={()=>actions.demos(item.accountId,item.id)}>Manage demos</button>}<button className="text-button" type="button" onClick={() => { actions.selectAccount(item.accountId); actions.usePlaybook('follow-up'); }}>Draft a follow-up<ArrowRight size={16} aria-hidden="true" /></button></div></div>
    </article>)}</div> : engagements.length?<EmptyState title="No calls match this topic" description="Choose another topic or clear the topic filter."/>:<EmptyState title={`Capture your first ${one}`} description={persona.definition.overview.emptyEngagements} action={`Add ${one}`} onAction={() => actions.edit({ kind: 'engagement' })} />}
  </>;
}

export function TaskRows({ tasks, accounts, actions }: { tasks: Task[]; accounts: Account[]; actions: ViewActions }) {
  const {terms}=usePersona();
  return <div className="task-list">{tasks.map((task) => <div className="task-row" key={task.id}>
    <button className={`task-toggle ${task.status === 'done' ? 'done' : ''}`} type="button" aria-label={`${task.status === 'done' ? 'Reopen' : 'Complete'} ${task.title}`} onClick={() => actions.toggleTask(task)}>{task.status === 'done' ? <Check size={19} aria-hidden="true" /> : <Circle size={19} aria-hidden="true" />}</button>
    <div className="task-content"><strong className={task.status === 'done' ? 'completed' : ''}>{task.title}</strong><small>{accounts.find((account) => account.id === task.accountId)?.name ?? `Personal ${lower(terms.task.one)}`}{task.dueDate ? ` / Due ${dateLabel(task.dueDate)}` : ''}</small></div>
    {task.status === 'open' && task.dueDate && task.dueDate < today() && <span className="tag warning">Overdue</span>}
    <RecordButtons label={task.title} onEdit={() => actions.edit({ kind: 'task', record: task })} onDelete={() => actions.remove('task', task.id, task.title)} />
  </div>)}</div>;
}

export function TasksView({ tasks, accounts, actions }: { tasks: Task[]; accounts: Account[]; actions: ViewActions }) {
  const [showCompleted, setShowCompleted] = useState(false);
  const {terms}=usePersona(),one=lower(terms.task.one);
  const visible = tasks.filter((task) => showCompleted || task.status === 'open').toSorted((a, b) => (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999'));
  return <>
    <div className="section-tools"><label className="check-label"><input type="checkbox" checked={showCompleted} onChange={(event) => setShowCompleted(event.target.checked)} />Include completed steps</label>{visible.length>0&&<button className="button" type="button" onClick={() => actions.edit({ kind: 'task' })}><Plus size={16} aria-hidden="true" />Add {one}</button>}</div>
    <section className="panel">{visible.length ? <TaskRows tasks={visible} accounts={accounts} actions={actions} /> : <EmptyState title={`No ${lower(terms.task.many)} in this view`} description="Turn an agreement or an open question into a trackable action." action={`Add ${one}`} onAction={() => actions.edit({ kind: 'task' })} />}</section>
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
