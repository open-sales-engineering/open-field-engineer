import {useState,type FormEvent} from 'react';
import {z} from 'zod';
import {catalogFields} from '@ofe/contracts/domain';
import type {CatalogRecord} from '@ofe/contracts';
import {appStateSchema} from '@ofe/contracts/runtime';
import type {AppState} from '@ofe/contracts';
import {client} from '../api';
import {Modal} from './Modal';
import {today} from '../lib';

type Kind=Exclude<CatalogRecord['kind'],'topic'>;
const kinds=['period','executive','territory','competitor','partner','status','stage','engagement-type'] as const;
const kindLabels:Record<Kind,string>={period:'Fiscal periods',executive:'Executive',territory:'Territory',competitor:'Competitor',partner:'Partner',status:'Status',stage:'Pipeline stages','engagement-type':'Engagement types'};
export function Catalog({state,onChange}:{state:AppState;onChange(state:AppState):void}){
  const [kind,setKind]=useState<Kind>('period');
  const [editing,setEditing]=useState<{record?:CatalogRecord}>();
  const [deleting,setDeleting]=useState<CatalogRecord>();
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const canWrite=state.role!=='viewer';
  async function save(event:FormEvent<HTMLFormElement>){
    event.preventDefault();const form=new FormData(event.currentTarget);const text=(name:string)=>String(form.get(name)??'');
    let data:Record<string,unknown>;
    if(kind==='period'){
      const body={label:text('name'),start:text('start'),carryForward:form.get('carryForward')==='on'};
      setBusy(true);setError('');const result=await client.request('/catalog/fiscal-years',appStateSchema,'POST',body);
      setBusy(false);if(result.ok){onChange(result.value);setEditing(undefined);}else setError(result.error.message);return;
    }
    if(kind==='executive')data={name:text('name'),email:text('email'),territoryId:text('territoryId')||undefined,active:form.get('active')==='on'};
    else if(kind==='competitor')data={name:text('name'),category:text('category'),tier:text('tier')?Number(text('tier')):undefined,aliases:text('aliases').split('\n').map(value=>value.trim()).filter(Boolean)};
    else if(kind==='partner')data={name:text('name'),website:text('website')};
    else if(kind==='status')data={name:text('name'),semanticStatus:text('semanticStatus')};
    else if(kind==='stage')data={name:text('name'),outcome:text('outcome')};
    else data={name:text('name')};
    const parsed=catalogFields[kind].safeParse(data);
    if(!parsed.success){setError(parsed.error.issues.map((issue)=>issue.message).join(' '));return;}
    setBusy(true);setError('');
    const result=await client.request('/catalog/records',appStateSchema,'POST',{id:editing?.record?.id,kind,data:parsed.data,expectedVersion:editing?.record?.version});
    setBusy(false);if(result.ok){onChange(result.value);setEditing(undefined);}else setError(result.error.message);
  }
  async function remove(){
    if(!deleting)return;setBusy(true);
    const result=await client.request(`/catalog/records/${deleting.id}`,appStateSchema,'DELETE',{expectedVersion:deleting.version});
    setBusy(false);if(result.ok){onChange(result.value);setDeleting(undefined);}else setError(result.error.message);
  }
  const data=editing?.record?.data;
  const value=(key:string)=>typeof data?.[key]==='string'?String(data[key]):'';
  return<section className="panel"><div className="panel-heading"><div><span className="eyebrow">Workspace-wide account metadata</span><h3>Customer catalogs and fiscal periods</h3></div><div className="inline"><label><span className="sr-only">Catalog type</span><select value={kind} onChange={(event)=>setKind(z.enum(kinds).parse(event.target.value))}>{kinds.map((value)=><option key={value} value={value}>{kindLabels[value]}</option>)}</select></label><button className="button secondary" type="button" disabled={!canWrite} onClick={()=>{setError('');setEditing({});}}>{kind==='period'?'Add fiscal year':'Add catalog item'}</button></div></div>
    <div className="settings-content">{error&&!editing&&!deleting&&<p role="alert" className="form-error">{error}</p>}
      {state.catalog.filter((row)=>row.kind===kind).map((row)=><div className="career-row" key={row.id}><div><strong>{String(row.data.name??row.data.label)}</strong>{row.kind==='period'&&<small> {String(row.data.type)} / {String(row.data.start)} to {String(row.data.end)}</small>}</div>{kind!=='period'&&<div className="inline"><button className="text-button" type="button" disabled={!canWrite} onClick={()=>setEditing({record:row})}>Edit</button><button className="text-button" type="button" disabled={!canWrite} onClick={()=>setDeleting(row)}>Delete</button></div>}</div>)}
      {!state.catalog.some((row)=>row.kind===kind)&&<p className="settings-empty">No entries in this catalog. Values are configurable and start without vendor-specific defaults.</p>}
    </div>
    {editing&&<Modal title={kind==='period'?'Create fiscal year':`${editing.record?'Edit':'Add'} ${kindLabels[kind].toLowerCase()}`} onClose={()=>setEditing(undefined)} busy={busy}><form className="form-stack" onSubmit={(event)=>{void save(event);}}>
      {error&&<p className="form-error" role="alert">{error}</p>}
      <label>{kind==='period'?'Fiscal year label':'Name'}<input name="name" required maxLength={200} defaultValue={value('name')}/></label>
      {kind==='period'&&<><label>Fiscal year starts<input name="start" type="date" required defaultValue={`${today().slice(0,4)}-01-01`}/></label><label className="check-label"><input type="checkbox" name="carryForward"/>Carry active accounts into this year's half while preserving history</label><p className="help">Creates the complete year, both halves and four quarters. Starts on the first day of a month; overlapping years are rejected.</p></>}
      {kind==='executive'&&<><label>Email<input name="email" type="email" defaultValue={value('email')}/></label><label>Territory<select name="territoryId" defaultValue={value('territoryId')}><option value="">No territory</option>{state.catalog.filter((row)=>row.kind==='territory').map((row)=><option key={row.id} value={row.id}>{String(row.data.name)}</option>)}</select></label><label className="check-label"><input type="checkbox" name="active" defaultChecked={data?.active!==false}/>Active executive</label></>}
      {kind==='competitor'&&<><label>Category<input name="category" maxLength={100} defaultValue={value('category')}/></label><label>Tier (optional)<input type="number" name="tier" min={1} max={10} defaultValue={typeof data?.tier==='number'?data.tier:''}/></label></>}
      {kind==='competitor'&&<label>Exact matching aliases (one per line)<textarea name="aliases" rows={3} defaultValue={Array.isArray(data?.aliases)?data.aliases.join('\n'):''}/></label>}
      {kind==='status'&&<label>Lifecycle meaning<select name="semanticStatus" defaultValue={value('semanticStatus')||'draft'}>{catalogFields.status.shape.semanticStatus.options.map(status=><option key={status}>{status}</option>)}</select><span className="help">The custom name is displayed while rollover and reporting retain this neutral lifecycle meaning.</span></label>}
      {kind==='stage'&&<label>Outcome<select name="outcome" defaultValue={value('outcome')||'open'}>{catalogFields.stage.shape.outcome.options.map(outcome=><option key={outcome}>{outcome}</option>)}</select><span className="help">Your stage names replace the built-in pipeline columns, in the order you add them. Reporting only needs to know whether a stage is open, won or lost.</span></label>}
      {kind==='engagement-type'&&<p className="help">Your engagement types replace the built-in list in the record editor. Existing records keep the type they already have.</p>}
      {kind==='partner'&&<label>Website<input type="url" name="website" defaultValue={value('website')}/></label>}
      <footer className="modal-footer"><button className="button secondary" type="button" onClick={()=>setEditing(undefined)} disabled={busy}>Cancel</button><button className="button" type="submit" disabled={busy}>{busy?'Saving...':'Save catalog'}</button></footer>
    </form></Modal>}
    {deleting&&<Modal title="Delete catalog item?" onClose={()=>setDeleting(undefined)} busy={busy}><div className="form-stack"><p>Referenced catalog items cannot be deleted. Remove the references from accounts, opportunities and engagements first.</p>{error&&<p className="form-error" role="alert">{error}</p>}<footer className="modal-footer"><button className="button secondary" type="button" onClick={()=>setDeleting(undefined)} disabled={busy}>Cancel</button><button className="button danger" type="button" disabled={busy} onClick={()=>{void remove();}}>Delete catalog item</button></footer></div></Modal>}
  </section>;
}
