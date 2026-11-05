import {lazy,Suspense,useEffect,useRef,useState,type FormEvent} from 'react';
import {z} from 'zod';
import type {AppState} from '@ofe/contracts';
import {preparationWorkspaceSchema,preparationSettingsSchema,type preparationPolicySchema} from '@ofe/contracts/domain';
import {client} from '../api';
import {Modal} from './Modal';
import {generationRequest,initialGenerationChoice} from '../generation';
const GenerationSources=lazy(()=>import('./GenerationSources'));
type Policy=z.infer<typeof preparationPolicySchema>;

export default function ProactivePreparation({state,onChange}:{state:AppState;onChange(state:AppState):void}){
  const [data,setData]=useState<z.infer<typeof preparationWorkspaceSchema>>({policies:[],calendars:[],admissions:[]}),[editor,setEditor]=useState<{policy?:Policy}>(),[removing,setRemoving]=useState<Policy>();
  const [accountId,setAccountId]=useState(''),[calendarIds,setCalendarIds]=useState<string[]>([]),[generation,setGeneration]=useState(initialGenerationChoice),[busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('');
  const active=useRef(true),epoch=useRef(0);
  useEffect(()=>{active.current=true;const ticket=++epoch.current;void client.request('/preparation-policies',preparationWorkspaceSchema).then(result=>{if(!active.current||ticket!==epoch.current)return;if(result.ok)setData(result.value);else setError(result.error.message);});return()=>{active.current=false;};},[]);
  async function reload(){
    const ticket=++epoch.current,result=await client.request('/preparation-policies',preparationWorkspaceSchema);if(!active.current||ticket!==epoch.current)return;if(result.ok)setData(result.value);else setError(result.error.message);
    const app=await client.load();if(active.current&&ticket===epoch.current){if(app.ok)onChange(app.value);else setError(app.error.message);}
  }
  function edit(policy?:Policy){setEditor({policy});setAccountId(policy?.settings.accountId??'');setCalendarIds(policy?.settings.calendarIds??[]);setGeneration(policy?.settings.generationSources?{...policy.settings.generationSources,sharedContextConfirmed:false}:initialGenerationChoice());setError('');}
  function begin(){epoch.current++;setBusy(true);setError('');setMessage('');}
  async function save(event:FormEvent<HTMLFormElement>){
    event.preventDefault();const form=new FormData(event.currentTarget),sources=generationRequest(generation);if(!sources.ok){setError(sources.error.message);return;}
    const settings=preparationSettingsSchema.safeParse({accountId,providerId:String(form.get('provider')),calendarIds,timezone:String(form.get('timezone')),leadHours:Number(form.get('hours')),maxCalls:Number(form.get('calls')),intervalMinutes:Number(form.get('interval')),enabled:form.get('enabled')==='on',continueOnError:form.get('partial')==='on',generationSources:sources.value});
    if(!settings.success){setError(settings.error.issues.map(issue=>issue.message).join(' '));return;}
    begin();const result=await client.request('/preparation-policies',preparationWorkspaceSchema,'POST',{id:editor?.policy?.id,expectedVersion:editor?.policy?.version??0,label:String(form.get('label')),settings:settings.data,confirmed:form.get('confirmed')==='on'});
    if(!active.current)return;setBusy(false);if(result.ok){setData(result.value);setEditor(undefined);setMessage('Preparation policy saved with its durable native calendar scout. Existing briefings will not be overwritten.');}else setError(result.error.message);
  }
  async function run(policy:Policy){
    begin();const result=await client.run({runId:crypto.randomUUID(),threadId:crypto.randomUUID(),prompt:'Admit only exact reviewed upcoming native meetings under this explicit preparation policy.',connectorIds:[],workflow:'prep-scout',prepScout:{policyId:policy.id,incarnation:policy.incarnation,version:policy.version}});
    if(!active.current)return;setBusy(false);await reload();if(result.ok)setMessage('Lead-window check completed. Inspect per-meeting child outcomes; an admission is not a finished briefing.');else setError(result.error.message);
  }
  async function remove(){
    if(!removing)return;begin();const result=await client.request(`/preparation-policies/${removing.id}`,preparationWorkspaceSchema,'DELETE',{incarnation:removing.incarnation,version:removing.version,confirmed:true});
    if(!active.current)return;setBusy(false);if(result.ok){setData(result.value);setRemoving(undefined);}else setError(result.error.message);
  }
  const readonly=busy||state.role==='viewer';
  return<section className="panel panel-padding"><h3>Proactive calendar-led preparation</h3><p className="help">Opt-in native lead-window checks queue durable briefing tasks only for your existing reviewed calendar-imported customer calls. Exact native owner, meeting/time/customer proof and current policy guard publication. No new customer/call, invitation or existing-brief overwrite.</p>
    {error&&<p role="alert" className="form-error">{error}</p>}{message&&<p role="status">{message}</p>}<div className="row-actions"><button type="button" className="button secondary" disabled={readonly} onClick={()=>edit()}>Configure automatic meeting preparation</button><button type="button" className="text-button" disabled={busy} onClick={()=>{void reload();}}>Reload preparation admissions</button><a href="/?view=runs">Review server tasks and exact source approvals</a></div>
    {data.policies.map(policy=><article className="career-row" key={policy.id}><div><strong>{policy.label}</strong><p>{policy.settings.enabled?'Automatic scout enabled':'Paused'} / {policy.settings.leadHours}-hour lead window / at most {policy.settings.maxCalls} new admissions per batch / policy {policy.version}</p></div><div className="row-actions"><button type="button" className="button secondary" disabled={readonly||!policy.settings.enabled} onClick={()=>{void run(policy);}}>Check upcoming reviewed meetings</button><button type="button" className="text-button" disabled={readonly} onClick={()=>edit(policy)}>Edit or renew preparation policy</button><button type="button" className="text-button" disabled={readonly} onClick={()=>setRemoving(policy)}>Remove preparation policy</button></div></article>)}
    {data.admissions.map(admission=><article className="panel panel-padding" key={admission.id}><h4>{admission.title}</h4><p>Preparation task: {admission.status} / admitted {admission.createdAt}</p>{admission.error&&<p className="form-error">{admission.error}</p>}{admission.status==='failed'&&<p className="help">Review current meeting/source evidence and explicitly renew the policy to retry. An old admission is never blindly replayed.</p>}</article>)}
    {editor&&<Modal title="Automatic native meeting preparation policy" onClose={()=>setEditor(undefined)} busy={busy} wide><form className="form-stack" onSubmit={event=>{void save(event);}}>
      {error&&<p role="alert" className="form-error">{error}</p>}<label>Preparation policy label<input name="label" required maxLength={200} defaultValue={editor.policy?.label}/></label>
      <label>Preparation customer<select required disabled={Boolean(editor.policy)} value={accountId} onChange={event=>{setAccountId(event.target.value);setGeneration(initialGenerationChoice());}}><option value="">Choose one existing customer</option>{state.workspace.accounts.map(account=><option key={account.id} value={account.id}>{account.name}</option>)}</select></label>
      <label>Automatic preparation model<select name="provider" required defaultValue={editor.policy?.settings.providerId??''}><option value="">Choose an owned configured model</option>{state.providers.map(provider=><option key={provider.id} value={provider.id}>{provider.label} / {provider.model}</option>)}</select></label>
      <fieldset><legend>Explicit native calendar scope</legend>{data.calendars.map(calendar=><label className="check-label" key={calendar.id}><input type="checkbox" checked={calendarIds.includes(calendar.id)} disabled={!calendar.connected&&!calendarIds.includes(calendar.id)} onChange={event=>setCalendarIds(event.target.checked?[...calendarIds,calendar.id]:calendarIds.filter(id=>id!==calendar.id))}/>{calendar.label}{!calendar.connected?' / disconnected: renew native access first':''}</label>)}{!data.calendars.length&&<p className="help">Connect a native calendar in Work Week. No calendar is selected implicitly.</p>}</fieldset>
      <label>Preparation IANA timezone<input name="timezone" required defaultValue={editor.policy?.settings.timezone??Intl.DateTimeFormat().resolvedOptions().timeZone}/></label>
      <div className="three-fields"><label>Lead window hours<input name="hours" type="number" min={1} max={168} required defaultValue={editor.policy?.settings.leadHours??24}/></label><label>New preparation admissions per batch<input name="calls" type="number" min={1} max={3} required defaultValue={editor.policy?.settings.maxCalls??2}/></label><label>Native scout interval minutes<input name="interval" type="number" min={15} max={10080} required defaultValue={editor.policy?.settings.intervalMinutes??30}/></label></div>
      {accountId&&<Suspense fallback={<p role="status">Loading preparation evidence scope...</p>}><GenerationSources key={accountId} accountId={accountId} value={generation} onChange={setGeneration} disabled={busy}/></Suspense>}
      <label className="check-label"><input name="enabled" type="checkbox" defaultChecked={editor.policy?.settings.enabled??false}/>Enable durable automatic native calendar checks and customer briefing admissions</label>
      <label className="check-label"><input name="partial" type="checkbox" defaultChecked={editor.policy?.settings.continueOnError??false}/>Keep successful calendar observations if another selected calendar fails, retaining diagnostics</label>
      <label className="check-label"><input name="confirmed" type="checkbox" required/>I authorize bounded native reads and automatic model-generated customer-shared briefings only for my existing reviewed matching calls. No calls/customers are created, existing briefings are not replaced, and generic source operations still require exact approvals.</label>
      <button type="submit" className="button" disabled={readonly}>Save automatic preparation policy</button>
    </form></Modal>}
    {removing&&<Modal title="Remove automatic preparation policy?" onClose={()=>setRemoving(undefined)} busy={busy}><div className="form-stack"><p>Stop {removing.label}, pause queued admissions and cancel its active tasks. Previously authorized saved briefings remain. Old admission identifiers cannot be replayed.</p>{error&&<p role="alert" className="form-error">{error}</p>}<button type="button" className="button danger" disabled={readonly} onClick={()=>{void remove();}}>Stop and remove this preparation policy</button></div></Modal>}
  </section>;
}
