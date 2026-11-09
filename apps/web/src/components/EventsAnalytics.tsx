import {useEffect,useRef,useState,type FormEvent} from 'react';
import {z} from 'zod';
import type {AppState} from '@ofe/contracts';
import {fieldEventSchema,analyticsSchema} from '@ofe/contracts/domain';
import {client} from '../api';
import {Modal} from './Modal';
import {WorkspaceIntro} from './WorkspaceIntro';
import {today} from '../lib';
import {topicFilterOptions} from './TopicPicker';

type FieldEvent=z.infer<typeof fieldEventSchema>;
export default function EventsAnalytics({state}:{state:AppState}){
  const [allEvents,setEvents]=useState<FieldEvent[]>([]);const [tab,setTab]=useState<'events'|'analytics'>('events');
  const [editor,setEditor]=useState<{event?:FieldEvent}>();const [deleting,setDeleting]=useState<FieldEvent>();
  const [report,setReport]=useState<z.infer<typeof analyticsSchema>>();const [start,setStart]=useState('');const [end,setEnd]=useState('');const [accountId,setAccountId]=useState('');
  const [busy,setBusy]=useState(false);const [error,setError]=useState('');
  const [eventKind,setEventKind]=useState(''),[eventImpact,setEventImpact]=useState(''),[eventSentiment,setEventSentiment]=useState('');
  const [filters,setFilters]=useState<{topicKey?:string;territoryId?:string;competitorId?:string;source?:string}>({});
  const revision=useRef(0);
  const events=allEvents.filter(row=>(!eventKind||row.kind===eventKind)&&(!eventImpact||(row.impact??'unspecified')===eventImpact)&&(!eventSentiment||(row.sentiment??'unrecorded')===eventSentiment));
  const readOnly=state.role==='viewer';
  useEffect(()=>{let active=true;void client.request('/field-events',z.array(fieldEventSchema)).then((result)=>{if(!active)return;if(result.ok)setEvents(result.value);else setError(result.error.message);});return()=>{active=false;};},[]);
  async function save(event:FormEvent<HTMLFormElement>){
    event.preventDefault();const form=new FormData(event.currentTarget);const text=(name:string)=>String(form.get(name)??'');
    setBusy(true);setError('');const result=await client.request('/field-events',z.array(fieldEventSchema),'POST',{
      id:editor?.event?.id,expectedVersion:editor?.event?.version,title:text('title'),kind:text('kind'),start:text('start'),end:text('end'),location:text('location'),
      attendees:Number(text('attendees')),accountIds:form.getAll('accountId').map(String),notes:text('notes'),outcomes:text('outcomes'),
      impact:text('impact'),sentiment:text('sentiment'),
    });setBusy(false);if(result.ok){setEvents(result.value);setEditor(undefined);setReport(undefined);}else setError(result.error.message);
  }
  async function remove(){if(!deleting)return;setBusy(true);const result=await client.request(`/field-events/${deleting.id}`,z.array(fieldEventSchema),'DELETE',{expectedVersion:deleting.version});setBusy(false);if(result.ok){setEvents(result.value);setDeleting(undefined);setReport(undefined);}else setError(result.error.message);}
  async function load(next=filters){
    const query=new URLSearchParams();if(start)query.set('start',start);if(end)query.set('end',end);if(accountId)query.set('accountId',accountId);
    for(const[key,value]of Object.entries(next))if(value)query.set(key,value);
    const version=++revision.current;setBusy(true);setError('');const result=await client.request(`/analytics?${query}`,analyticsSchema);if(version!==revision.current)return;setBusy(false);if(result.ok)setReport(result.value);else setError(result.error.message);
  }
  function chartFilter(kind:'topics'|'territories'|'competitors'|'sources',key:string){
    const field=kind==='topics'?'topicKey':kind==='territories'?'territoryId':kind==='competitors'?'competitorId':'source';
    const next={...filters,[field]:key};setFilters(next);void load(next);
  }
  function choosePeriod(id:string){
    const period=state.catalog.find((row)=>row.id===id&&row.kind==='period');
    if(period){revision.current++;setStart(String(period.data.start));setEnd(String(period.data.end));setReport(undefined);setBusy(false);}
  }
  const money=(amount:number,currency:string)=>new Intl.NumberFormat(undefined,{style:'currency',currency}).format(amount);
  const chartMax=Math.max(1,...(report?.monthlyCalls.map((row)=>row.count)??[]));
  return<div className="settings-stack">
    <div className="section-tools"><div className="inline"><button className={`button ${tab==='events'?'':'secondary'}`} type="button" onClick={()=>setTab('events')}>Events / site visits</button><button className={`button ${tab==='analytics'?'':'secondary'}`} type="button" onClick={()=>setTab('analytics')}>Recorded-work analytics</button></div>{tab==='events'&&<button className="button" type="button" disabled={readOnly} onClick={()=>setEditor({})}>Add field event</button>}</div>
    {error&&<p className="form-error" role="alert">{error}</p>}
    {tab==='events'?<>
      <div className="section-tools"><label>Event category filter<select value={eventKind} onChange={event=>setEventKind(event.target.value)}><option value="">All categories</option>{['conference','onsite','workshop','executive-briefing','webinar','other'].map(value=><option key={value}>{value}</option>)}</select></label><label>Impact filter<select value={eventImpact} onChange={event=>setEventImpact(event.target.value)}><option value="">All impact levels</option>{['low','medium','high','unspecified'].map(value=><option key={value}>{value}</option>)}</select></label><label>Sentiment filter<select value={eventSentiment} onChange={event=>setEventSentiment(event.target.value)}><option value="">All sentiments</option>{['positive','neutral','negative','mixed','unrecorded'].map(value=><option key={value}>{value}</option>)}</select></label></div>
      <WorkspaceIntro title="Customer events and field activity"><p>Record conferences, workshops, executive briefings and on-site visits. These are business records, not client tracking or product-usage telemetry.</p></WorkspaceIntro>
      {events.map((row)=><article className="panel" key={row.id}><div className="panel-heading"><div><span className="eyebrow">{row.kind}</span><h3>{row.title}</h3></div><div className="inline"><button className="text-button" type="button" disabled={readOnly} onClick={()=>setEditor({event:row})}>Edit</button><button className="text-button" type="button" disabled={readOnly} onClick={()=>setDeleting(row)}>Delete</button></div></div><div className="panel-padding"><p>{row.start} to {row.end} / {row.location||'Location not recorded'} / {row.attendees} recorded attendees</p><p className="help">{row.accountIds.map((id)=>state.workspace.accounts.find((account)=>account.id===id)?.name??'Former customer association').join(', ')||'No customer association'}</p><p>{row.notes}</p>{row.outcomes&&<><h4>Recorded outcomes</h4><p>{row.outcomes}</p></>}</div></article>)}
      {!events.length&&<p className="panel-padding muted">No field events recorded.</p>}
    </>:<>
      <section className="panel"><div className="panel-heading"><h3>Reporting scope</h3></div><div className="form-stack">
        <label>Reporting call topic<select value={filters.topicKey??''} onChange={event=>{revision.current++;setFilters(current=>({...current,topicKey:event.target.value||undefined}));setReport(undefined);setBusy(false);}}><option value="">All call topics</option>{topicFilterOptions(state.catalog,state.workspace.engagements).map(option=><option key={option.key} value={option.key}>{option.label}</option>)}</select></label>
        <div className="form-row"><label>Fiscal period<select defaultValue="" onChange={(event)=>choosePeriod(event.target.value)}><option value="">Custom / all time</option>{state.catalog.filter((row)=>row.kind==='period').map((row)=><option key={row.id} value={row.id}>{String(row.data.label)}</option>)}</select></label><label>Customer<select value={accountId} onChange={(event)=>{revision.current++;setAccountId(event.target.value);setReport(undefined);setBusy(false);}}><option value="">All workspace customers</option>{state.workspace.accounts.map((row)=><option key={row.id} value={row.id}>{row.name}</option>)}</select></label></div>
        <div className="form-row"><label>From<input type="date" value={start} onChange={(event)=>{revision.current++;setStart(event.target.value);setReport(undefined);setBusy(false);}}/></label><label>Through<input type="date" value={end} onChange={(event)=>{revision.current++;setEnd(event.target.value);setReport(undefined);setBusy(false);}}/></label></div><button className="button" type="button" disabled={busy} onClick={()=>{void load();}}>{busy?'Calculating...':'Calculate recorded-work metrics'}</button>
      </div></section>
      {report&&<>
        <section className="panel panel-padding"><h3>Recorded indicators and comparative insight</h3><p>Recorded risk-flag RAG: {report.rag??'unknown'}</p><p>{report.insight}</p>{report.deltas&&<p>Equal-length prior window {report.deltas.previousStart} to {report.deltas.previousEnd}: calls {report.deltas.calls>=0?'+':''}{report.deltas.calls}, minutes {report.deltas.callMinutes>=0?'+':''}{report.deltas.callMinutes}, events {report.deltas.events>=0?'+':''}{report.deltas.events}.</p>}<p className="help">Recorded-data synthesis only, not verified customer health or inferred commercial impact.</p></section>
        {Object.keys(filters).length>0&&<div className="section-tools"><span>Active chart filters: {JSON.stringify(filters)}</span><button type="button" className="button secondary" onClick={()=>{setFilters({});void load({});}}>Clear linked chart filters</button></div>}
        <section className="metrics" aria-label="Recorded-work summary">
          <article className="metric"><span>Customers / at risk</span><strong>{report.accounts} / {report.atRisk}</strong></article>
          <article className="metric"><span>Recorded calls</span><strong>{report.calls}</strong></article>
          <article className="metric"><span>Call minutes</span><strong>{report.callMinutes}</strong></article>
          <article className="metric"><span>Field events</span><strong>{report.events}</strong></article>
        </section>
        <section className="panel">
          <div className="panel-heading"><h3>Pipeline by currency</h3></div>
          <div className="table-scroll">
            <table className="data-table">
              <caption className="sr-only">Recorded opportunity amounts, kept in their original currency</caption>
              <thead><tr><th scope="col">Currency</th><th scope="col">Open</th><th scope="col">Won</th><th scope="col">Lost</th></tr></thead>
              <tbody>
                {report.pipeline.map((row)=><tr key={row.currency}><th scope="row">{row.currency}</th><td>{money(row.open,row.currency)}</td><td>{money(row.won,row.currency)}</td><td>{money(row.lost,row.currency)}</td></tr>)}
                {!report.pipeline.length&&<tr><td colSpan={4} className="muted">No opportunities recorded in this scope.</td></tr>}
              </tbody>
            </table>
          </div>
        </section>
        <section className="panel"><div className="panel-heading"><h3>Calls by month</h3></div><div className="panel-padding">
          {report.monthlyCalls.length>0?<svg className="activity-chart" viewBox={`0 0 640 ${report.monthlyCalls.length*36}`} aria-hidden="true">{report.monthlyCalls.map((row,index)=><g key={row.month}><text x={0} y={index*36+22}>{row.month}</text><rect x={100} y={index*36+6} width={row.count/chartMax*490} height={22}/><text x={600} y={index*36+22}>{row.count}</text></g>)}</svg>:<p className="muted">No calls recorded in this scope.</p>}
          {report.monthlyCalls.length>0&&<div className="table-scroll"><table className="data-table"><caption className="sr-only">Recorded calls by month</caption><thead><tr><th scope="col">Month</th><th scope="col">Recorded calls</th></tr></thead><tbody>{report.monthlyCalls.map((row)=><tr key={row.month}><th scope="row">{row.month}</th><td>{row.count}</td></tr>)}</tbody></table></div>}
        </div></section>
        <div className="dashboard-grid"><section className="panel panel-padding"><h3>Follow-up lifecycle</h3>{report.followups.map((row)=><p key={row.status}>{row.status}: {row.count}</p>)}{!report.followups.length&&<p className="muted">No transcript follow-ups in this scope.</p>}</section><section className="panel panel-padding"><h3>Customer feedback</h3>{report.feedback.map((row)=><p key={row.type}>{row.type}: {row.count}</p>)}{!report.feedback.length&&<p className="muted">No product feedback in this scope.</p>}</section></div>
        {report.charts&&<DimensionCharts charts={report.charts} onFilter={chartFilter}/>}
        <p className="help">{report.coverage}</p><button className="button secondary" type="button" onClick={()=>client.download('recorded-work-analytics.json',JSON.stringify({scope:{start,end,accountId,...filters},...report},null,2),'application/json')}>Export this report</button>
      </>}
    </>}
    {editor&&<Modal title={editor.event?'Edit field event':'Add field event'} onClose={()=>setEditor(undefined)} busy={busy} wide><form className="form-stack" onSubmit={(event)=>{void save(event);}}>
      {error&&<p className="form-error" role="alert">{error}</p>}<label>Event title<input name="title" required maxLength={200} defaultValue={editor.event?.title}/></label>
      <div className="form-row"><label>Event kind<select name="kind" defaultValue={editor.event?.kind??'workshop'}>{['conference','onsite','workshop','executive-briefing','webinar','other'].map((value)=><option key={value} value={value}>{value.replaceAll('-',' ')}</option>)}</select></label><label>Attendees<input name="attendees" type="number" min={0} max={1_000_000} required defaultValue={editor.event?.attendees??0}/></label></div>
      <div className="form-row"><label>Starts<input name="start" type="date" required defaultValue={editor.event?.start??today()}/></label><label>Ends<input name="end" type="date" required defaultValue={editor.event?.end??today()}/></label></div><label>Location<input name="location" maxLength={500} defaultValue={editor.event?.location}/></label>
      <fieldset className="career-evidence"><legend>Associated customers</legend>{state.workspace.accounts.map((row)=><label className="check-label" key={row.id}><input name="accountId" type="checkbox" value={row.id} defaultChecked={editor.event?.accountIds.includes(row.id)}/>{row.name}</label>)}</fieldset>
      <div className="form-row"><label>Recorded impact<select name="impact" defaultValue={editor.event?.impact??'unspecified'}>{['low','medium','high','unspecified'].map(value=><option key={value}>{value}</option>)}</select></label><label>Recorded sentiment<select name="sentiment" defaultValue={editor.event?.sentiment??'unrecorded'}>{['positive','neutral','negative','mixed','unrecorded'].map(value=><option key={value}>{value}</option>)}</select></label></div>
      <label>Event notes<textarea name="notes" rows={5} maxLength={40_000} defaultValue={editor.event?.notes}/></label><label>Recorded outcomes<textarea name="outcomes" rows={4} maxLength={40_000} defaultValue={editor.event?.outcomes}/></label>
      <button className="button" type="submit" disabled={busy}>Save field event</button>
    </form></Modal>}
    {deleting&&<Modal title="Delete field event?" onClose={()=>setDeleting(undefined)} busy={busy}><div className="form-stack"><p>Delete {deleting.title} and its recorded event outcomes?</p><button className="button danger" type="button" disabled={busy} onClick={()=>{void remove();}}>Delete event</button></div></Modal>}
  </div>;
}
function DimensionCharts({charts,onFilter}:{charts:NonNullable<z.infer<typeof analyticsSchema>['charts']>;onFilter(kind:'topics'|'territories'|'competitors'|'sources',key:string):void}){
  return <div className="dashboard-grid">{(['topics','territories','competitors','sources'] as const).map(kind=>{
    const rows=charts[kind],max=Math.max(1,...rows.map(row=>row.count));
    return <section className="panel" key={kind}><div className="panel-heading"><h3>{kind==='topics'?'Calls by topic':kind==='territories'?'Calls by territory':kind==='competitors'?'Customers by competitor':'Follow-ups by source'}</h3></div><div className="panel-padding">
      {rows.length>0&&<svg className="activity-chart" viewBox={`0 0 640 ${rows.length*36}`} aria-hidden="true">{rows.map((row,index)=><g key={row.key}><text x={0} y={index*36+22}>{row.label.slice(0,16)}</text><rect x={150} y={index*36+6} width={row.count/max*400} height={22}/><text x={600} y={index*36+22}>{row.count}</text></g>)}</svg>}
      <table className="data-table"><caption className="sr-only">{kind} linked recorded-data filters</caption><thead><tr><th scope="col">Recorded dimension</th><th scope="col">Count</th></tr></thead><tbody>{rows.map(row=><tr key={row.key}><th scope="row"><button type="button" className="text-button" onClick={()=>onFilter(kind,row.key)} aria-label={`Filter ${kind}: ${row.label}`}>{row.label}</button></th><td>{row.count}</td></tr>)}</tbody></table>{!rows.length&&<p className="muted">No recorded data for this dimension.</p>}
    </div></section>;
  })}</div>;
}
