import { useState, type FormEvent } from 'react';
import {defaultStages, engagementStatusSchema, engagementKindSchema, stageSchema, type Account, type AppState, type Artifact, type CatalogRecord, type Engagement, type Mutation, type Opportunity, type Result, type Task } from '@ofe/contracts';
import { formText, today } from '../lib';
import { Modal } from './Modal';
import {accountStatusSchema as AccountStatus,accountSchema} from '@ofe/contracts';
import {TopicPicker,topicSelection} from './TopicPicker';
import {lower,usePersona,withArticle} from '../personas';
import {catalogFields,catalogLabel} from '@ofe/contracts/domain';

interface Choice{value:string;label:string}
// Workspace-defined values replace the built-in list; a record keeps a built-in value it already has.
function vocabulary(catalog:CatalogRecord[],kind:'stage'|'engagement-type',builtIn:readonly string[]):Choice[]{
  const own=catalog.filter(row=>row.kind===kind).map(row=>({value:`custom:${row.id}`,label:String(row.data.name)}));
  return own.length?own:builtIn.map(value=>({value,label:catalogLabel([],undefined,value)}));
}
const choices=(options:Choice[],current?:string):Choice[]=>!current||options.some(option=>option.value===current)?options:[{value:current,label:catalogLabel([],undefined,current)},...options];
const customId=(value:string)=>value.startsWith('custom:')?value.slice(7):null;

export type RecordDraft =
  | { kind: 'account'; record?: Account }
  | { kind: 'opportunity'; record?: Opportunity }
  | { kind: 'engagement'; record?: Engagement }
  | { kind: 'task'; record?: Task }
  | { kind: 'artifact'; record: Artifact };

export function RecordEditor({ draft, accounts, catalog, accountId, onSave, onClose }: {
  draft: RecordDraft; accounts: Account[]; catalog:CatalogRecord[]; accountId?: string;
  onSave(mutation: Mutation): Promise<Result<AppState>>; onClose(): void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const {terms}=usePersona(),accountTerm=terms.account.one;
  const names = { account: lower(accountTerm), opportunity: lower(terms.opportunity.one), engagement: `${lower(terms.engagement.one)} notes`, task: lower(terms.task.one), artifact: 'draft' };
  const [callStatus,setCallStatus]=useState(draft.kind==='engagement'?draft.record?.status??'completed':'completed');
  const stages=vocabulary(catalog,'stage',defaultStages),kinds=vocabulary(catalog,'engagement-type',engagementKindSchema.options);
  const competitors=catalog.filter(row=>row.kind==='competitor');
  const categories=[...new Set(competitors.map(row=>String(row.data.category||'General')))];
  const [responseModes,setResponseModes]=useState<Record<string,string>>(()=>Object.fromEntries(categories.map(category=>[category,draft.kind==='account'?draft.record?.competitorResponses?.[category]?.status??(competitors.some(row=>String(row.data.category||'General')===category&&draft.record?.competitorIds?.includes(row.id))?'selected':'unknown'):'unknown'])));
  const title = `${draft.record ? 'Edit' : 'Add'} ${names[draft.kind]}`;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    const form = new FormData(event.currentTarget);
    const value = (name: string) => formText(form, name);
    let mutation: Mutation;
    try {
    switch (draft.kind) {
      case 'account':
        mutation = {
          ...draft.record,type:'save-account',id:draft.record?.id,name:value('name'),industry:value('industry'),website:value('website'),notes:value('notes'),
          status:AccountStatus.parse(value('status').startsWith('custom:')?catalog.find(row=>row.id===value('status').slice(7))?.data.semanticStatus:value('status')),
          customStatusId:value('status').startsWith('custom:')?value('status').slice(7):null,
          executiveId:value('executiveId')||null,territoryId:value('territoryId')||null,
          annualRevenue:Number(value('annualRevenue')||0),currency:value('currency').toUpperCase(),
          periodIds:form.getAll('periodIds').filter((id):id is string=>typeof id==='string'),
          competitorIds:form.getAll('competitorIds').filter((id):id is string=>typeof id==='string'),
          competitorResponses:accountSchema.shape.competitorResponses.parse(Object.fromEntries(categories.map(category=>[category,responseModes[category]==='selected'?{status:'selected',competitorIds:form.getAll('competitorIds').filter((id):id is string=>typeof id==='string'&&competitors.some(row=>row.id===id&&String(row.data.category||'General')===category))}:{status:responseModes[category]??'unknown'}]))),
          partnerIds:form.getAll('partnerIds').filter((id):id is string=>typeof id==='string'),
          aliases:value('aliases').split('\n').map((text)=>text.trim()).filter(Boolean),
          emailDomains:value('emailDomains').split('\n').map((text)=>text.trim().toLowerCase()).filter(Boolean),
          topics:value('topics').split('\n').map((text)=>text.trim()).filter(Boolean),
          redFlags:value('redFlags').split('\n').map((text)=>text.trim()).filter(Boolean),
        };
        break;
      case 'opportunity':
        mutation = {
          type: 'save-opportunity', id: draft.record?.id, accountId: value('accountId'), name: value('name'),
          stage: customId(value('stage'))?catalogFields.stage.parse(catalog.find(row=>row.id===customId(value('stage')))?.data).outcome:stageSchema.parse(value('stage')),
          customStageId: customId(value('stage')), amount: Number(value('amount')), currency: value('currency').toUpperCase(),
          closeDate: value('closeDate') || undefined, nextStep: value('nextStep'),
        };
        break;
      case 'engagement':
        mutation = {
          type: 'save-engagement', id: draft.record?.id, accountId: value('accountId'), title: value('title'),
          kind: customId(value('kind'))?'general':engagementKindSchema.parse(value('kind')), customKindId: customId(value('kind')), date: value('date'), notes: value('notes'),
          status:engagementStatusSchema.parse(callStatus),
          durationMinutes:Number(value('durationMinutes')||0),...topicSelection(form,catalog,draft.record),
          meetingUrl:value('meetingUrl')||undefined,
          notesDocumentId:draft.record?.notesDocumentId,prepDocumentId:draft.record?.prepDocumentId,
        };
        break;
      case 'task':
        mutation = {
          type: 'save-task', id: draft.record?.id, accountId: value('accountId') || undefined,
          title: value('title'), dueDate: value('dueDate') || undefined, status: draft.record?.status ?? 'open',
        };
        break;
      case 'artifact':
        mutation = { ...draft.record, type: 'save-artifact', title: value('title'), content: value('content') };
        break;
    }
    } catch {
      console.error('[OFE_FORM] Record validation failed.');
      setError('The record could not be validated. Check the required fields and selections.');
      setBusy(false);
      return;
    }
    const result = await onSave(mutation);
    setBusy(false);
    if (result.ok) onClose();
    else setError(result.error.message);
  }

  const linkedAccount = draft.kind === 'account' ? undefined : draft.record?.accountId ?? accountId;
  return (
    <Modal title={title} onClose={onClose} busy={busy} wide={draft.kind === 'artifact'}>
      <form onSubmit={(event) => { void submit(event); }} className="form-stack">
        {error && <p role="alert" className="form-error">{error}</p>}
        {draft.kind !== 'account' && draft.kind !== 'artifact' && (
          <label>{accountTerm}
            <select name="accountId" required={draft.kind !== 'task'} defaultValue={linkedAccount ?? ''} disabled={busy}>
              <option value="">{draft.kind === 'task' ? `Personal ${lower(terms.task.one)} (no ${lower(accountTerm)})` : `Choose ${withArticle(lower(accountTerm))}`}</option>
              {accounts.map((account) => <option value={account.id} key={account.id}>{account.name}</option>)}
            </select>
          </label>
        )}
        {draft.kind === 'account' && <>
          <label>{accountTerm} name<input name="name" required maxLength={200} defaultValue={draft.record?.name} disabled={busy} /></label>
          <div className="form-row">
            <label>Industry<input name="industry" maxLength={200} defaultValue={draft.record?.industry} disabled={busy} /></label>
            <label>Website<input name="website" type="url" placeholder="https://example.com" defaultValue={draft.record?.website} disabled={busy} /></label>
          </div>
          <label>Goals and context<textarea name="notes" rows={4} maxLength={40_000} defaultValue={draft.record?.notes} disabled={busy} placeholder="Business outcomes, stakeholders, technical context and known constraints." /></label>
          <details className="record-details" open={Boolean(draft.record)}><summary>More {lower(accountTerm)} details<span>Status, ownership, revenue and competitive context</span></summary><div className="record-details-fields">
          <div className="form-row"><label>{accountTerm} status<select name="status" defaultValue={draft.record?.customStatusId?`custom:${draft.record.customStatusId}`:draft.record?.status??'draft'}>{AccountStatus.options.map((status)=><option key={status} value={status}>{status}</option>)}{catalog.filter(row=>row.kind==='status').map(row=><option key={row.id} value={`custom:${row.id}`}>{String(row.data.name)}</option>)}</select></label><label>Account executive<select name="executiveId" defaultValue={draft.record?.executiveId??''}><option value="">Unassigned</option>{catalog.filter((row)=>row.kind==='executive').map((row)=><option key={row.id} value={row.id}>{String(row.data.name)}</option>)}</select></label></div>
          <div className="form-row"><label>Territory<select name="territoryId" defaultValue={draft.record?.territoryId??''}><option value="">Unassigned</option>{catalog.filter((row)=>row.kind==='territory').map((row)=><option key={row.id} value={row.id}>{String(row.data.name)}</option>)}</select></label><label>Annual recurring revenue<input name="annualRevenue" type="number" min={0} max={1e12} step="any" defaultValue={draft.record?.annualRevenue??0}/></label></div>
          <label>Revenue currency<input name="currency" required minLength={3} maxLength={3} pattern="[A-Za-z]{3}" defaultValue={draft.record?.currency??'USD'}/></label>
          <fieldset className="career-evidence"><legend>Fiscal period assignments</legend>{catalog.filter((row)=>row.kind==='period').map((row)=><label className="check-label" key={row.id}><input type="checkbox" name="periodIds" value={row.id} defaultChecked={draft.record?.periodIds?.includes(row.id)}/>{String(row.data.label)}</label>)}</fieldset>
          <div className="form-row"><label>Email domains (one per line)<textarea name="emailDomains" rows={3} defaultValue={draft.record?.emailDomains?.join('\n')}/></label><label>{accountTerm} aliases (one per line)<textarea name="aliases" rows={3} defaultValue={draft.record?.aliases?.join('\n')}/></label></div>
          <div className="form-row"><label>Product interests / topics (one per line)<textarea name="topics" rows={3} defaultValue={draft.record?.topics?.join('\n')}/></label><label>Risks and red flags (one per line)<textarea name="redFlags" rows={3} defaultValue={draft.record?.redFlags?.join('\n')}/></label></div>
          <fieldset className="career-evidence"><legend>Competitor responses by category</legend>{categories.map(category=><div className="form-stack" key={category}><label>{category} response<select value={responseModes[category]??'unknown'} disabled={busy} onChange={event=>setResponseModes(current=>({...current,[category]:event.target.value}))}><option value="unknown">Unknown</option><option value="none">None</option><option value="withheld">Withheld</option><option value="selected">Named competitors</option></select></label>{competitors.filter(row=>String(row.data.category||'General')===category).map(row=><label className="check-label" key={row.id}><input type="checkbox" name="competitorIds" value={row.id} disabled={busy||responseModes[category]!=='selected'} defaultChecked={draft.record?.competitorIds?.includes(row.id)}/>{String(row.data.name)} / Tier {String(row.data.tier??'unassigned')}</label>)}</div>)}</fieldset>
          <fieldset className="career-evidence"><legend>Partners</legend>{catalog.filter((row)=>row.kind==='partner').map((row)=><label className="check-label" key={row.id}><input type="checkbox" name="partnerIds" value={row.id} defaultChecked={draft.record?.partnerIds?.includes(row.id)}/>{String(row.data.name)}</label>)}</fieldset>
          </div></details>
        </>}
        {draft.kind === 'opportunity' && <>
          <label>{terms.opportunity.one} name<input name="name" required maxLength={200} defaultValue={draft.record?.name} disabled={busy} /></label>
          <div className="form-row">
            <label>Stage<select name="stage" defaultValue={draft.record?.customStageId?`custom:${draft.record.customStageId}`:draft.record?.stage ?? stages[0]?.value ?? 'discovery'} disabled={busy}>{choices(stages,draft.record?.customStageId?undefined:draft.record?.stage).map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
            <label>Target close date<input name="closeDate" type="date" defaultValue={draft.record?.closeDate} disabled={busy} /></label>
          </div>
          <div className="form-row">
            <label>Amount<input name="amount" type="number" min={0} max={1e12} step="any" required defaultValue={draft.record?.amount ?? 0} disabled={busy} /></label>
            <label>Currency code<input name="currency" required minLength={3} maxLength={3} pattern="[A-Za-z]{3}" defaultValue={draft.record?.currency ?? 'USD'} disabled={busy} /></label>
          </div>
          <label>Next decision or action<textarea name="nextStep" rows={3} maxLength={4000} defaultValue={draft.record?.nextStep} disabled={busy} /></label>
        </>}
        {draft.kind === 'engagement' && <>
          <label>{terms.engagement.one} title<input name="title" required maxLength={200} defaultValue={draft.record?.title} disabled={busy} /></label>
          <div className="form-row">
            <label>{terms.engagement.one} type<select name="kind" defaultValue={draft.record?.customKindId?`custom:${draft.record.customKindId}`:draft.record?.kind ?? 'general'} disabled={busy}>{choices(kinds,draft.record?.kind).map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
            <label>Date<input name="date" type="date" required={callStatus!=='draft'} defaultValue={draft.record?.date ?? today()} disabled={busy} /></label>
          </div>
          <label>Call state<select value={callStatus} onChange={event=>setCallStatus(engagementStatusSchema.parse(event.target.value))} disabled={busy}>{engagementStatusSchema.options.map(status=><option value={status} key={status}>{status}</option>)}</select><span className="help">Draft calls may be undated. Draft and scheduled calls are not counted as completed activity or captured as Career evidence.</span></label>
          <label>Notes<textarea name="notes" rows={10} maxLength={40_000} defaultValue={draft.record?.notes} disabled={busy} placeholder="Record what was discussed, what was agreed, and what still needs verification." /></label>
          <div className="form-row"><label>Duration (minutes)<input name="durationMinutes" type="number" min={0} max={1440} defaultValue={draft.record?.durationMinutes??0}/></label><TopicPicker catalog={catalog} current={draft.record} disabled={busy}/></div>
          <label>Meeting URL<input name="meetingUrl" type="url" defaultValue={draft.record?.meetingUrl}/></label>
        </>}
        {draft.kind === 'task' && <>
          <label>{terms.task.one}<input name="title" required maxLength={200} defaultValue={draft.record?.title} disabled={busy} /></label>
          <label>Due date<input name="dueDate" type="date" defaultValue={draft.record?.dueDate} disabled={busy} /></label>
        </>}
        {draft.kind === 'artifact' && <>
          <label>Draft title<input name="title" required maxLength={200} defaultValue={draft.record.title} disabled={busy} /></label>
          <label>Draft content<textarea name="content" required rows={18} maxLength={100_000} defaultValue={draft.record.content} disabled={busy} /></label>
          <p className="help">Editing does not send anything to a model or external system.</p>
        </>}
        <footer className="modal-footer">
          <button type="button" className="button secondary" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" className="button" disabled={busy}>{busy ? 'Saving...' : 'Save changes'}</button>
        </footer>
      </form>
    </Modal>
  );
}
