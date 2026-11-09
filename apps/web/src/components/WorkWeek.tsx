import {lazy,Suspense,useCallback,useEffect,useRef,useState,type FormEvent} from 'react';
import {z} from 'zod';
import {calendarConnectionSchema,calendarWeekSchema,calendarActionSchema} from '@ofe/contracts/domain';
import {client} from '../api';
import {Modal} from './Modal';
import {WorkspaceIntro} from './WorkspaceIntro';
import {WeekGrid} from './WeekGrid';
const CalendarResponses=lazy(()=>import('./CalendarResponses'));
const CalendarAnalysis=lazy(()=>import('./CalendarAnalysis'));
const AlternateCalendar=lazy(()=>import('./AlternateCalendar'));

const monday=()=>{const date=new Date();date.setDate(date.getDate()-(date.getDay()+6)%7);return`${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;};
export default function WorkWeek(){
  const [connections,setConnections]=useState<z.infer<typeof calendarConnectionSchema>[]>([]);
  const [start,setStart]=useState(monday);const [timezone,setTimezone]=useState(Intl.DateTimeFormat().resolvedOptions().timeZone);
  const [week,setWeek]=useState<z.infer<typeof calendarWeekSchema>>();
  const [add,setAdd]=useState(false);const [busy,setBusy]=useState(false);const [error,setError]=useState('');
  const [preview,setPreview]=useState<z.infer<typeof calendarActionSchema>>();
  const [suggestion,setSuggestion]=useState<{start:string;end:string}>();
  const [connectionId,setConnectionId]=useState('');
  const [history,setHistory]=useState<z.infer<typeof calendarActionSchema>[]>([]);
  const [reconciling,setReconciling]=useState<z.infer<typeof calendarActionSchema>>();
  const [editing,setEditing]=useState<z.infer<typeof calendarWeekSchema>['events'][number]>();
  const [includeDeleted,setIncludeDeleted]=useState(false);
  const scopeVersion=useRef(0);
  const invalidateScope=useCallback(()=>{scopeVersion.current++;},[]);
  useEffect(()=>{let alive=true;void Promise.all([client.request('/calendars/connections',z.array(calendarConnectionSchema)),client.request('/calendars/actions',z.array(calendarActionSchema))]).then(([result,actions])=>{if(!alive)return;if(result.ok)setConnections(result.value);else setError(result.error.message);if(actions.ok)setHistory(actions.value);else setError(actions.error.message);});return()=>{alive=false;invalidateScope();};},[invalidateScope]);
  async function load(sync=false){
    const version=++scopeVersion.current;setBusy(true);setError('');setWeek(undefined);
    const result=await client.request(sync?'/calendars/syncs':`/calendars/week?start=${start}&timezone=${encodeURIComponent(timezone)}&includeDeleted=${includeDeleted}`,calendarWeekSchema,sync?'POST':'GET',sync?{start,timezone,includeDeleted}:undefined);
    if(version!==scopeVersion.current)return;
    setBusy(false);if(result.ok)setWeek(result.value);else setError(result.error.message);
  }
  async function create(event:FormEvent<HTMLFormElement>){
    event.preventDefault();const form=new FormData(event.currentTarget);setBusy(true);setError('');
    const result=await client.request('/calendars/connections',z.array(calendarConnectionSchema),'POST',{provider:String(form.get('provider')),label:String(form.get('label')),writeEnabled:form.get('writeEnabled')==='on'});
    setBusy(false);if(result.ok){setConnections(result.value);setAdd(false);}else setError(result.error.message);
  }
  async function authorize(id:string){setError('');const result=await client.request(`/calendars/connections/${id}/authorizations`,z.object({url:z.url()}),'POST');if(result.ok)location.assign(result.value.url);else setError(result.error.message);}
  async function disconnect(id:string){setBusy(true);const result=await client.request(`/calendars/connections/${id}/disconnections`,z.array(calendarConnectionSchema),'POST');setBusy(false);if(result.ok)setConnections(result.value);else setError(result.error.message);}
  async function prepare(event:FormEvent<HTMLFormElement>){
    event.preventDefault();if(!suggestion)return;const form=new FormData(event.currentTarget);setBusy(true);setError('');
    const result=await client.request('/calendars/actions',calendarActionSchema,'POST',{connectionId,title:String(form.get('title')),description:String(form.get('description')),start:suggestion.start,end:suggestion.end,timezone});
    setBusy(false);if(result.ok){setPreview(result.value);setSuggestion(undefined);}else setError(result.error.message);
  }
  async function confirm(){
    if(!preview)return;setBusy(true);setError('');
    const result=await client.request(`/calendars/actions/${preview.id}/confirmations`,z.object({id:z.uuid(),status:z.literal('completed'),providerEventId:z.string()}),'POST');
    setBusy(false);if(result.ok){setPreview(undefined);await load(true);}else setError(result.error.message);
    const actions=await client.request('/calendars/actions',z.array(calendarActionSchema));if(actions.ok)setHistory(actions.value);else setError(actions.error.message);
  }
  async function reconcile(outcome:'observed-completed'|'observed-absent'){
    if(!reconciling)return;setBusy(true);setError('');const result=await client.request(`/calendars/actions/${reconciling.id}/reconciliations`,z.array(calendarActionSchema),'POST',{outcome});setBusy(false);if(result.ok){setHistory(result.value);setReconciling(undefined);setPreview(undefined);}else setError(result.error.message);
  }
  async function correction(event:z.infer<typeof calendarWeekSchema>['events'][number],changes:Record<string,unknown>,move?:{date:string;time:string;timezone:string}){
    setBusy(true);setError('');
    const result=await client.request('/calendars/corrections',z.null(),'POST',{connectionId:event.connectionId,sourceId:event.sourceId,expectedVersion:event.correctionVersion,expectedSourceHash:event.sourceHash,changes,move});
    setBusy(false);if(result.ok){setEditing(undefined);await load();}else setError(result.error.message);
  }
  async function saveCorrection(event:FormEvent<HTMLFormElement>){
    event.preventDefault();if(!editing)return;const form=new FormData(event.currentTarget);
    const start=new Date(`${form.get('start')}Z`),end=new Date(`${form.get('end')}Z`);
    if(Number.isNaN(start.getTime())||Number.isNaN(end.getTime())){setError('Use valid UTC start and end times.');return;}
    await correction(editing,{title:String(form.get('title')),start:start.toISOString(),end:end.toISOString(),busy:form.get('busy')==='on',dayOff:form.get('dayOff')==='on'});
  }
  const displayTimezone=week?.timezone??preview?.timezone??Intl.DateTimeFormat().resolvedOptions().timeZone;
  const format=(value:string)=>new Intl.DateTimeFormat(undefined,{timeZone:displayTimezone,dateStyle:'medium',timeStyle:'short'}).format(new Date(value));
  return<div className="settings-stack"><WorkspaceIntro title="Your private Google / Outlook work week"><p>Calendar access and cached events are private to your user. Read access is separate from optional event creation. A focus block invites nobody else and needs a fresh conflict check plus explicit confirmation.</p></WorkspaceIntro>
    <section className="panel"><div className="panel-heading"><h3>Calendar connections</h3><button className="button secondary" type="button" onClick={()=>setAdd(true)}>Add Google / Outlook calendar</button></div><div className="settings-content">{connections.map((row)=><div className="career-row" key={row.id}><div><strong>{row.label}</strong><p className="help">{row.provider} / {row.connected?'Connected':'Sign-in required'} / {row.writeEnabled?'Explicit write scope requested':'Read-only scope'}</p></div><div className="inline"><button className="button secondary small" type="button" disabled={busy} onClick={()=>{void authorize(row.id);}}>Connect / reconnect</button>{row.connected&&<button className="text-button" type="button" disabled={busy} onClick={()=>{void disconnect(row.id);}}>Disconnect</button>}</div></div>)}</div></section>
    {error&&<p className="form-error" role="alert">{error}</p>}
    <div className="section-tools"><div className="form-row"><label>Week starts<input type="date" value={start} onChange={(event)=>{scopeVersion.current++;setStart(event.target.value);setWeek(undefined);setBusy(false);}}/></label><label>IANA timezone<input value={timezone} onChange={(event)=>{scopeVersion.current++;setTimezone(event.target.value);setWeek(undefined);setBusy(false);}} placeholder="Europe/Rome"/></label></div><label className="check-label"><input type="checkbox" checked={includeDeleted} onChange={event=>{scopeVersion.current++;setIncludeDeleted(event.target.checked);setWeek(undefined);setBusy(false);}}/>Include locally hidden events</label><div className="inline"><button className="button secondary" type="button" disabled={busy} onClick={()=>{void load();}}>Load cached week</button><button className="button" type="button" disabled={busy||!connections.some((row)=>row.connected)} onClick={()=>{void load(true);}}>{busy?'Loading...':'Sync calendars'}</button></div></div>
    {week&&<><WeekGrid week={week} busy={busy} onEdit={setEditing} onMove={(event,date,time)=>{void correction(event,{},{date,time,timezone:week.timezone});}}/><section className="panel"><div className="panel-heading"><h3>Meetings and availability</h3><span className="tag">{week.events.length} events</span></div><div className="panel-padding">{week.events.map((row)=><article className="career-row" key={row.id}><div><strong>{row.title}</strong><p className="help">{format(row.start)} to {format(row.end)}{row.allDay?' / All day':''}{row.dayOff?' / Day off':''}{row.localDeleted?' / Hidden locally':''}</p></div><div className="row-actions"><span className="tag">{row.busy?'Busy':'Free'}</span><button type="button" className="text-button" disabled={busy} onClick={()=>setEditing(row)}>Edit locally</button><button type="button" className="text-button" disabled={busy} onClick={()=>{void correction(row,{localDeleted:!row.localDeleted});}}>{row.localDeleted?'Restore locally':'Hide locally'}</button></div></article>)}{!week.events.length&&<p className="muted">No cached events in this week.</p>}</div></section><section className="panel"><div className="panel-heading"><h3>Suggested focus blocks</h3></div><div className="panel-padding"><p className="help">Deterministic 45-minute gaps within weekdays 09:00-17:00 in the selected timezone. Suggestions are not calendar writes.</p>{week.suggestions.map((row)=><div className="career-row" key={row.start}><span>{format(row.start)} to {format(row.end)}</span><button className="button secondary small" type="button" disabled={busy||!connections.some((connection)=>connection.connected&&connection.writeEnabled)} onClick={()=>setSuggestion(row)}>Preview self-only block</button></div>)}</div></section></>}
    {editing&&<Modal title="Edit local calendar placement" onClose={()=>setEditing(undefined)} busy={busy}><form className="form-stack" onSubmit={event=>{void saveCorrection(event);}}><p className="help">Only your private cached placement changes. Provider calendars and invitation responses are unchanged.</p>{error&&<p role="alert" className="form-error">{error}</p>}<label>Title<input name="title" required defaultValue={editing.title} maxLength={200}/></label><label>Start (UTC)<input name="start" type="datetime-local" required defaultValue={new Date(editing.start).toISOString().slice(0,16)}/></label><label>End (UTC)<input name="end" type="datetime-local" required defaultValue={new Date(editing.end).toISOString().slice(0,16)}/></label><label className="check-label"><input name="busy" type="checkbox" defaultChecked={editing.busy}/>Busy locally</label><label className="check-label"><input name="dayOff" type="checkbox" defaultChecked={editing.dayOff}/>Classify as a day off</label><button type="submit" className="button" disabled={busy}>Save local correction</button></form></Modal>}
    <Suspense fallback={<p role="status">Loading native invitation responses...</p>}><CalendarResponses key={`${week?.start??'none'}:${week?.timezone??'none'}`} week={week} captureScope={()=>scopeVersion.current} onChanged={scope=>{if(scope===scopeVersion.current)void load(true);}}/></Suspense>
    <Suspense fallback={<p role="status">Loading native week analysis...</p>}><CalendarAnalysis timezone={timezone} start={start}/></Suspense>
    <Suspense fallback={<p role="status">Loading alternate calendar sources...</p>}><AlternateCalendar key={`${start}:${timezone}`} start={start} timezone={timezone}/></Suspense>
    {history.length>0&&<section className="panel"><div className="panel-heading"><h3>Private calendar action history</h3></div><div className="panel-padding">{history.map((row)=><div className="career-row" key={row.id}><div><strong>{row.title}</strong><p className="help">{format(row.start)} / {row.status}{row.providerEventId?` / Provider event ${row.providerEventId}`:''}</p></div>{row.status==='unknown'&&<button className="button secondary small" type="button" disabled={busy} onClick={()=>setReconciling(row)}>Reconcile after checking provider</button>}</div>)}</div></section>}
    {add&&<Modal title="Add calendar connection" onClose={()=>setAdd(false)} busy={busy}><form className="form-stack" onSubmit={(event)=>{void create(event);}}>{error&&<p className="form-error" role="alert">{error}</p>}<label>Provider<select name="provider"><option value="google">Google Calendar</option><option value="outlook">Microsoft Outlook</option></select></label><label>Display name<input name="label" required maxLength={200}/></label><label className="check-label"><input type="checkbox" name="writeEnabled"/>Request optional event-creation permission</label><p className="help">The server administrator must register this app with Google/Microsoft and configure its client credentials. Every user signs in to their own account. Read-only is the default.</p><footer className="modal-footer"><button className="button secondary" type="button" disabled={busy} onClick={()=>setAdd(false)}>Cancel</button><button className="button" type="submit" disabled={busy}>Save calendar connection</button></footer></form></Modal>}
    {suggestion&&<Modal title="Prepare calendar block preview" onClose={()=>setSuggestion(undefined)} busy={busy}><form className="form-stack" onSubmit={(event)=>{void prepare(event);}}>{error&&<p className="form-error" role="alert">{error}</p>}<p>{format(suggestion.start)} to {format(suggestion.end)}</p><label>Writable calendar<select value={connectionId} required onChange={(event)=>setConnectionId(event.target.value)}><option value="">Choose calendar</option>{connections.filter((row)=>row.connected&&row.writeEnabled).map((row)=><option key={row.id} value={row.id}>{row.label}</option>)}</select></label><label>Title<input name="title" defaultValue="Focus time" required maxLength={200}/></label><label>Description<textarea name="description" rows={3} maxLength={4000}/></label><button className="button" type="submit" disabled={busy}>Check conflicts and preview</button></form></Modal>}
    {preview&&<Modal title="Confirm this calendar write?" onClose={()=>setPreview(undefined)} busy={busy}><div className="form-stack"><p><strong>{preview.title}</strong></p><p>{format(preview.start)} to {format(preview.end)} ({preview.timezone})</p><p className="help">UTC: {preview.start} to {preview.end}. No other attendees will be invited. The server rechecks conflicts before consuming this single-use preview.</p>{preview.conflicts.length>0&&<p className="form-error">Observed overlaps: {preview.conflicts.join(', ')}</p>}{error&&<p className="form-error" role="alert">{error}</p>}<footer className="modal-footer"><button className="button secondary" type="button" disabled={busy} onClick={()=>setPreview(undefined)}>Cancel</button><button className="button" type="button" disabled={busy||preview.conflicts.length>0} onClick={()=>{void confirm();}}>Create this self-only event</button></footer></div></Modal>}
    {reconciling&&<Modal title="Reconcile an uncertain calendar write" onClose={()=>setReconciling(undefined)} busy={busy}><div className="form-stack"><p>Inspect the actual provider calendar for <strong>{reconciling.title}</strong> at {format(reconciling.start)}. These choices only record your observation and never send another write.</p>{error&&<p className="form-error" role="alert">{error}</p>}<button className="button" type="button" disabled={busy} onClick={()=>{void reconcile('observed-completed');}}>I verified that the event exists</button><button className="button secondary" type="button" disabled={busy} onClick={()=>{void reconcile('observed-absent');}}>I verified that no event was created</button></div></Modal>}
  </div>;
}
