import {useEffect,useState} from 'react';
import {z} from 'zod';
import {uiExperienceSchema,notificationSchema,type Persona,type UiExperience} from '@ofe/contracts/domain';
import type {AppState} from '@ofe/contracts';
import {client} from '../api';
import type {Page} from '../navigation';
import {Modal} from './Modal';
import {CheckCircle2,Circle,X} from 'lucide-react';
import {PersonaPicker} from './PersonaPicker';
import {usePersona} from '../personas';

const tourSteps=[
  {page:'overview',target:'page-heading',title:'Recorded work, not guessed metrics',text:'Overview summarizes saved work. Suggested playbooks remain drafts for human review.'},
  {page:'accounts',target:'tour-account',title:'Explicit customer scope',text:'Choose the working customer before drafting. Synthetic example: Demo customer; no sample record is created.'},
  {page:'settings',target:'tour-navigation',title:'Your providers and sources',text:'Configure your own model and sources. API-first pairings preserve exact tool approvals.'},
  {page:'runs',target:'page-heading',title:'Durable server tasks',text:'Tasks survive navigation and remain cancellable. Reviews and external action confirmations stay explicit.'},
] as const;
export function ExperienceControls({state,experience,onChange,onNavigate,setupOpen,setSetupOpen,tourOpen,setTourOpen,notificationsOpen,setNotificationsOpen,showSetup=false}:{state:AppState;experience:UiExperience;onChange(experience:UiExperience):void;onNavigate(page:Page):void;setupOpen:boolean;setSetupOpen(open:boolean):void;tourOpen:boolean;setTourOpen(open:boolean):void;notificationsOpen:boolean;setNotificationsOpen(open:boolean):void;showSetup?:boolean}){
  const [error,setError]=useState(''),[busy,setBusy]=useState(false),[withoutModel,setWithoutModel]=useState(false),[persona,setPersona]=useState<Persona>();
  const [notifications,setNotifications]=useState<z.infer<typeof notificationSchema>[]>([]),[history,setHistory]=useState(false);
  const persona=usePersona();
  const tour= tourSteps[Math.min(experience.settings.tour.step,tourSteps.length-1)]!;
  useEffect(()=>{
    if(!tourOpen)return;
    onNavigate(tour.page);
    const element=document.getElementById(tour.target);element?.classList.add('tour-highlight');
    return()=>element?.classList.remove('tour-highlight');
  },[tourOpen,tour.page,tour.target,onNavigate]);
  useEffect(()=>{
    if(!notificationsOpen)return;let alive=true;
    void client.request('/notifications',z.array(notificationSchema)).then(result=>{if(!alive)return;if(result.ok)setNotifications(result.value);else setError(result.error.message);});
    return()=>{alive=false;};
  },[notificationsOpen]);
  async function save(settings:UiExperience['settings']){
    setBusy(true);setError('');const result=await client.request('/experience',uiExperienceSchema,'PUT',{settings,expectedVersion:experience.version});setBusy(false);
    if(result.ok){onChange(result.value);return true;}setError(result.error.message);return false;
  }
  async function setup(next:number){
    if(!await save({...experience.settings,persona:persona??experience.settings.persona,onboarding:{step:next,completed:next===3}}))return;
    setPersona(undefined);if(next===3)setSetupOpen(false);
  }
  async function step(next:number){
    if(await save({...experience.settings,tour:{step:next,completed:next===4}}))if(next===4)setTourOpen(false);
  }
  async function notification(action:'read'|'dismiss'|'restore',id?:string){
    const result=await client.request('/notifications',z.array(notificationSchema),'PATCH',{action,id});if(result.ok)setNotifications(result.value);else setError(result.error.message);
  }
  return <>
    {showSetup&&!experience.settings.onboarding.completed&&<section className="getting-started" aria-label="Getting started"><div className="getting-started-copy"><strong>Make this workspace yours</strong><p>Record customer work now. Add a model and trusted sources when you need them.</p><ol>{[
      {label:'Server and role',done:experience.settings.onboarding.step>0},
      {label:'Model (optional)',done:experience.settings.onboarding.step>1||state.providers.length>0},
      {label:'Sources and approvals',done:experience.settings.onboarding.step>2},
    ].map(({label,done})=><li key={label}>{done?<CheckCircle2 size={15} aria-hidden="true"/>:<Circle size={15} aria-hidden="true"/>}{label}<span className="sr-only">{done?'reviewed':'not yet reviewed'}</span></li>)}</ol>{error&&!setupOpen&&<p role="alert" className="form-error">{error}</p>}</div><button type="button" className="button secondary" onClick={()=>setSetupOpen(true)}>Continue guided setup</button><button type="button" className="icon-button" disabled={busy} aria-label="Dismiss setup" title="Skip remaining setup" onClick={()=>{void setup(3);}}><X size={16} aria-hidden="true"/></button></section>}
    {setupOpen&&<Modal title="Guided workspace setup" onClose={()=>{setPersona(undefined);setSetupOpen(false);}} busy={busy}><div className="form-stack"><p role="status">Step {Math.min(experience.settings.onboarding.step+1,3)} of 3</p>{error&&<p role="alert" className="form-error">{error}</p>}
      {experience.settings.onboarding.step===0&&<><h3>Confirm the shared server and your role</h3><p>{state.workspaceName} / {state.user.displayName} / {state.role}</p><PersonaPicker legend="How do you work with customers?" value={persona??experience.settings.persona} disabled={busy} onChange={setPersona}/><p>Career evidence, credentials and personal work remain owner-private.</p></>}
      {experience.settings.onboarding.step===1&&<><h3>Choose a model provider</h3><p>{state.providers.length} saved provider configurations. Choose a supported API or local compatible endpoint in Settings.</p><button type="button" className="button secondary" onClick={()=>{setSetupOpen(false);onNavigate('settings');}}>Configure a model in Settings</button><label className="check-label"><input type="checkbox" checked={withoutModel} onChange={event=>setWithoutModel(event.target.checked)}/>Continue without a model for recorded-work features</label></>}
      {experience.settings.onboarding.step>=2&&<><h3>Review optional sources and confirmations</h3><p>{state.connectors.length} source configurations. Connecting a source does not grant blanket tool access or authorize external writes.</p><button type="button" className="button secondary" onClick={()=>{setSetupOpen(false);onNavigate('settings');}}>Configure sources in Settings</button></>}
      <footer className="modal-footer"><button type="button" className="button secondary" disabled={busy||experience.settings.onboarding.step===0} onClick={()=>{void setup(Math.max(0,experience.settings.onboarding.step-1));}}>Previous setup step</button><button type="button" className="text-button" disabled={busy} onClick={()=>{void setup(3);}}>Skip remaining setup</button><button type="button" className="button" disabled={busy||experience.settings.onboarding.step===1&&!state.providers.length&&!withoutModel} onClick={()=>{void setup(Math.min(3,experience.settings.onboarding.step+1));}}>{experience.settings.onboarding.step>=2?'Finish setup':'Next setup step'}</button></footer>
    </div></Modal>}
    {tourOpen&&<Modal title={tour.title} onClose={()=>setTourOpen(false)} busy={busy}><div className="form-stack"><p role="status">Tour step {Math.min(experience.settings.tour.step+1,4)} of 4</p><p>{tour.text}</p><p className="help">Highlighted target: {tour.target}. This walkthrough reads no external sources and adds no sample records.</p>{error&&<p role="alert" className="form-error">{error}</p>}<footer className="modal-footer"><button type="button" className="button secondary" disabled={busy||experience.settings.tour.step===0} onClick={()=>{void step(Math.max(0,experience.settings.tour.step-1));}}>Previous tour step</button><button type="button" className="text-button" disabled={busy} onClick={()=>setTourOpen(false)}>Exit tour</button><button type="button" className="button" disabled={busy} onClick={()=>{void step(Math.min(4,experience.settings.tour.step+1));}}>{experience.settings.tour.step>=3?'Finish tour':'Next tour step'}</button></footer></div></Modal>}
    {notificationsOpen&&<Modal title="Persistent notification center" onClose={()=>setNotificationsOpen(false)} wide><div className="form-stack">{error&&<p role="alert" className="form-error">{error}</p>}<div className="row-actions"><button type="button" className="button secondary" onClick={()=>{void notification('read');}}>Mark all read</button><label className="check-label"><input type="checkbox" checked={history} onChange={event=>setHistory(event.target.checked)}/>Include dismissed history</label><button type="button" className="text-button" onClick={()=>client.download('notification-history.json',JSON.stringify(notifications,null,2),'application/json')}>Export private error history</button></div><p className="help">Most recent 200 grouped notifications. Dismissing a toast does not delete durable history.</p>
      {notifications.filter(row=>history||!row.dismissed).map(row=><article className="panel panel-padding" key={row.id}><strong>{row.code} / {row.count} occurrence{row.count===1?'':'s'} / {row.read?'Read':'Unread'}</strong><p>{row.message}</p><p className="help">{row.updatedAt}{row.requestId?` / Request ${row.requestId}`:''}</p><div className="row-actions">{row.view&&<button type="button" className="button secondary" onClick={()=>{setNotificationsOpen(false);onNavigate(row.view!);}}>Open {persona.label(row.view)}</button>}<button type="button" className="text-button" onClick={()=>{void notification(row.dismissed?'restore':'dismiss',row.id);}}>{row.dismissed?'Restore notification':'Dismiss notification'}</button></div></article>)}
      {!notifications.length&&<p>No saved notifications.</p>}
    </div></Modal>}
  </>;
}
