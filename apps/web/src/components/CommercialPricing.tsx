import {z} from 'zod';
import {licenseChargeSchema,usageMeterSchema,type CommercialPrice,type Pricing} from '@ofe/contracts/domain';

type License=z.infer<typeof licenseChargeSchema>;
type Meter=z.infer<typeof usageMeterSchema>;
const unknown={status:'unknown'} as const;
const emptyLicense=():License=>({basis:'fixed',unit:'',billingPeriod:'',price:unknown});
const emptyMeter=():Meter=>({id:crypto.randomUUID(),name:'',unit:'',billingPeriod:'',price:unknown,overage:unknown,notes:''});
export function priceText(price:CommercialPrice){
  return price.status==='known'?`${price.currency} ${price.amount}`:price.status==='negotiated'?'Negotiated; amount unknown':'Price unknown';
}
function PriceFields({label,value,onChange}:{label:string;value:CommercialPrice;onChange(value:CommercialPrice):void}){
  return<div className="form-stack">
    <label>{label} price status<select value={value.status} onChange={event=>{
      const status=z.enum(['known','unknown','negotiated']).parse(event.target.value);
      onChange(status==='known'?{status,amount:'',currency:''}:{status});
    }}><option value="unknown">Unknown / not specified</option><option value="negotiated">Custom / negotiated amount</option><option value="known">Known amount</option></select></label>
    {value.status==='known'&&<div className="form-row">
      <label>{label} amount<input required inputMode="decimal" maxLength={28} value={value.amount} onChange={event=>onChange({...value,amount:event.target.value})}/><span className="help">Exact decimal rate, including sub-cent rates. Enter 0 only for an explicitly zero charge.</span></label>
      <label>{label} currency<input required pattern="[A-Z]{3}" minLength={3} maxLength={3} value={value.currency} onChange={event=>onChange({...value,currency:event.target.value.toUpperCase()})}/><span className="help">Three-letter currency code. No conversion or totals are calculated.</span></label>
    </div>}
  </div>;
}
export function PricingFields({label,value,onChange}:{label:string;value:Pricing;onChange(value:Pricing):void}){
  const license=value.model==='license'||value.model==='hybrid'?value.license:undefined;
  const meters=value.model==='metered'||value.model==='hybrid'?value.meters:undefined;
  function modelChange(model:string){
    switch(model){
      case 'license':onChange({model,license:license??emptyLicense(),notes:value.notes});break;
      case 'metered':onChange({model,meters:meters??[emptyMeter()],notes:value.notes});break;
      case 'hybrid':onChange({model,license:license??emptyLicense(),meters:meters??[emptyMeter()],notes:value.notes});break;
      case 'unspecified':onChange({model,notes:value.notes});break;
      default:throw new Error('Unsupported pricing model.');
    }
  }
  function updateLicense(license:License){if(value.model==='license'||value.model==='hybrid')onChange({...value,license});}
  function updateMeters(meters:Meter[]){if(value.model==='metered'||value.model==='hybrid')onChange({...value,meters});}
  function updateMeter(id:string,changes:Partial<Meter>){updateMeters((meters??[]).map(meter=>meter.id===id?{...meter,...changes}:meter));}
  return<fieldset className="commercial-fields"><legend>{label} commercial terms</legend><div className="form-stack">
    <label>{label} pricing model<select value={value.model} onChange={event=>modelChange(event.target.value)}>
      <option value="unspecified">Unspecified / custom terms</option><option value="license">License only</option><option value="metered">Metered consumption only</option><option value="hybrid">Hybrid: license plus consumption</option>
    </select></label>
    <p className="help">Changing the model removes terms that do not apply. Unknown prices are never treated as free.</p>
    <div className="commercial-grid">
      {license&&<fieldset className="commercial-fields"><legend>License / base charge</legend><div className="form-stack">
        <label>{label} license basis<select value={license.basis} onChange={event=>updateLicense({...license,basis:z.enum(['fixed','per-unit']).parse(event.target.value),unit:event.target.value==='fixed'?'':license.unit})}><option value="fixed">Fixed license / subscription</option><option value="per-unit">Per seat / licensed unit</option></select></label>
        {license.basis==='per-unit'&&<label>{label} licensed unit<input required maxLength={200} value={license.unit} onChange={event=>updateLicense({...license,unit:event.target.value})} placeholder="For example, seat"/></label>}
        <label>{label} license billing period<input maxLength={200} value={license.billingPeriod} onChange={event=>updateLicense({...license,billingPeriod:event.target.value})} placeholder="Month, year, one-time, or leave unknown"/></label>
        <PriceFields label={`${label} license`} value={license.price} onChange={price=>updateLicense({...license,price})}/>
      </div></fieldset>}
      {meters&&<div className="form-stack">{meters.map((meter,index)=><fieldset className="commercial-fields" key={meter.id}><legend>Consumption meter {index+1}</legend><div className="form-stack">
        <label>{label} meter {index+1} name<input required maxLength={200} value={meter.name} onChange={event=>updateMeter(meter.id,{name:event.target.value})}/></label>
        <label>{label} meter {index+1} usage unit<input required maxLength={200} value={meter.unit} onChange={event=>updateMeter(meter.id,{unit:event.target.value})} placeholder="For example, request or GB"/></label>
        <label>{label} meter {index+1} billing period<input maxLength={200} value={meter.billingPeriod} onChange={event=>updateMeter(meter.id,{billingPeriod:event.target.value})} placeholder="Leave blank if unspecified"/></label>
        <PriceFields label={`${label} meter ${index+1} rate`} value={meter.price} onChange={price=>updateMeter(meter.id,{price})}/>
        <label>{label} meter {index+1} included allowance<input inputMode="decimal" maxLength={28} value={meter.includedAllowance??''} onChange={event=>updateMeter(meter.id,{includedAllowance:event.target.value||undefined})}/><span className="help">In the usage unit and stated billing period. Blank means unknown, not zero or unlimited.</span></label>
        <PriceFields label={`${label} meter ${index+1} overage`} value={meter.overage} onChange={overage=>updateMeter(meter.id,{overage})}/>
        <label>{label} meter {index+1} notes<textarea maxLength={4000} rows={2} value={meter.notes} onChange={event=>updateMeter(meter.id,{notes:event.target.value})}/></label>
        <button type="button" className="text-button" disabled={meters.length===1} onClick={()=>updateMeters(meters.filter(row=>row.id!==meter.id))}>Remove meter {index+1}</button>
      </div></fieldset>)}<button type="button" className="button secondary" disabled={meters.length>=20} onClick={()=>updateMeters([...meters,emptyMeter()])}>Add {label.toLowerCase()} usage meter</button></div>}
    </div>
    <label>{label} pricing notes<textarea rows={3} maxLength={4000} value={value.notes} onChange={event=>onChange({...value,notes:event.target.value})}/><span className="help">Capture negotiated terms or complex pricing notes. These are reference facts, not billing or quote calculations.</span></label>
  </div></fieldset>;
}
export function PricingSummary({value}:{value:Pricing}){
  return<div className="form-stack">
    <p className="tag">{value.model==='license'?'License only':value.model==='metered'?'Metered only':value.model==='hybrid'?'Hybrid: license + consumption':'Pricing model unspecified'}</p>
    <div className="commercial-grid">
      {(value.model==='license'||value.model==='hybrid')&&<section className="commercial-component"><h5>License / base charge</h5><p className="commercial-rate">{priceText(value.license.price)}</p><p>{value.license.basis==='per-unit'?`Per licensed ${value.license.unit}`:'Fixed license / subscription'}</p><p className="help">Billing period: {value.license.billingPeriod||'Unknown'}</p></section>}
      {(value.model==='metered'||value.model==='hybrid')&&value.meters.map(meter=><section className="commercial-component" key={meter.id}><h5>Consumption: {meter.name}</h5><p className="commercial-rate">{priceText(meter.price)} / {meter.unit}</p><p>Included allowance: {meter.includedAllowance??'Unknown'} {meter.unit}</p><p>Overage: {priceText(meter.overage)} / {meter.unit}</p><p className="help">Billing period: {meter.billingPeriod||'Unknown'}</p>{meter.notes&&<p className="help">{meter.notes}</p>}</section>)}
    </div>
    {value.notes&&<p className="help">{value.notes}</p>}
  </div>;
}
