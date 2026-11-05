import {useState,type FormEvent} from 'react';
import type {AppState} from '@ofe/contracts';
import {
  companyConfigurationBodySchema,companyProfileSchema,emptyCompanyConfiguration,offeringSchema,offeringPlanSchema,
  type CompanyConfiguration,type CompanyConfigurationState,type Offering,type OfferingPlan,type Pricing,
} from '@ofe/contracts/domain';
import {appStateSchema} from '@ofe/contracts/runtime';
import {client} from '../api';
import {Modal} from './Modal';
import {CompanyTopics} from './CompanyTopics';
import {PricingFields,PricingSummary} from './CommercialPricing';

type Editing={base:CompanyConfigurationState}&(
  {kind:'profile'}|{kind:'offering';offering?:Offering}|{kind:'plan';offeringId:string;plan?:OfferingPlan}
);
const lines=(value:FormDataEntryValue|null)=>String(value??'').split('\n').map(line=>line.trim()).filter(Boolean);
const text=(form:FormData,key:string)=>String(form.get(key)??'');
function EditorFooter({busy,onClose,label}:{busy:boolean;onClose():void;label:string}){
  return<footer className="modal-footer"><button type="button" className="button secondary" disabled={busy} onClick={onClose}>Cancel</button><button type="submit" className="button" disabled={busy}>{busy?'Saving...':label}</button></footer>;
}
function PlanForm({initial,busy,error,onClose,onSave}:{initial?:OfferingPlan;busy:boolean;error:string;onClose():void;onSave(plan:OfferingPlan):Promise<void>}){
  const [pricing,setPricing]=useState<Pricing>(initial?.pricing??{model:'unspecified',notes:''});
  const [limits,setLimits]=useState<OfferingPlan['limits']>(initial?.limits??[]),[addOns,setAddOns]=useState<OfferingPlan['addOns']>(initial?.addOns??[]);
  const [validation,setValidation]=useState('');
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();const form=new FormData(event.currentTarget);
    const parsed=offeringPlanSchema.safeParse({
      id:initial?.id??crypto.randomUUID(),name:text(form,'name'),description:text(form,'description'),features:lines(form.get('features')),
      limits,addOns,pricing,custom:form.get('custom')==='on',archived:form.get('archived')==='on',
    });
    if(!parsed.success){setValidation(parsed.error.issues.map(issue=>`${issue.path.join('.')}: ${issue.message}`).join(' '));return;}
    setValidation('');await onSave(parsed.data);
  }
  function updateLimit(id:string,changes:Partial<OfferingPlan['limits'][number]>){setLimits(current=>current.map(row=>row.id===id?{...row,...changes}:row));}
  function updateAddOn(id:string,changes:Partial<OfferingPlan['addOns'][number]>){setAddOns(current=>current.map(row=>row.id===id?{...row,...changes}:row));}
  return<form className="form-stack" onSubmit={event=>{void submit(event);}}>
    {(validation||error)&&<p role="alert" className="form-error">{validation||error}</p>}
    <fieldset className="company-editor-fields" disabled={busy}><legend className="sr-only">Plan details</legend><div className="form-stack">
      <label>Plan name<input name="name" required maxLength={200} defaultValue={initial?.name}/></label>
      <label>Plan description<textarea name="description" rows={3} maxLength={4000} defaultValue={initial?.description}/></label>
      <label>Included features (one per line)<textarea name="features" rows={3} defaultValue={initial?.features.join('\n')}/><span className="help">Up to 50 features, 500 characters each.</span></label>
      <div className="form-row"><label className="check-label"><input name="custom" type="checkbox" defaultChecked={initial?.custom}/>Custom / negotiated plan</label><label className="check-label"><input name="archived" type="checkbox" defaultChecked={initial?.archived}/>Archived plan (excluded from new assisted context)</label></div>
      <PricingFields label="Plan" value={pricing} onChange={setPricing}/>
      <fieldset className="commercial-fields"><legend>Included limits</legend><div className="form-stack">
        {limits.map((limit,index)=><div className="commercial-component form-stack" key={limit.id}>
          <label>Limit {index+1} name<input required maxLength={200} value={limit.name} onChange={event=>updateLimit(limit.id,{name:event.target.value})}/></label>
          <div className="form-row"><label>Limit {index+1} quantity<input inputMode="decimal" maxLength={28} disabled={limit.unlimited} value={limit.quantity??''} onChange={event=>updateLimit(limit.id,{quantity:event.target.value||undefined})}/></label><label>Limit {index+1} unit<input maxLength={200} value={limit.unit} onChange={event=>updateLimit(limit.id,{unit:event.target.value})}/></label></div>
          <label className="check-label"><input type="checkbox" checked={limit.unlimited} onChange={event=>updateLimit(limit.id,{unlimited:event.target.checked,quantity:undefined})}/>Limit {index+1} explicitly unlimited</label>
          <label>Limit {index+1} notes<textarea rows={2} maxLength={1000} value={limit.notes} onChange={event=>updateLimit(limit.id,{notes:event.target.value})}/></label>
          <button type="button" className="text-button" onClick={()=>setLimits(current=>current.filter(row=>row.id!==limit.id))}>Remove limit {index+1}</button>
        </div>)}
        <p className="help">Blank quantities are unknown. Unlimited must be recorded explicitly.</p>
        <button type="button" className="button secondary" disabled={limits.length>=30} onClick={()=>setLimits(current=>[...current,{id:crypto.randomUUID(),name:'',unit:'',unlimited:false,notes:''}])}>Add included limit</button>
      </div></fieldset>
      <fieldset className="commercial-fields"><legend>Optional add-ons</legend><div className="form-stack">
        {addOns.map((extra,index)=><fieldset className="commercial-fields" key={extra.id}><legend>Add-on {index+1}</legend><div className="form-stack">
          <label>Add-on {index+1} name<input required maxLength={200} value={extra.name} onChange={event=>updateAddOn(extra.id,{name:event.target.value})}/></label>
          <label>Add-on {index+1} description<textarea rows={2} maxLength={4000} value={extra.description} onChange={event=>updateAddOn(extra.id,{description:event.target.value})}/></label>
          <PricingFields label={`Add-on ${index+1}`} value={extra.pricing} onChange={pricing=>updateAddOn(extra.id,{pricing})}/>
          <button type="button" className="text-button" onClick={()=>setAddOns(current=>current.filter(row=>row.id!==extra.id))}>Remove add-on {index+1}</button>
        </div></fieldset>)}
        <button type="button" className="button secondary" disabled={addOns.length>=20} onClick={()=>setAddOns(current=>[...current,{id:crypto.randomUUID(),name:'',description:'',pricing:{model:'unspecified',notes:''}}])}>Add optional add-on</button>
      </div></fieldset>
    </div></fieldset>
    <EditorFooter busy={busy} onClose={onClose} label="Save plan"/>
  </form>;
}
export default function CompanySettings({state,onChange}:{state:AppState;onChange(state:AppState):void}){
  const saved=state.company??emptyCompanyConfiguration(),canManage=state.role==='owner'||state.role==='admin';
  const [editing,setEditing]=useState<Editing>(),[busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('');
  const close=()=>setEditing(undefined);
  function open(editor:Editing){setError('');setEditing(editor);}
  async function save(configuration:CompanyConfiguration,expectedVersion:number){
    const parsed=companyConfigurationBodySchema.safeParse(configuration);
    if(!parsed.success){setError(parsed.error.issues.map(issue=>`${issue.path.join('.')}: ${issue.message}`).join(' '));return;}
    setBusy(true);setError('');setMessage('');
    const result=await client.request('/company-configuration',appStateSchema,'PUT',{expectedVersion,configuration:parsed.data});setBusy(false);
    if(result.ok){onChange(result.value);setEditing(undefined);setMessage('Company configuration saved. New assisted work will use these facts.');}else setError(result.error.message);
  }
  async function reload(){
    setBusy(true);setError('');const result=await client.load();setBusy(false);
    if(result.ok){onChange(result.value);setMessage('Saved company configuration reloaded.');}else setError(result.error.message);
  }
  async function profileSubmit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();if(editing?.kind!=='profile')return;const form=new FormData(event.currentTarget);
    const parsed=companyProfileSchema.safeParse({name:text(form,'name'),description:text(form,'description'),positioning:text(form,'positioning')});
    if(!parsed.success){setError(parsed.error.issues.map(issue=>issue.message).join(' '));return;}
    await save({...editing.base.configuration,profile:parsed.data},editing.base.version);
  }
  async function offeringSubmit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();if(editing?.kind!=='offering')return;const form=new FormData(event.currentTarget);
    const parsed=offeringSchema.safeParse({
      id:editing.offering?.id??crypto.randomUUID(),name:text(form,'name'),kind:text(form,'kind'),description:text(form,'description'),
      capabilities:lines(form.get('capabilities')),documentationUrls:lines(form.get('documentationUrls')),plans:editing.offering?.plans??[],archived:form.get('archived')==='on',
    });
    if(!parsed.success){setError(parsed.error.issues.map(issue=>`${issue.path.join('.')}: ${issue.message}`).join(' '));return;}
    const offerings=editing.base.configuration.offerings;
    await save({...editing.base.configuration,offerings:editing.offering?offerings.map(row=>row.id===parsed.data.id?parsed.data:row):[...offerings,parsed.data]},editing.base.version);
  }
  async function savePlan(plan:OfferingPlan){
    if(editing?.kind!=='plan')return;const editor=editing;
    const offerings=editor.base.configuration.offerings.map(offering=>offering.id===editor.offeringId?{...offering,plans:editor.plan?offering.plans.map(row=>row.id===plan.id?plan:row):[...offering.plans,plan]}:offering);
    await save({...editor.base.configuration,offerings},editor.base.version);
  }
  return<div className="settings-stack">
    <section className="panel" aria-labelledby="company-profile-heading">
      <div className="panel-heading company-heading"><div><span className="eyebrow">Adopting company / workspace-shared</span><h3 id="company-profile-heading">Company context and offerings</h3></div><div className="row-actions"><button type="button" className="button secondary" disabled={busy||Boolean(editing)} onClick={()=>{void reload();}}>Reload configuration</button><button type="button" className="button secondary" disabled={!canManage||busy} onClick={()=>open({kind:'profile',base:saved})}>Edit company context</button></div></div>
      <div className="panel-padding form-stack">
        <p className="help">Describe your own company and what you sell, not a customer account. Saved facts ground work Chat, call prep and follow-up drafts. No billing, quotes or external requests are executed.</p>
        {!canManage&&<p className="help">Only workspace owners and admins can manage company context, offerings and call topics. Members can read and use this shared knowledge.</p>}
        {message&&<p role="status">{message}</p>}{error&&!editing&&<p role="alert" className="form-error">{error}</p>}
        <h4>{saved.configuration.profile.name||'Company name not configured'}</h4>
        <p className="note-text">{saved.configuration.profile.description||'Company description not specified.'}</p>
        <p className="help">Positioning: {saved.configuration.profile.positioning||'Not specified.'}</p>
      </div>
    </section>
    <CompanyTopics state={state} onChange={onChange}/>
    <section className="panel" aria-labelledby="company-offerings-heading">
      <div className="panel-heading company-heading"><div><h3 id="company-offerings-heading">Products, services and plans</h3><p className="help">Keep licensed units, base fees and consumption charges distinct. Blank prices remain unknown.</p></div><button type="button" className="button" disabled={!canManage||busy||saved.configuration.offerings.length>=50} onClick={()=>open({kind:'offering',base:saved})}>Add offering</button></div>
      <div className="settings-content">
        {!saved.configuration.offerings.length&&<p className="settings-empty">No offerings configured. Add a product or service, then define its plans and commercial terms.</p>}
        {saved.configuration.offerings.map(offering=><article className="company-offering form-stack" key={offering.id}>
          <div className="section-tools"><div><span className="eyebrow">{offering.kind}{offering.archived?' / archived':''}</span><h4>{offering.name}</h4></div><div className="row-actions"><button type="button" className="text-button" disabled={!canManage||busy} aria-label={`Edit offering ${offering.name}`} onClick={()=>open({kind:'offering',base:saved,offering})}>Edit offering</button><button type="button" className="button secondary" disabled={!canManage||busy||offering.plans.length>=50} aria-label={`Add plan to ${offering.name}`} onClick={()=>open({kind:'plan',base:saved,offeringId:offering.id})}>Add plan</button></div></div>
          <p className="note-text">{offering.description||'Description not specified.'}</p>
          {offering.capabilities.length>0&&<div><h5>Capabilities</h5><ul>{offering.capabilities.map((capability,index)=><li key={index}>{capability}</li>)}</ul></div>}
          {offering.documentationUrls.length>0&&<div className="row-actions">{offering.documentationUrls.map((url,index)=><a key={index} href={url} target="_blank" rel="noreferrer">Documentation {index+1}</a>)}</div>}
          {!offering.plans.length&&<p className="help">No plans defined. Commercial terms are unknown.</p>}
          {offering.plans.map(plan=><section className="company-plan form-stack" key={plan.id} aria-label={`${offering.name} / ${plan.name}`}>
            <div className="section-tools"><h5>{plan.name}{plan.custom?' / custom plan':''}{plan.archived?' / archived':''}</h5><button type="button" className="text-button" disabled={!canManage||busy} aria-label={`Edit plan ${plan.name} for ${offering.name}`} onClick={()=>open({kind:'plan',base:saved,offeringId:offering.id,plan})}>Edit plan</button></div>
            {plan.description&&<p>{plan.description}</p>}
            <PricingSummary value={plan.pricing}/>
            {plan.features.length>0&&<div><h5>Included features</h5><ul>{plan.features.map((feature,index)=><li key={index}>{feature}</li>)}</ul></div>}
            {plan.limits.length>0&&<div><h5>Included limits</h5><ul>{plan.limits.map(limit=><li key={limit.id}>{limit.name}: {limit.unlimited?'Explicitly unlimited':limit.quantity??'Unknown quantity'} {limit.unit}{limit.notes?` / ${limit.notes}`:''}</li>)}</ul></div>}
            {plan.addOns.map(extra=><div className="commercial-component form-stack" key={extra.id}><h5>Optional add-on: {extra.name}</h5>{extra.description&&<p>{extra.description}</p>}<PricingSummary value={extra.pricing}/></div>)}
          </section>)}
        </article>)}
      </div>
    </section>
    {editing?.kind==='profile'&&<Modal title="Edit company context" onClose={close} busy={busy}><form className="form-stack" onSubmit={event=>{void profileSubmit(event);}}>
      {error&&<p role="alert" className="form-error">{error}</p>}<label>Company name<input name="name" maxLength={200} defaultValue={editing.base.configuration.profile.name} disabled={busy}/></label>
      <label>Company description<textarea name="description" rows={4} maxLength={4000} defaultValue={editing.base.configuration.profile.description} disabled={busy}/></label>
      <label>Company positioning<textarea name="positioning" rows={3} maxLength={4000} defaultValue={editing.base.configuration.profile.positioning} disabled={busy}/></label>
      <EditorFooter busy={busy} onClose={close} label="Save company context"/>
    </form></Modal>}
    {editing?.kind==='offering'&&<Modal title={editing.offering?'Edit offering':'Add offering'} onClose={close} busy={busy} wide><form className="form-stack" onSubmit={event=>{void offeringSubmit(event);}}>
      {error&&<p role="alert" className="form-error">{error}</p>}
      <label>Offering name<input name="name" required maxLength={200} defaultValue={editing.offering?.name} disabled={busy}/></label>
      <label>Offering type<select name="kind" defaultValue={editing.offering?.kind??'product'} disabled={busy}><option value="product">Product</option><option value="service">Service</option></select></label>
      <label>Offering description<textarea name="description" rows={3} maxLength={4000} defaultValue={editing.offering?.description} disabled={busy}/></label>
      <label>Capabilities (one per line)<textarea name="capabilities" rows={3} defaultValue={editing.offering?.capabilities.join('\n')} disabled={busy}/><span className="help">Up to 50 capabilities, 500 characters each.</span></label>
      <label>Documentation links (one per line)<textarea name="documentationUrls" rows={3} defaultValue={editing.offering?.documentationUrls.join('\n')} disabled={busy}/><span className="help">Up to 20 HTTP(S) links without embedded credentials. Saving never fetches these links.</span></label>
      <label className="check-label"><input type="checkbox" name="archived" defaultChecked={editing.offering?.archived} disabled={busy}/>Archived offering (excluded from new assisted context)</label>
      <EditorFooter busy={busy} onClose={close} label="Save offering"/>
    </form></Modal>}
    {editing?.kind==='plan'&&<Modal title={editing.plan?'Edit plan':'Add plan'} onClose={close} busy={busy} wide><PlanForm initial={editing.plan} busy={busy} error={error} onClose={close} onSave={savePlan}/></Modal>}
  </div>;
}
