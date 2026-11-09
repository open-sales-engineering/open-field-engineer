import { lazy,Suspense,useCallback,useEffect,useRef,useState,type FormEvent } from 'react';
import { Plus, Pencil, Trash2, Download } from 'lucide-react';
import { careerFields, careerStateSchema, type CareerRecord, type CareerState } from '@ofe/contracts/domain';
import type { AppState } from '@ofe/contracts';
import { client } from '../api';
import { Modal } from './Modal';
import {WorkspaceIntro} from './WorkspaceIntro';
import { Markdown } from './Markdown';
import { dateLabel, today } from '../lib';
import {z} from 'zod';
import {CareerFiles} from './CareerFiles';
import {WeeklyCatchUp} from './WeeklyCatchUp';
const CareerEvidence=lazy(()=>import('./CareerEvidence'));

type EditableKind='period'|'question'|'source'|'brag'|'goal'|'contribution';
const labels={period:'review period',question:'reflection question',source:'evidence source',brag:'Brag entry',goal:'promotion goal',contribution:'goal contribution'};
const defaultWeek=()=>{
  const date=new Date();const day=(date.getUTCDay()+6)%7;
  date.setUTCDate(date.getUTCDate()-day-7);return date.toISOString().slice(0,10);
};
function weekEnd(value:string){const date=new Date(`${value}T00:00:00Z`);return Number.isFinite(date.getTime())?new Date(date.getTime()+6*86400_000).toISOString().slice(0,10):'';}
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
    else if(kind==='source')fields={title:text('title'),content:text('content'),sourceType:data?.sourceType??'manual',url:text('url'),occurredAt:text('occurredAt')||undefined,provenance:data?.provenance};
    else if(kind==='brag')fields={title:text('title'),description:text('description'),date:text('date'),sourceType:data?.sourceType??'manual',sourceId:data?.sourceId??crypto.randomUUID(),evidenceUrl:text('evidenceUrl'),evidenceLabel:text('evidenceLabel'),sourceDetached:data?.sourceDetached??false};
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
      {kind==='source'&&<><label>Evidence content<textarea name="content" rows={10} required maxLength={40_000} defaultValue={value('content')}/></label><label>Optional source URL<input name="url" type="url" defaultValue={value('url')}/></label><label>Evidence date for weekly output<input name="occurredAt" type="date" defaultValue={value('occurredAt')}/></label><p className="help">Private evidence is supplied only to explicitly requested career generation, never customer-facing workflows.</p></>}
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
  const [timezone,setTimezone]=useState(()=>Intl.DateTimeFormat().resolvedOptions().timeZone);
  const [refinement,setRefinement]=useState('');
  const [answerEpoch,setAnswerEpoch]=useState(0);
  const [history,setHistory]=useState<z.infer<typeof attributionSchema>>([]);
  const applyData=useCallback((next:CareerState)=>setData(current=>(next.revision??0)>=(current.revision??0)?next:current),[]);
  useEffect(()=>{
    let alive=true;void client.request('/career',careerStateSchema).then((result)=>{if(!alive)return;if(result.ok)applyData(result.value);else setError(result.error.message);});
    return()=>{alive=false;};
  },[applyData]);
  async function reload(){const result=await client.request('/career',careerStateSchema);if(result.ok)applyData(result.value);else setError(result.error.message);}
  async function save(input:unknown){
    const result=await client.request('/career/records',careerStateSchema,'POST',input);
    if(result.ok){applyData(result.value);setError('');return true;}
    setError(result.error.message);return false;
  }
  async function remove(){
    if(!deletion)return;setBusy(true);
    const result=await client.request(`/career/records/${deletion.id}`,careerStateSchema,'DELETE',{expectedVersion:deletion.version});
    setBusy(false);if(result.ok){applyData(result.value);setDeletion(undefined);}else setError(result.error.message);
  }
  async function reviewProposal(action:'apply'|'discard'){
    if(!review)return;setBusy(true);
    const result=await client.request(`/career/proposals/${review.id}/reviews`,careerStateSchema,'POST',{expectedVersion:review.version,action,content:reviewContent});
    setBusy(false);if(result.ok){applyData(result.value);setReview(undefined);if(action==='apply')setAnswerEpoch(value=>value+1);}else setError(result.error.message);
  }
  async function generate(workflow:'career-draft'|'weekly-impact'){
    setBusy(true);setError('');
    const result=await client.run({
      runId:crypto.randomUUID(),threadId:crypto.randomUUID(),providerId,prompt:workflow==='career-draft'?'Draft an evidence-backed answer to the selected reflection question.':'Draft executive impact bullets for the completed week.',
      connectorIds:[],workflow,career:{periodId:periodId||undefined,questionId:questionId||undefined,sourceIds,weekOf:workflow==='weekly-impact'?weekOf:undefined,timezone},
    });
    setBusy(false);await reload();
    if(!result.ok)setError(result.error.message);
  }
  async function capture(){
    setBusy(true);setError('');
    const result=await client.request('/career/brag/captures',careerStateSchema,'POST');
    setBusy(false);if(result.ok)applyData(result.value);else setError(result.error.message);
  }
  function exportText(){
    const markdown=data.records.map((row)=>`## ${row.kind}: ${String(row.data.title??row.data.label??row.data.prompt??row.id)}\n\n${String(row.data.content??row.data.description??'')}\n`).join('\n');
    const url=URL.createObjectURL(new Blob([markdown],{type:'text/markdown'}));
    const link=document.createElement('a');link.href=url;link.download='private-career.md';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  async function exportAnswers(){
    const result=await client.request('/career/exports/answers',z.object({filename:z.string(),content:z.string()}));
    if(result.ok)client.download(result.value.filename,result.value.content,'text/markdown');else setError(result.error.message);
  }
  async function refine(){
    if(!review||!refinement.trim())return;
    const proposal=careerFields.proposal.parse(review.data);
    setBusy(true);setError('');
    const result=await client.run({runId:crypto.randomUUID(),threadId:crypto.randomUUID(),providerId,prompt:refinement.trim(),connectorIds:[],workflow:'career-draft',career:{periodId:proposal.periodId,questionId:proposal.questionId,sourceIds:proposal.sourceIds,refinement:{proposalId:review.id,expectedVersion:review.version,currentContent:reviewContent}}});
    setBusy(false);await reload();if(result.ok){setReview(undefined);setRefinement('');}else setError(result.error.message);
  }
  async function loadHistory(){
    const result=await client.request('/career/attribution',attributionSchema);if(result.ok)setHistory(result.value);else setError(result.error.message);
  }
  const records=data.records;
  const periods=records.filter((row)=>row.kind==='period');
  const questions=records.filter((row)=>row.kind==='question').toSorted((a,b)=>Number(a.data.order)-Number(b.data.order));
  const selectedPeriod=periods.find((row)=>row.id===periodId)??periods[0];
  const selectedQuestion=questions.find((row)=>row.id===questionId)??questions[0];
  const answer=records.find((row)=>row.kind==='answer'&&row.data.periodId===selectedPeriod?.id&&row.data.questionId===selectedQuestion?.id);
  const buttons=(row:CareerRecord,editable=true)=><div className="record-actions">{editable&&<button className="icon-button" type="button" aria-label="Edit career record" onClick={()=>setEditor({kind:row.kind==='proposal'?'question':row.kind as EditableKind,record:row})}><Pencil size={16} aria-hidden="true"/></button>}<button className="icon-button" type="button" aria-label="Delete career record" onClick={()=>setDeletion(row)}><Trash2 size={16} aria-hidden="true"/></button></div>;
  return<div className="settings-stack">
    <WorkspaceIntro title="Private career workspace"><p>Only your account can read these records, including in a shared workspace. Career drafts use selected evidence without external tools and require explicit review before becoming saved reflection answers.</p></WorkspaceIntro>
    <div className="section-tools"><div className="career-tabs">{(['reflections','evidence','brag','goals','weekly'] as const).map((value)=><button className={`button ${tab===value?'':'secondary'}`} key={value} type="button" aria-pressed={tab===value} onClick={()=>setTab(value)}>{value[0]?.toUpperCase()}{value.slice(1)}</button>)}</div><button className="button secondary" type="button" onClick={()=>{void exportAnswers();}}><Download size={16} aria-hidden="true"/>Export saved reflection answers</button><button className="text-button" type="button" onClick={exportText}>Export full private notebook</button></div>
    {error&&<p className="form-error" role="alert">{error}</p>}
    {(tab==='reflections'||tab==='weekly')&&<label>Career model<select value={providerId} onChange={(event)=>setProviderId(event.target.value)} disabled={busy}><option value="">Choose a model provider</option>{state.providers.map((provider)=><option key={provider.id} value={provider.id}>{provider.label} / {provider.model}</option>)}</select></label>}
    {tab==='reflections'&&<>
      <div className="section-tools"><div className="form-row"><label>Review period<select value={selectedPeriod?.id??''} onChange={(event)=>setPeriodId(event.target.value)}><option value="">Choose a period</option>{periods.map((row)=><option key={row.id} value={row.id}>{String(row.data.label)}</option>)}</select></label><label>Question<select value={selectedQuestion?.id??''} onChange={(event)=>setQuestionId(event.target.value)}><option value="">Choose a question</option>{questions.map((row)=><option key={row.id} value={row.id}>{String(row.data.prompt)}</option>)}</select></label></div><div className="inline"><button className="button secondary" type="button" onClick={()=>setEditor({kind:'period'})}>Add period</button><button className="button secondary" type="button" onClick={()=>setEditor({kind:'question'})}>Add question</button></div></div>
      {selectedQuestion&&selectedPeriod?<section className="panel"><div className="panel-heading"><div><span className="eyebrow">{String(selectedPeriod.data.label)}</span><h3>{String(selectedQuestion.data.prompt)}</h3></div>{buttons(selectedQuestion)}</div><div className="panel-padding"><div className="section-tools"><button className="button secondary" type="button" disabled={questions.indexOf(selectedQuestion)===0} onClick={()=>setQuestionId(questions[questions.indexOf(selectedQuestion)-1]!.id)}>Previous question</button><button className="button secondary" type="button" disabled={questions.indexOf(selectedQuestion)===questions.length-1} onClick={()=>setQuestionId(questions[questions.indexOf(selectedQuestion)+1]!.id)}>Next question</button></div><ReflectionAnswer key={`${selectedPeriod.id}:${selectedQuestion.id}:${answerEpoch}`} answer={answer} onSave={async(content,previous)=>{
        const result=await client.request('/career/records',careerStateSchema,'POST',{kind:'answer',id:previous?.id,expectedVersion:previous?.version,data:{periodId:selectedPeriod.id,questionId:selectedQuestion.id,content,sourceIds:previous?careerFields.answer.parse(previous.data).sourceIds:[]}});
        if(!result.ok){setError(result.error.message);return;}applyData(result.value);
        return result.value.records.find(row=>row.kind==='answer'&&row.data.periodId===selectedPeriod.id&&row.data.questionId===selectedQuestion.id);
      }}/>
        <fieldset className="career-evidence"><legend>Evidence for this draft</legend>{records.filter((row)=>row.kind==='source').map((row)=><label className="check-label" key={row.id}><input type="checkbox" checked={sourceIds.includes(row.id)} onChange={(event)=>setSourceIds(event.target.checked?[...sourceIds,row.id]:sourceIds.filter((id)=>id!==row.id))}/>{String(row.data.title)}</label>)}</fieldset>
        <button className="button" type="button" disabled={busy||!providerId||!sourceIds.length} onClick={()=>{setPeriodId(selectedPeriod.id);setQuestionId(selectedQuestion.id);void client.run({runId:crypto.randomUUID(),threadId:crypto.randomUUID(),providerId,prompt:'Draft an evidence-backed reflection answer.',connectorIds:[],workflow:'career-draft',career:{periodId:selectedPeriod.id,questionId:selectedQuestion.id,sourceIds}}).then(async(result)=>{setBusy(false);await reload();if(!result.ok)setError(result.error.message);});setBusy(true);}}>Generate review proposal</button>
      </div></section>:<p className="panel-padding muted">Add a review period and question to start a reflection.</p>}
      {records.filter((row)=>row.kind==='proposal'&&row.data.status==='pending').map((row)=><article className="panel" key={row.id}><div className="panel-heading"><div><span className="eyebrow">Not saved as an answer</span><h3>Draft awaiting review</h3></div><button className="button" type="button" onClick={()=>{setReview(row);setReviewContent(String(row.data.content));}}>Review proposal</button></div><div className="panel-padding"><Markdown content={String(row.data.content)} onOpenLink={onOpenLink}/></div></article>)}
      <details className="panel panel-padding"><summary>Manage periods and questions</summary>{[...periods,...questions].map((row)=><div className="career-row" key={row.id}><span>{String(row.data.label??row.data.prompt)}</span>{buttons(row)}</div>)}</details>
    </>}
    {tab==='evidence'&&<><div className="section-tools"><button className="button" type="button" onClick={()=>setEditor({kind:'source'})}><Plus size={16} aria-hidden="true"/>Add private evidence</button><a href="/?view=discovery">Gather reviewed external Career evidence</a></div>{records.filter((row)=>row.kind==='source').map((row)=><article className="panel" key={row.id}><div className="panel-heading"><h3>{String(row.data.title)}</h3>{buttons(row)}</div><div className="panel-padding"><p className="note-text">{String(row.data.content)}</p></div></article>)}</>}
    {tab==='brag'&&<><div className="section-tools"><button className="button" type="button" onClick={()=>setEditor({kind:'brag'})}>Add Brag entry</button><button className="button secondary" type="button" disabled={busy} onClick={()=>{void capture();}}>Capture my recorded work</button></div><p className="help">Capture preserves saved facts, does not invent impact, and skips existing or deliberately deleted source records. Review each entry before using it as an impact claim.</p>{records.filter((row)=>row.kind==='brag').map((row)=><article className="panel" key={row.id}><div className="panel-heading"><div><span className="eyebrow">{dateLabel(String(row.data.date))}</span><h3>{String(row.data.title)}</h3></div>{buttons(row)}</div><div className="panel-padding"><p className="note-text">{String(row.data.description)}</p><code>{String(row.data.evidenceLabel)}</code>{typeof row.data.evidenceUrl==='string'&&row.data.evidenceUrl.length>0&&<button className="text-button" type="button" onClick={()=>onOpenLink(String(row.data.evidenceUrl))}>Open evidence</button>}</div></article>)}</>}
    {tab==='goals'&&<><div className="section-tools"><button className="button" type="button" onClick={()=>setEditor({kind:'goal'})}>Add promotion goal</button><button className="button secondary" type="button" onClick={()=>setEditor({kind:'contribution'})}>Add explicit evidence contribution</button></div>{records.filter((row)=>row.kind==='goal').map((row)=>{const contributions=records.filter((entry)=>entry.kind==='contribution'&&entry.data.goalId===row.id);const progress=typeof row.data.manualProgress==='number'?row.data.manualProgress:Math.min(100,contributions.reduce((sum,item)=>sum+Number(item.data.points),0));return<article className="panel" key={row.id}><div className="panel-heading"><h3>{String(row.data.title)}</h3>{buttons(row)}</div><div className="panel-padding"><p>{String(row.data.description)}</p><p className="help">Progress: {progress}% / {String(row.data.status)}{row.data.targetDate?` / Target ${dateLabel(String(row.data.targetDate))}`:''}</p>{contributions.map((entry)=><div className="career-row" key={entry.id}><span>{String(entry.data.description)} ({Number(entry.data.points)} points){entry.data.sourceDetached?' / Source detached; retained as manual evidence':''}</span>{buttons(entry)}</div>)}</div></article>;})}</>}
    {tab==='weekly'&&<><div className="section-tools"><label>Completed week (Monday)<input type="date" value={weekOf} onChange={(event)=>setWeekOf(event.target.value)}/></label><label>Week timezone<input value={timezone} onChange={event=>setTimezone(event.target.value)} maxLength={100}/></label><button className="button" type="button" disabled={busy||!providerId} onClick={()=>{void generate('weekly-impact');}}>Generate weekly impact draft</button></div><fieldset><legend>Imported, dated weekly evidence</legend>{records.filter(row=>row.kind==='source'&&row.data.occurredAt).map(row=><label className="check-label" key={row.id}><input type="checkbox" checked={sourceIds.includes(row.id)} onChange={event=>setSourceIds(event.target.checked?[...sourceIds,row.id]:sourceIds.filter(id=>id!==row.id))}/>{String(row.data.title)} / {String(row.data.occurredAt)}</label>)}</fieldset>{records.filter((row)=>row.kind==='weekly').map((row)=>{const weekly=careerFields.weekly.parse(row.data);return<article className="panel" key={row.id}><div className="panel-heading"><div><span className="eyebrow">Review before sharing / Week of {dateLabel(weekly.weekOf)} / {weekly.timezone??'UTC'}</span><h3>{weekly.title}</h3></div>{buttons(row,false)}</div><div className="panel-padding"><ul>{weekly.bullets.map((bullet,index)=><li key={index}>{bullet.text}<small> Evidence: {bullet.sourceIds.join(', ')}</small></li>)}</ul></div></article>;})}</>}
    <details className="panel panel-padding"><summary>Private attribution history</summary><button type="button" className="button secondary" onClick={()=>{void loadHistory();}}>Load attribution history</button>{history.map((entry,index)=><p key={index}>{entry.at} / {entry.action} / {entry.targetId}<br/><code>{JSON.stringify(entry.metadata)}</code></p>)}</details>
    {tab==='brag'&&records.some(record=>record.kind==='brag'&&record.data.sourceDetached)&&<section className="panel panel-padding"><h3>Retained facts without their original source</h3><p className="help">These private facts remain editable manual history. Goal points were retained as explicit manual contributions, not live source-backed evidence. Detached facts are excluded from automatic weekly impact/catch-up.</p>{records.filter(record=>record.kind==='brag'&&record.data.sourceDetached).map(record=><p role="status" key={record.id}>{String(record.data.title)} / Original {String(record.data.sourceType)} source unavailable.</p>)}</section>}
    {tab==='evidence'&&records.some(record=>record.kind==='source'&&record.data.provenance)&&<section className="panel panel-padding"><h3>Reviewed private source provenance and limitations</h3>{records.filter(record=>record.kind==='source'&&record.data.provenance).map(record=>{const source=careerFields.source.parse(record.data);return <article key={record.id}><h4>{source.title}</h4><p>{source.provenance!.sourceLabel} / captured {source.provenance!.capturedAt} / {source.provenance!.userEdited?'User-edited derived evidence':'Reviewed captured source text'}</p><p className="help">{source.provenance!.limitations}</p></article>;})}</section>}
    <CareerFiles revision={data.revision??0}/>
    {(tab==='evidence'||tab==='weekly')&&<Suspense fallback={<p role="status">Loading private evidence gathering...</p>}><CareerEvidence key={`${tab}:${weekOf}:${timezone}`} from={tab==='weekly'?weekOf:String(selectedPeriod?.data.start??weekOf)} through={tab==='weekly'?weekEnd(weekOf):String(selectedPeriod?.data.end??today())} timezone={timezone} onSaved={()=>{void reload();}} onInspect={id=>{const record=records.find(record=>record.id===id&&record.kind==='source');if(record)setEditor({kind:'source',record});else setError('Reload the private library before inspecting this source.');}}/></Suspense>}
    {tab==='weekly'&&<WeeklyCatchUp providerId={providerId} timezone={timezone} fromWeek={weekOf}/>}
    {editor&&<Editor kind={editor.kind} record={editor.record} records={records} onSave={save} onClose={()=>setEditor(undefined)}/>}
    {review&&<Modal title="Review reflection proposal" onClose={()=>setReview(undefined)} busy={busy} wide><div className="form-stack"><p className="help">Applying saves only this reviewed answer to its original period/question if the saved answer, question and evidence still match.</p>{error&&<p className="form-error" role="alert">{error}</p>}<label>Reviewed answer<textarea rows={16} value={reviewContent} onChange={(event)=>setReviewContent(event.target.value)} maxLength={40_000}/></label><label>Refinement instruction<textarea rows={3} maxLength={4000} value={refinement} onChange={event=>setRefinement(event.target.value)}/></label><button type="button" className="button secondary" disabled={busy||!providerId||!refinement.trim()} onClick={()=>{void refine();}}>Refine this current draft</button><footer className="modal-footer"><button className="button secondary" type="button" disabled={busy} onClick={()=>{void reviewProposal('discard');}}>Discard proposal</button><button className="button" type="button" disabled={busy} onClick={()=>{void reviewProposal('apply');}}>Apply reviewed answer</button></footer></div></Modal>}
    {deletion&&<Modal title="Delete private career record?" onClose={()=>setDeletion(undefined)} busy={busy}><div className="form-stack"><p>Deletion is permanent. Removing a period/question also removes its answers and proposals. Removing Brag evidence preserves a tombstone and detaches goal contributions.</p><footer className="modal-footer"><button className="button secondary" type="button" onClick={()=>setDeletion(undefined)} disabled={busy}>Cancel</button><button className="button danger" type="button" disabled={busy} onClick={()=>{void remove();}}>Delete career record</button></footer></div></Modal>}
  </div>;
}
const attributionSchema=z.array(z.object({action:z.string(),targetId:z.string().nullable(),metadata:z.record(z.string(),z.unknown()),at:z.string()}));
function ReflectionAnswer({answer,onSave}:{answer?:CareerRecord;onSave(content:string,previous?:CareerRecord):Promise<CareerRecord|undefined>}){
  const [content,setContent]=useState(String(answer?.data.content??''));
  const [busy,setBusy]=useState(false);
  const [status,setStatus]=useState('Saved answers autosave after a short pause.');
  const [revision,setRevision]=useState(0);
  const current=useRef(content),savedText=useRef(content),savedRecord=useRef(answer),saving=useRef(false),failed=useRef(false),alive=useRef(true),save=useRef(onSave);
  useEffect(()=>{save.current=onSave;},[onSave]);
  const persist=useCallback(async()=>{
    if(saving.current||current.current===savedText.current)return;
    const text=current.current;saving.current=true;if(alive.current){setBusy(true);setStatus('Saving the original question...');}
    try{
      const result=await save.current(text,savedRecord.current);
      if(result){savedRecord.current=result;savedText.current=text;failed.current=false;if(alive.current)setStatus('Answer saved.');}
      else{failed.current=true;if(alive.current)setStatus('Save failed or conflicted. Your draft is preserved; retry or reload the saved answer.');}
    }finally{saving.current=false;if(alive.current){setBusy(false);setRevision(value=>value+1);}}
  },[]);
  useEffect(()=>{
    if(failed.current||current.current===savedText.current)return;
    const timer=setTimeout(()=>{void persist();},700);return()=>clearTimeout(timer);
  },[content,revision,persist]);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;if(!failed.current)void persist();};},[persist]);
  return<form className="form-stack" onSubmit={event=>{event.preventDefault();failed.current=false;void persist();}}>
    <label>Your saved answer<textarea rows={10} value={content} maxLength={40_000} onChange={event=>{current.current=event.target.value;failed.current=false;setContent(event.target.value);setStatus('Unsaved changes; autosaving shortly.');}}/></label>
    <span className="help">{content.trim().split(/\s+/).filter(Boolean).length} words. Generated proposals do not replace this answer until reviewed.</span><p role="status">{status}</p>
    <div className="row-actions"><button className="button secondary" type="submit" disabled={busy}>{busy?'Saving...':'Save my answer'}</button><button type="button" className="text-button" disabled={busy} onClick={()=>{const value=String(answer?.data.content??'');current.current=value;savedText.current=value;savedRecord.current=answer;failed.current=false;setContent(value);setStatus('Loaded the saved answer.');}}>Reload saved answer</button></div>
  </form>;
}
