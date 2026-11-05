import {lazy,Suspense,useEffect,useState,type FormEvent} from 'react';
import {z} from 'zod';
import {engagementKindSchema,type AppState} from '@ofe/contracts';
import {meetingInventorySchema} from '@ofe/contracts/domain';
import {jobSummarySchema,appStateSchema} from '@ofe/contracts/runtime';
import {client} from '../api';
import {Modal} from './Modal';
import {TopicPicker,topicSelection} from './TopicPicker';
const ProactivePreparation=lazy(()=>import('./ProactivePreparation'));

type Inventory=z.infer<typeof meetingInventorySchema>;
export default function CallInventory({state,onChange}:{state:AppState;onChange(state:AppState):void}){
  const [inventories,setInventories]=useState<Inventory[]>([]),[start,setStart]=useState(()=>new Date().toISOString().slice(0,10));
  const [timezone,setTimezone]=useState(()=>Intl.DateTimeFormat().resolvedOptions().timeZone),[busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('');
  const [review,setReview]=useState<{inventory:Inventory;row:Inventory['rows'][number]}>(),[customer,setCustomer]=useState('');
  useEffect(()=>{let alive=true;void client.request('/calls/inventories',z.array(meetingInventorySchema)).then(result=>{if(!alive)return;if(result.ok)setInventories(result.value);else setError(result.error.message);});return()=>{alive=false;};},[]);
  async function reload(){
    const result=await client.request('/calls/inventories',z.array(meetingInventorySchema));if(result.ok)setInventories(result.value);else setError(result.error.message);
  }
  async function discover(){
    setBusy(true);setError('');setMessage('');
    const result=await client.request('/jobs',jobSummarySchema,'POST',{runId:crypto.randomUUID(),threadId:crypto.randomUUID(),connectorIds:[],workflow:'meeting-inventory',prompt:'Discover customer meetings from the selected native calendar week.',inventory:{start,timezone}});
    setBusy(false);if(result.ok)setMessage('Calendar discovery is running on the server. Reload previews after its task completes.');else setError(result.error.message);
  }
  async function importMeeting(event:FormEvent<HTMLFormElement>){
    event.preventDefault();if(!review)return;const form=new FormData(event.currentTarget);
    let selectedTopic:ReturnType<typeof topicSelection>;
    try{selectedTopic=topicSelection(form,state.catalog);}
    catch{console.error('[OFE_TOPIC_SELECTION] Meeting topic validation failed.');setError('The topic selection is no longer available. Reload the current topics and select again.');return;}
    setBusy(true);setError('');
    const result=await client.request(`/calls/inventories/${review.inventory.id}/imports`,appStateSchema,'POST',{sourceKey:review.row.sourceKey,kind:form.get('kind'),...selectedTopic,allowSameDay:form.get('allowSameDay')==='on',customer:customer==='new'?{type:'new',name:String(form.get('name')),domain:String(form.get('domain'))}:{type:'existing',id:customer}});
    setBusy(false);if(result.ok){onChange(result.value);setReview(undefined);await reload();}else setError(result.error.message);
  }
  return <section className="panel"><div className="panel-heading"><div><h3>Calendar-first customer meeting inventory</h3><p className="help">Native read-only calendars provide the original participants and times. Import and new-customer creation require separate review.</p></div><a href="/?view=week">Configure calendars</a></div><div className="panel-padding form-stack">
    {error&&<p role="alert" className="form-error">{error}</p>}{message&&<p role="status">{message}</p>}
    <div className="section-tools"><label>Inventory week starts<input type="date" value={start} onChange={event=>setStart(event.target.value)}/></label><label>Inventory timezone<input value={timezone} onChange={event=>setTimezone(event.target.value)} maxLength={100}/></label><button type="button" className="button" disabled={busy||state.role==='viewer'} onClick={()=>{void discover();}}>Discover calendar meetings</button><button type="button" className="button secondary" disabled={busy} onClick={()=>{void reload();}}>Reload meeting previews</button></div>
    {inventories.map(inventory=><details key={inventory.id} open><summary>Week {inventory.start} / {inventory.timezone} / {inventory.rows.length} observed customer meetings</summary>{inventory.rows.map(row=><div className="career-row" key={row.sourceKey}><div><strong>{row.event.title}</strong><p className="help">{row.event.start} / Participants: {row.event.participants.join(', ')} / {row.matches.length} observed customer matches</p></div><button type="button" className="button secondary" disabled={busy||row.imported||state.role==='viewer'} onClick={()=>{setReview({inventory,row});setCustomer(row.matches.length===1?row.matches[0]!:'');}}>{row.imported?'Imported':'Review meeting import'}</button></div>)}</details>)}
    <Suspense fallback={<p role="status">Loading proactive preparation...</p>}><ProactivePreparation key={state.workspaceId} state={state} onChange={onChange}/></Suspense>
    {review&&<Modal title="Review calendar meeting import" onClose={()=>setReview(undefined)} busy={busy} wide><form className="form-stack" onSubmit={event=>{void importMeeting(event);}}>
      <h3>{review.row.event.title}</h3><p>{review.row.event.start} to {review.row.event.end}</p><p className="help">Original source participants: {review.row.event.participants.join(', ')}. Local calendar corrections do not rewrite imported source history.</p>{error&&<p role="alert" className="form-error">{error}</p>}
      <label>Reviewed customer<select required value={customer} onChange={event=>setCustomer(event.target.value)}><option value="">Choose an observed customer</option>{review.row.matches.map(id=><option key={id} value={id}>{state.workspace.accounts.find(account=>account.id===id)?.name??'Unavailable customer'}</option>)}{review.row.unknownDomains.length>0&&<option value="new">Create a reviewed customer from an observed domain</option>}</select></label>
      {customer==='new'&&<><label>Explicit new customer name<input name="name" required maxLength={200}/></label><label>Observed customer domain<select name="domain" required>{review.row.unknownDomains.map(domain=><option key={domain}>{domain}</option>)}</select></label><p className="help">This creates a draft customer only after confirmation. Personal email providers and your own domain are not guessed as companies.</p></>}
      <label>Reviewed call type<select name="kind" defaultValue={review.row.kind}>{engagementKindSchema.options.map(kind=><option key={kind}>{kind}</option>)}</select></label><TopicPicker label="Reviewed topic" catalog={state.catalog} disabled={busy}/>
      {review.row.topics.length>0&&<p className="help">Title-based suggestions only, not assignments: {review.row.topics.join(', ')}. Choose a current topic explicitly.</p>}
      <label className="check-label"><input type="checkbox" name="allowSameDay"/>Allow a distinct call even if this customer already has one on the same day</label><button type="submit" className="button" disabled={busy}>Import this reviewed meeting</button>
    </form></Modal>}
  </div></section>;
}
