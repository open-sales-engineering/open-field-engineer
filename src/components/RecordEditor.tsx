import { useState, type FormEvent } from 'react';
import { engagementKindSchema, stageSchema, type Account, type AppState, type Artifact, type Engagement, type Mutation, type Opportunity, type Result, type Task } from '../shared/contracts';
import { formText, today } from '../lib';
import { Modal } from './Modal';

export type RecordDraft =
  | { kind: 'account'; record?: Account }
  | { kind: 'opportunity'; record?: Opportunity }
  | { kind: 'engagement'; record?: Engagement }
  | { kind: 'task'; record?: Task }
  | { kind: 'artifact'; record: Artifact };

const names = { account: 'account', opportunity: 'opportunity', engagement: 'engagement notes', task: 'next step', artifact: 'draft' };

export function RecordEditor({ draft, accounts, accountId, onSave, onClose }: {
  draft: RecordDraft; accounts: Account[]; accountId?: string;
  onSave(mutation: Mutation): Promise<Result<AppState>>; onClose(): void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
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
        mutation = { type: 'save-account', id: draft.record?.id, name: value('name'), industry: value('industry'), website: value('website'), notes: value('notes') };
        break;
      case 'opportunity':
        mutation = {
          type: 'save-opportunity', id: draft.record?.id, accountId: value('accountId'), name: value('name'),
          stage: stageSchema.parse(value('stage')), amount: Number(value('amount')), currency: value('currency').toUpperCase(),
          closeDate: value('closeDate') || undefined, nextStep: value('nextStep'),
        };
        break;
      case 'engagement':
        mutation = {
          type: 'save-engagement', id: draft.record?.id, accountId: value('accountId'), title: value('title'),
          kind: engagementKindSchema.parse(value('kind')), date: value('date'), notes: value('notes'),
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
          <label>Account
            <select name="accountId" required={draft.kind !== 'task'} defaultValue={linkedAccount ?? ''} disabled={busy}>
              <option value="">{draft.kind === 'task' ? 'Personal next step (no account)' : 'Choose an account'}</option>
              {accounts.map((account) => <option value={account.id} key={account.id}>{account.name}</option>)}
            </select>
          </label>
        )}
        {draft.kind === 'account' && <>
          <label>Account name<input name="name" required maxLength={200} defaultValue={draft.record?.name} disabled={busy} /></label>
          <div className="form-row">
            <label>Industry<input name="industry" maxLength={200} defaultValue={draft.record?.industry} disabled={busy} /></label>
            <label>Website<input name="website" type="url" placeholder="https://example.com" defaultValue={draft.record?.website} disabled={busy} /></label>
          </div>
          <label>Goals and context<textarea name="notes" rows={7} maxLength={40_000} defaultValue={draft.record?.notes} disabled={busy} placeholder="Business outcomes, stakeholders, technical context and known constraints." /></label>
        </>}
        {draft.kind === 'opportunity' && <>
          <label>Opportunity name<input name="name" required maxLength={200} defaultValue={draft.record?.name} disabled={busy} /></label>
          <div className="form-row">
            <label>Stage<select name="stage" defaultValue={draft.record?.stage ?? 'discovery'} disabled={busy}>{stageSchema.options.map((stage) => <option key={stage} value={stage}>{stage[0]?.toUpperCase()}{stage.slice(1)}</option>)}</select></label>
            <label>Target close date<input name="closeDate" type="date" defaultValue={draft.record?.closeDate} disabled={busy} /></label>
          </div>
          <div className="form-row">
            <label>Amount<input name="amount" type="number" min={0} max={1e12} step="any" required defaultValue={draft.record?.amount ?? 0} disabled={busy} /></label>
            <label>Currency code<input name="currency" required minLength={3} maxLength={3} pattern="[A-Za-z]{3}" defaultValue={draft.record?.currency ?? 'USD'} disabled={busy} /></label>
          </div>
          <label>Next decision or action<textarea name="nextStep" rows={3} maxLength={4000} defaultValue={draft.record?.nextStep} disabled={busy} /></label>
        </>}
        {draft.kind === 'engagement' && <>
          <label>Engagement title<input name="title" required maxLength={200} defaultValue={draft.record?.title} disabled={busy} /></label>
          <div className="form-row">
            <label>Engagement type<select name="kind" defaultValue={draft.record?.kind ?? 'discovery'} disabled={busy}>{engagementKindSchema.options.map((kind) => <option key={kind} value={kind}>{kind[0]?.toUpperCase()}{kind.slice(1)}</option>)}</select></label>
            <label>Date<input name="date" type="date" required defaultValue={draft.record?.date ?? today()} disabled={busy} /></label>
          </div>
          <label>Notes<textarea name="notes" rows={10} maxLength={40_000} defaultValue={draft.record?.notes} disabled={busy} placeholder="Record what was discussed, what was agreed, and what still needs verification." /></label>
        </>}
        {draft.kind === 'task' && <>
          <label>Next step<input name="title" required maxLength={200} defaultValue={draft.record?.title} disabled={busy} /></label>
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
