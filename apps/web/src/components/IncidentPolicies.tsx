import {useEffect,useRef,useState,type FormEvent} from 'react';
import {z} from 'zod';
import type {AppState} from '@ofe/contracts';
import {generationCatalogSchema,incidentSourceSchema} from '@ofe/contracts/domain';
import {client} from '../api';
import {Modal} from './Modal';

type Source=z.infer<typeof incidentSourceSchema>;
export default function IncidentPolicies({state}:{state:AppState}){
  const [sources,setSources]=useState<Source[]>([]),[editing,setEditing]=useState<{source?:Source}>(),[removing,setRemoving]=useState<Source>(),[busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('');
  const active=useRef(true);
  useEffect(()=>{active.current=true;void client.request('/generation-sources',generationCatalogSchema).then(result=>{if(!active.current)return;if(result.ok)setSources(result.value.incidents);else setError(result.error.message);});return()=>{active.current=false;};},[]);
  async function save(event:FormEvent<HTMLFormElement>){
    event.preventDefault();const form=new FormData(event.currentTarget),source=editing?.source;
    setBusy(true);setError('');setMessage('');
    const result=await client.request('/incident-sources',z.array(incidentSourceSchema),'POST',{id:source?.id,expectedVersion:source?.version??0,connectorId:source?.connectorId??String(form.get('connector')),label:String(form.get('label')),componentIds:String(form.get('components')).split(',').map(value=>value.trim()).filter(Boolean),terms:String(form.get('terms')).split(',').map(value=>value.trim()).filter(Boolean),publicReadsConfirmed:form.get('confirmed')==='on'});
    if(!active.current)return;setBusy(false);if(result.ok){setSources(result.value);setEditing(undefined);setMessage('Public incident read policy saved. It gathers only in a separately selected drafting run.');}else setError(result.error.message);
  }
  async function remove(){
    if(!removing)return;setBusy(true);setError('');
    const result=await client.request(`/incident-sources/${removing.id}`,z.array(incidentSourceSchema),'DELETE',{incarnation:removing.incarnation,version:removing.version,confirmed:true});
    if(!active.current)return;setBusy(false);if(result.ok){setSources(result.value);setRemoving(undefined);}else setError(result.error.message);
  }
  const readonly=busy||state.role==='viewer';
  return<section className="panel panel-padding"><h3>Public service-incident correlation</h3><p className="help">Native public Statuspage components, recent incidents and unresolved incidents. Exact configured service terms/components and date overlap identify possible context, never customer impact or cause. No credential, admin/private API or MCP fallback is used.</p>
    {error&&<p role="alert" className="form-error">{error}</p>}{message&&<p role="status">{message}</p>}<button type="button" className="button secondary" disabled={readonly} onClick={()=>setEditing({})}>Configure public incident source</button>
    {sources.map(source=><article className="career-row" key={source.id}><div><strong>{source.label}</strong><p>Terms: {source.terms.join(', ')} / exact components: {source.componentIds.join(', ')} / policy {source.version}</p></div><div className="row-actions"><button type="button" className="text-button" disabled={readonly} onClick={()=>setEditing({source})}>Edit public incident policy</button><button type="button" className="text-button" disabled={readonly} onClick={()=>setRemoving(source)}>Remove public incident policy</button></div></article>)}
    {editing&&<Modal title="Native public incident read policy" onClose={()=>setEditing(undefined)} busy={busy} wide><form className="form-stack" onSubmit={event=>{void save(event);}}>
      {error&&<p role="alert" className="form-error">{error}</p>}{!editing.source&&<label>Reviewed public Statuspage API<select name="connector" required><option value="">Configure, review and enable an unauthenticated public Statuspage API</option>{state.connectors.filter(connector=>connector.kind==='api'&&connector.enabled&&connector.api?.service==='statuspage'&&connector.api.authentication==='none').map(connector=><option key={connector.id} value={connector.id}>{connector.label}</option>)}</select></label>}
      <label>Incident policy label<input name="label" required maxLength={200} defaultValue={editing.source?.label}/></label>
      <label>Exact native component IDs, comma-separated<input name="components" required defaultValue={editing.source?.componentIds.join(', ')}/><span className="help">Use observed IDs from this public page’s reviewed list_components operation. Every configured ID is checked against the actual native page before incidents are read; names are not substituted.</span></label>
      <label>Explicit service/product terms, comma-separated<input name="terms" required defaultValue={editing.source?.terms.join(', ')}/><span className="help">At least three characters per term. Unicode word/phrase boundaries are used against actual drafting context, not arbitrary name substrings.</span></label>
      <label className="check-label"><input name="confirmed" type="checkbox" required/>I authorize only fixed unauthenticated native public component/recent-incident/unresolved-incident reads when explicitly selected for drafting. Generic tools and external writes receive no grant.</label><button type="submit" className="button" disabled={readonly}>Save public incident policy</button>
    </form></Modal>}
    {removing&&<Modal title="Remove public incident policy?" onClose={()=>setRemoving(undefined)} busy={busy}><div className="form-stack"><p>Remove {removing.label}. Old pending draft bindings become stale; the generic API connection remains.</p>{error&&<p role="alert" className="form-error">{error}</p>}<button type="button" className="button danger" disabled={readonly} onClick={()=>{void remove();}}>Remove only this incident policy</button></div></Modal>}
  </section>;
}
