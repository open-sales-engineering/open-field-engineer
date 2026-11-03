import { useEffect, useState, type FormEvent } from 'react';
import { Plus, Pencil, Trash2, Download } from 'lucide-react';
import { careerFields, careerStateSchema, type CareerRecord, type CareerState } from '@ofe/contracts/domain';
import type { AppState } from '@ofe/contracts';
import { client } from '../api';
import { Modal } from './Modal';
import { Markdown } from './Markdown';
import { dateLabel, today } from '../lib';

type EditableKind='period'|'question'|'source'|'brag'|'goal'|'contribution';
const labels={period:'review period',question:'reflection question',source:'evidence source',brag:'Brag entry',goal:'promotion goal',contribution:'goal contribution'};
const defaultWeek=()=>{
  const date=new Date();const day=(date.getUTCDay()+6)%7;
  date.setUTCDate(date.getUTCDate()-day-7);return date.toISOString().slice(0,10);
};
function Editor({kind,record,records,onClose,onSave}:{kind:EditableKind;record?:CareerRecord;records:CareerRecord[];onClose():void;onSave(input:unknown):Promise<boolean>}){
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const data=record?.data;
  const value=(key:string)=>typeof data?.[key]==='string'?String(data[key]):'';
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();const form=new FormData(event.currentTarget);
    const text=(key:string)=>String(form.get(key)??'');
    let fields:Record<string,unknown>;
    if(kind==='period')fields={label:text('label'),start:text('start'),end:text('end')};
    else if(kind==='question')fields={prompt:text('prompt'),order:Number(text('order')||0)};
    else if(kind==='source')fields={title:text('title'),content:text('content'),sourceType:'manual',url:text('url')};
    else if(kind==='brag')fields={title:text('title'),description:text('description'),date:text('date'),sourceType:data?.sourceType??'manual',sourceId:data?.sourceId??crypto.randomUUID(),evidenceUrl:text('evidenceUrl'),evidenceLabel:text('evidenceLabel')};
    else if(kind==='goal')fields={title:text('title'),description:text('description'),targetDate:text('targetDate')||undefined,manualProgress:text('manualProgress')?Number(text('manualProgress')):undefined,status:text('status')};
    else fields={goalId:text('goalId'),bragId:text('bragId')||undefined,description:text('description'),points:Number(text('points')),sourceDetached:data?.sourceDetached??false};
    const parsed=careerFields[kind].safeParse(fields);
    if(!parsed.success){setError(parsed.error.issues.map((issue)=>issue.message).join(' '));return;}
    setBusy(true);setError('');
    const saved=await onSave({kind,id:record?.id,expectedVersion:record?.version,data:parsed.data});
    setBusy(false);if(saved)onClose();else setError('The record could not be saved. Check the message in the Career workspace.');
  }
  return<Modal title={`${record?'Edit':'Add'} ${labels[kind]}`} onClose={onClose} busy={busy} wide>
    <form className="form-stack" onSubmit={(event)=>{void submit(event);}}>
      {error&&<p role="alert" className="form-error">{error}</p>}
      {kind==='period'&&<><label>Period name<input name="label" required defaultValue={value('label')} maxLength={200}/></label><div className="form-row"><label>Starts<input name="start" type="date" required defaultValue={value('start')||today()}/></label><label>Ends<input name="end" type="date" required defaultValue={value('end')||today()}/></label></div></>}
      {kind==='question'&&<><label>Question<textarea name="prompt" required rows={4} maxLength={4000} defaultValue={value('prompt')}/></label><label>Display order<input name="order" type="number" min={0} max={1000} defaultValue={typeof data?.order==='number'?data.order:0}/></label></>}
      {(kind==='source'||kind==='brag'||kind==='goal')&&<label>Title<input name="title" required maxLength={200} defaultValue={value('title')}/></label>}
      {kind==='source'&&<><label>Evidence content<textarea name="content" rows={10} required maxLength={40_000} defaultValue={value('content')}/></label><label>Optional source URL<input name="url" type="url" defaultValue={value('url')}/></label><p className="help">Private evidence is supplied only to explicitly requested career generation, never customer-facing workflows.</p></>}
      {(kind==='brag'||kind==='goal'||kind==='contribution')&&<label>{kind==='brag'?'Recorded outcome':'Description'}<textarea name="description" rows={5} maxLength={40_000} defaultValue={value('description')}/></label>}
      {kind==='brag'&&<><label>Evidence date<input name="date" required type="date" defaultValue={value('date')||today()}/></label><div className="form-row"><label>Evidence URL<input name="evidenceUrl" type="url" defaultValue={value('evidenceUrl')}/></label><label>Evidence label<input name="evidenceLabel" maxLength={300} defaultValue={value('evidenceLabel')}/></label></div></>}
      {kind==='goal'&&<><div className="form-row"><label>Target date<input name="targetDate" type="date" defaultValue={value('targetDate')}/></label><label>Manual progress override (%)<input name="manualProgress" type="number" min={0} max={100} defaultValue={typeof data?.manualProgress==='number'?data.manualProgress:''}/></label></div><label>Status<select name="status" defaultValue={value('status')||'active'}><option value="active">Active</option><option value="achieved">Achieved</option><option value="archived">Archived</option></select></label></>}
      {kind==='contribution'&&<><label>Promotion goal<select name="goalId" required defaultValue={value('goalId')}><option value="">Choose a goal</option>{records.filter((row)=>row.kind==='goal').map((row)=><option key={row.id} value={row.id}>{String(row.data.title)}</option>)}</select></label><label>Linked Brag evidence<select name="bragId" defaultValue={value('bragId')}><option value="">Manual evidence only</option>{records.filter((row)=>row.kind==='brag').map((row)=><option key={row.id} value={row.id}>{String(row.data.title)}</option>)}</select></label><label>Progress contribution (points)<input name="points" type="number" min={0} max={100} required defaultValue={typeof data?.points==='number'?data.points:0}/></label></>}
      <footer className="modal-footer"><button className="button secondary" type="button" disabled={busy} onClick={onClose}>Cancel</button><button className="button" type="submit" disabled={busy}>{busy?'Saving...':'Save career record'}</button></footer>
    </form>
  </Modal>;
}

export default function Career({state,onOpenLink}:{state:AppState;onOpenLink(url:string):void}){
  const [data,setData]=useState<CareerState>({records:[]});
  const [tab,setTab]=useState<'reflections'|'evidence'|'brag'|'goals'|'weekly'>('reflections');
  const [periodId,setPeriodId]=useState('');
  const [questionId,setQuestionId]=useState('');
  const [sourceIds,setSourceIds]=useState<string[]>([]);
  const [providerId,setProviderId]=useState('');
  const [editor,setEditor]=useState<{kind:EditableKind;record?:CareerRecord}>();
  const [review,setReview]=useState<CareerRecord>();
  const [reviewContent,setReviewContent]=useState('');
  const [deletion,setDeletion]=useState<CareerRecord>();
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [weekOf,setWeekOf]=useState(defaultWeek);
  useEffect(()=>{
    let alive=true;void client.request('/career',careerStateSchema).then((result)=>{if(!alive)return;if(result.ok)setData(result.value);else setError(result.error.message);});
    return()=>{alive=false;};
  },[]);
  async function reload(){const result=await client.request('/career',careerStateSchema);if(result.ok)setData(result.value);else setError(result.error.message);}
  async function save(input:unknown){
    const result=await client.request('/career/records',careerStateSchema,'POST',input);
    if(result.ok){setData(result.value);setError('');return true;}
    setError(result.error.message);return false;
  }
  async function remove(){
    if(!deletion)return;setBusy(true);
    const result=await client.request(`/career/records/${deletion.id}`,careerStateSchema,'DELETE',{expectedVersion:deletion.version});
    setBusy(false);if(result.ok){setData(result.value);setDeletion(undefined);}else setError(result.error.message);
  }
  async function reviewProposal(action:'apply'|'discard'){
    if(!review)return;setBusy(true);
    const result=await client.request(`/career/proposals/${review.id}/reviews`,careerStateSchema,'POST',{expectedVersion:review.version,action,content:reviewContent});
    setBusy(false);if(result.ok){setData(result.value);setReview(undefined);}else setError(result.error.message);
  }
  async function generate(workflow:'career-draft'|'weekly-impact'){
    setBusy(true);setError('');
    const result=await client.run({
      runId:crypto.randomUUID(),threadId:crypto.randomUUID(),providerId,prompt:workflow==='career-draft'?'Draft an evidence-backed answer to the selected reflection question.':'Draft executive impact bullets for the completed week.',
      connectorIds:[],workflow,career:{periodId:periodId||undefined,questionId:questionId||undefined,sourceIds,weekOf:workflow==='weekly-impact'?weekOf:undefined},
    });
    setBusy(false);await reload();
    if(!result.ok)setError(result.error.message);
  }
  async function capture(){
    setBusy(true);setError('');
    const result=await client.request('/career/brag/captures',careerStateSchema,'POST');
    setBusy(false);if(result.ok)setData(result.value);else setError(result.error.message);
  }
  function exportText(){
    const markdown=data.records.map((row)=>`## ${row.kind}: ${String(row.data.title??row.data.label??row.data.prompt??row.id)}\n\n${String(row.data.content??row.data.description??'')}\n`).join('\n');
    const url=URL.createObjectURL(new Blob([markdown],{type:'text/markdown'}));
    const link=document.createElement('a');link.href=url;link.download='private-career.md';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  const records=data.records;
  const periods=records.filter((row)=>row.kind==='period');
  const questions=records.filter((row)=>row.kind==='question').toSorted((a,b)=>Number(a.data.order)-Number(b.data.order));
  const selectedPeriod=periods.find((row)=>row.id===periodId)??periods[0];
  const selectedQuestion=questions.find((row)=>row.id===questionId)??questions[0];
  const answer=records.find((row)=>row.kind==='answer'&&row.data.periodId===selectedPeriod?.id&&row.data.questionId===selectedQuestion?.id);
  const buttons=(row:CareerRecord,editable=true)=><div className="record-actions">{editable&&<button className="icon-button" type="button" aria-label="Edit career record" onClick={()=>setEditor({kind:row.kind==='proposal'?'question':row.kind as EditableKind,record:row})}><Pencil size={16} aria-hidden="true"/></button>}<button className="icon-button" type="button" aria-label="Delete career record" onClick={()=>setDeletion(row)}><Trash2 size={16} aria-hidden="true"/></button></div>;
  return<div className="settings-stack">
    <section className="privacy-strip"><div><strong>Private career workspace</strong><p>Only your account can read these records, including in a shared workspace. Career drafts use selected evidence without external tools and require explicit review before becoming saved reflection answers.</p></div></section>
    <div className="section-tools"><div className="career-tabs">{(['reflections','evidence','brag','goals','weekly'] as const).map((value)=><button className={`button ${tab===value?'':'secondary'}`} key={value} type="button" aria-pressed={tab===value} onClick={()=>setTab(value)}>{value[0]?.toUpperCase()}{value.slice(1)}</button>)}</div><button className="button secondary" type="button" onClick={exportText}><Download size={16} aria-hidden="true"/>Export private notes</button></div>
    {error&&<p className="form-error" role="alert">{error}</p>}
    {(tab==='reflections'||tab==='weekly')&&<label>Career model<select value={providerId} onChange={(event)=>setProviderId(event.target.value)} disabled={busy}><option value="">Choose a model provider</option>{state.providers.map((provider)=><option key={provider.id} value={provider.id}>{provider.label} / {provider.model}</option>)}</select></label>}
    {tab==='reflections'&&<>
      <div className="section-tools"><div className="form-row"><label>Review period<select value={selectedPeriod?.id??''} onChange={(event)=>setPeriodId(event.target.value)}><option value="">Choose a period</option>{periods.map((row)=><option key={row.id} value={row.id}>{String(row.data.label)}</option>)}</select></label><label>Question<select value={selectedQuestion?.id??''} onChange={(event)=>setQuestionId(event.target.value)}><option value="">Choose a question</option>{questions.map((row)=><option key={row.id} value={row.id}>{String(row.data.prompt)}</option>)}</select></label></div><div className="inline"><button className="button secondary" type="button" onClick={()=>setEditor({kind:'period'})}>Add period</button><button className="button secondary" type="button" onClick={()=>setEditor({kind:'question'})}>Add question</button></div></div>
      {selectedQuestion&&selectedPeriod?<section className="panel"><div className="panel-heading"><div><span className="eyebrow">{String(selectedPeriod.data.label)}</span><h3>{String(selectedQuestion.data.prompt)}</h3></div>{buttons(selectedQuestion)}</div><div className="panel-padding"><ReflectionAnswer key={`${selectedPeriod.id}:${selectedQuestion.id}:${answer?.version??0}`} answer={answer} onSave={(content)=>save({kind:'answer',id:answer?.id,expectedVersion:answer?.version,data:{periodId:selectedPeriod.id,questionId:selectedQuestion.id,content,sourceIds:answer?careerFields.answer.parse(answer.data).sourceIds:[]}})}/>
        <fieldset className="career-evidence"><legend>Evidence for this draft</legend>{records.filter((row)=>row.kind==='source').map((row)=><label className="check-label" key={row.id}><input type="checkbox" checked={sourceIds.includes(row.id)} onChange={(event)=>setSourceIds(event.target.checked?[...sourceIds,row.id]:sourceIds.filter((id)=>id!==row.id))}/>{String(row.data.title)}</label>)}</fieldset>
        <button className="button" type="button" disabled={busy||!providerId||!sourceIds.length} onClick={()=>{setPeriodId(selectedPeriod.id);setQuestionId(selectedQuestion.id);void client.run({runId:crypto.randomUUID(),threadId:crypto.randomUUID(),providerId,prompt:'Draft an evidence-backed reflection answer.',connectorIds:[],workflow:'career-draft',career:{periodId:selectedPeriod.id,questionId:selectedQuestion.id,sourceIds}}).then(async(result)=>{setBusy(false);await reload();if(!result.ok)setError(result.error.message);});setBusy(true);}}>Generate review proposal</button>
      </div></section>:<p className="panel-padding muted">Add a review period and question to start a reflection.</p>}
      {records.filter((row)=>row.kind==='proposal'&&row.data.status==='pending').map((row)=><article className="panel" key={row.id}><div className="panel-heading"><div><span className="eyebrow">Not saved as an answer</span><h3>Draft awaiting review</h3></div><button className="button" type="button" onClick={()=>{setReview(row);setReviewContent(String(row.data.content));}}>Review proposal</button></div><div className="panel-padding"><Markdown content={String(row.data.content)} onOpenLink={onOpenLink}/></div></article>)}
      <details className="panel panel-padding"><summary>Manage periods and questions</summary>{[...periods,...questions].map((row)=><div className="career-row" key={row.id}><span>{String(row.data.label??row.data.prompt)}</span>{buttons(row)}</div>)}</details>
    </>}
    {tab==='evidence'&&<><button className="button" type="button" onClick={()=>setEditor({kind:'source'})}><Plus size={16} aria-hidden="true"/>Add private evidence</button>{records.filter((row)=>row.kind==='source').map((row)=><article className="panel" key={row.id}><div className="panel-heading"><h3>{String(row.data.title)}</h3>{buttons(row)}</div><div className="panel-padding"><p className="note-text">{String(row.data.content)}</p></div></article>)}</>}
    {tab==='brag'&&<><div className="section-tools"><button className="button" type="button" onClick={()=>setEditor({kind:'brag'})}>Add Brag entry</button><button className="button secondary" type="button" disabled={busy} onClick={()=>{void capture();}}>Capture my recorded work</button></div><p className="help">Capture preserves saved facts, does not invent impact, and skips existing or deliberately deleted source records. Review each entry before using it as an impact claim.</p>{records.filter((row)=>row.kind==='brag').map((row)=><article className="panel" key={row.id}><div className="panel-heading"><div><span className="eyebrow">{dateLabel(String(row.data.date))}</span><h3>{String(row.data.title)}</h3></div>{buttons(row)}</div><div className="panel-padding"><p className="note-text">{String(row.data.description)}</p><code>{String(row.data.evidenceLabel)}</code>{typeof row.data.evidenceUrl==='string'&&row.data.evidenceUrl.length>0&&<button className="text-button" type="button" onClick={()=>onOpenLink(String(row.data.evidenceUrl))}>Open evidence</button>}</div></article>)}</>}
    {tab==='goals'&&<><div className="section-tools"><button className="button" type="button" onClick={()=>setEditor({kind:'goal'})}>Add promotion goal</button><button className="button secondary" type="button" onClick={()=>setEditor({kind:'contribution'})}>Add explicit evidence contribution</button></div>{records.filter((row)=>row.kind==='goal').map((row)=>{const contributions=records.filter((entry)=>entry.kind==='contribution'&&entry.data.goalId===row.id);const progress=typeof row.data.manualProgress==='number'?row.data.manualProgress:Math.min(100,contributions.reduce((sum,item)=>sum+Number(item.data.points),0));return<article className="panel" key={row.id}><div className="panel-heading"><h3>{String(row.data.title)}</h3>{buttons(row)}</div><div className="panel-padding"><p>{String(row.data.description)}</p><p className="help">Progress: {progress}% / {String(row.data.status)}{row.data.targetDate?` / Target ${dateLabel(String(row.data.targetDate))}`:''}</p>{contributions.map((entry)=><div className="career-row" key={entry.id}><span>{String(entry.data.description)} ({Number(entry.data.points)} points){entry.data.sourceDetached?' / Source detached; retained as manual evidence':''}</span>{buttons(entry)}</div>)}</div></article>;})}</>}
    {tab==='weekly'&&<><div className="section-tools"><label>Completed week (Monday, UTC)<input type="date" value={weekOf} onChange={(event)=>setWeekOf(event.target.value)}/></label><button className="button" type="button" disabled={busy||!providerId} onClick={()=>{void generate('weekly-impact');}}>Generate weekly impact draft</button></div>{records.filter((row)=>row.kind==='weekly').map((row)=>{const weekly=careerFields.weekly.parse(row.data);return<article className="panel" key={row.id}><div className="panel-heading"><div><span className="eyebrow">Review before sharing / Week of {dateLabel(weekly.weekOf)}</span><h3>{weekly.title}</h3></div>{buttons(row,false)}</div><div className="panel-padding"><ul>{weekly.bullets.map((bullet,index)=><li key={index}>{bullet.text}<small> Evidence: {bullet.sourceIds.join(', ')}</small></li>)}</ul></div></article>;})}</>}
    {editor&&<Editor kind={editor.kind} record={editor.record} records={records} onSave={save} onClose={()=>setEditor(undefined)}/>}
    {review&&<Modal title="Review reflection proposal" onClose={()=>setReview(undefined)} busy={busy} wide><div className="form-stack"><p className="help">Applying saves only this reviewed answer to its original period/question if the saved answer, question and evidence still match.</p>{error&&<p className="form-error" role="alert">{error}</p>}<label>Reviewed answer<textarea rows={16} value={reviewContent} onChange={(event)=>setReviewContent(event.target.value)} maxLength={40_000}/></label><footer className="modal-footer"><button className="button secondary" type="button" disabled={busy} onClick={()=>{void reviewProposal('discard');}}>Discard proposal</button><button className="button" type="button" disabled={busy} onClick={()=>{void reviewProposal('apply');}}>Apply reviewed answer</button></footer></div></Modal>}
    {deletion&&<Modal title="Delete private career record?" onClose={()=>setDeletion(undefined)} busy={busy}><div className="form-stack"><p>Deletion is permanent. Removing a period/question also removes its answers and proposals. Removing Brag evidence preserves a tombstone and detaches goal contributions.</p><footer className="modal-footer"><button className="button secondary" type="button" onClick={()=>setDeletion(undefined)} disabled={busy}>Cancel</button><button className="button danger" type="button" disabled={busy} onClick={()=>{void remove();}}>Delete career record</button></footer></div></Modal>}
  </div>;
}
function ReflectionAnswer({answer,onSave}:{answer?:CareerRecord;onSave(content:string):Promise<boolean>}){
  const [content,setContent]=useState(String(answer?.data.content??''));
  const [busy,setBusy]=useState(false);
  return<form className="form-stack" onSubmit={(event)=>{event.preventDefault();setBusy(true);void onSave(content).finally(()=>setBusy(false));}}><label>Your saved answer<textarea rows={10} value={content} maxLength={40_000} onChange={(event)=>setContent(event.target.value)}/></label><span className="help">{content.trim().split(/\s+/).filter(Boolean).length} words. Generated proposals do not replace this answer until reviewed.</span><button className="button secondary" type="submit" disabled={busy}>{busy?'Saving...':'Save my answer'}</button></form>;
}
