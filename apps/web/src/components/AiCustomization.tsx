import {lazy,Suspense,useEffect,useState,type FormEvent} from 'react';
import {z} from 'zod';
import type {AppState} from '@ofe/contracts';
import {customizationSchema,workflowKeySchema,memorySourceTypes} from '@ofe/contracts/domain';
import {client} from '../api';

const responseSchema=z.object({settings:customizationSchema,version:z.number().int().nonnegative()});
const PortableTools=lazy(()=>import('./PortableTools'));
export default function AiCustomization({state}:{state:AppState}){
  const [saved,setSaved]=useState<z.infer<typeof responseSchema>>();
  const [workflow,setWorkflow]=useState<z.infer<typeof workflowKeySchema>>('chat');
  const [prompts,setPrompts]=useState<z.infer<typeof customizationSchema>['prompts']>({});
  const [busy,setBusy]=useState(false);const [error,setError]=useState('');const [message,setMessage]=useState('');
  useEffect(()=>{let active=true;void client.request('/customization',responseSchema).then((result)=>{if(!active)return;if(result.ok){setSaved(result.value);setPrompts(result.value.settings.prompts);}else setError(result.error.message);});return()=>{active=false;};},[]);
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();if(!saved)return;const form=new FormData(event.currentTarget);const number=(name:string)=>Number(form.get(name));
    const settings=customizationSchema.safeParse({
      modelTiers:{fast:String(form.get('fast'))||undefined,balanced:String(form.get('balanced'))||undefined,deep:String(form.get('deep'))||undefined},
      prompts,noteTemplate:String(form.get('noteTemplate')),maxSteps:number('maxSteps'),maxToolCalls:number('maxToolCalls'),runTimeoutSeconds:number('runTimeoutSeconds'),requestTimeoutSeconds:number('requestTimeoutSeconds'),
      memory:{enabled:form.get('memoryEnabled')==='on',workRetentionDays:number('workRetentionDays'),careerRetentionDays:number('careerRetentionDays'),typePolicies:Object.fromEntries(memorySourceTypes.filter(type=>form.get(`retention-${type}`)).map(type=>[type,{retentionDays:number(`retention-${type}`),cap:number(`cap-${type}`)}]))},
    });
    if(!settings.success){setError(settings.error.issues.map((issue)=>issue.message).join(' '));return;}
    setBusy(true);setError('');setMessage('');
    const result=await client.request('/customization',responseSchema,'PUT',{settings:settings.data,expectedVersion:saved.version});
    setBusy(false);if(result.ok){setSaved(result.value);setMessage('Private AI customization saved.');}else setError(result.error.message);
  }
  if(!saved)return<section className="panel panel-padding">{error?<p role="alert" className="form-error">{error}</p>:<p role="status">Loading AI customization...</p>}</section>;
  return<><section className="panel"><div className="panel-heading"><h3>AI customization and memory retention</h3><span className="tag">Private to your user</span></div>
    <form className="form-stack" onSubmit={(event)=>{void submit(event);}}>
      {error&&<p className="form-error" role="alert">{error}</p>}{message&&<p role="status">{message}</p>}
      <p className="help">Model tiers resolve to your own provider configurations. A selected provider overrides the tier. Budget changes affect chat/research runs; schema-bound workflows keep their stricter safety budgets.</p>
      <div className="three-fields">{(['fast','balanced','deep'] as const).map((tier)=><label key={tier}>{tier.charAt(0).toUpperCase()+tier.slice(1)} model tier<select name={tier} defaultValue={saved.settings.modelTiers[tier]??''}><option value="">Unassigned</option>{state.providers.map((provider)=><option key={provider.id} value={provider.id}>{provider.label} / {provider.model}</option>)}</select></label>)}</div>
      <div className="form-row"><label>Maximum reasoning steps<input name="maxSteps" type="number" min={1} max={24} required defaultValue={saved.settings.maxSteps}/></label><label>Maximum tool calls<input name="maxToolCalls" type="number" min={1} max={48} required defaultValue={saved.settings.maxToolCalls}/></label></div>
      <div className="form-row"><label>Run timeout (seconds)<input name="runTimeoutSeconds" type="number" min={60} max={1800} required defaultValue={saved.settings.runTimeoutSeconds}/></label><label>Per-request timeout (seconds)<input name="requestTimeoutSeconds" type="number" min={10} max={300} required defaultValue={saved.settings.requestTimeoutSeconds}/></label></div>
      <label>Workflow instruction<select value={workflow} onChange={(event)=>setWorkflow(workflowKeySchema.parse(event.target.value))}>{workflowKeySchema.options.map((value)=><option key={value} value={value}>{value.replaceAll('-',' ')}</option>)}</select></label>
      <label>Additional drafting instructions<textarea rows={6} maxLength={6000} value={prompts[workflow]??''} onChange={(event)=>setPrompts((current)=>({...current,[workflow]:event.target.value}))}/></label>
      <p className="help">These instructions customize output, not authority. They cannot change customer/career scope, source requirements, tool approvals, confirmations or result validation.</p>
      <label>Call-note Markdown scaffold<textarea name="noteTemplate" rows={10} required maxLength={20_000} defaultValue={saved.settings.noteTemplate}/></label>
      <p className="help">Optional placeholders: {'{{callTitle}}, {{customerName}}, {{callDate}}, {{callType}}, {{topic}}'}. Creating notes explicitly shares the rendered template in that call's workspace Note Vault. Empty scaffolds are not extracted as customer requests.</p>
      <label className="check-label"><input name="memoryEnabled" type="checkbox" defaultChecked={saved.settings.memory.enabled}/>Capture and recall committed-source memory</label>
      <div className="form-row"><label>Work memory retention (days)<input name="workRetentionDays" type="number" min={1} max={730} required defaultValue={saved.settings.memory.workRetentionDays}/></label><label>Career memory retention (days)<input name="careerRetentionDays" type="number" min={1} max={1095} required defaultValue={saved.settings.memory.careerRetentionDays}/></label></div>
      <details><summary>Per-source retention and caps</summary><p className="help">Blank retention inherits the purpose policy. The default cap is 400 unpinned facts per source type; pinned memories are not evicted.</p>{memorySourceTypes.map(type=><div className="form-row" key={type}><label>{type} retention (days)<input type="number" name={`retention-${type}`} min={1} max={1095} defaultValue={saved.settings.memory.typePolicies[type]?.retentionDays??''}/></label><label>{type} unpinned cap<input type="number" name={`cap-${type}`} min={1} max={2000} defaultValue={saved.settings.memory.typePolicies[type]?.cap??400}/></label></div>)}</details>
      <p className="help">Retention is measured from the committed source update. Expired unpinned content is removed by bounded server maintenance or when this purpose is accessed. Pinned facts remain while their source exists; explicit preferences remain until forgotten. Disabling recall does not erase existing memories; use Forget in Memory.</p>
      <button className="button" type="submit" disabled={busy}>{busy?'Saving...':'Save AI customization'}</button>
    </form>
  </section><Suspense fallback={<p role="status">Loading portable workflow skills...</p>}><PortableTools mode="skills" state={state} onCustomizationChange={value=>{setSaved(value);setPrompts(value.settings.prompts);}}/></Suspense></>;
}
