import {useEffect,useState} from 'react';
import {z} from 'zod';
import {returnSourceOptionsSchema,nativeWorkSourceSchema} from '@ofe/contracts/domain';
import {client} from '../api';
import type {ReturnChoice} from '../return-sources';

export default function ReturnSourceControls({value,onChange,disabled=false}:{value:ReturnChoice;onChange(value:ReturnChoice):void;disabled?:boolean}){
  const [options,setOptions]=useState<z.infer<typeof returnSourceOptionsSchema>>({workSources:[],releases:[]}),[refresh,setRefresh]=useState(0),[loading,setLoading]=useState(true),[error,setError]=useState('');
  useEffect(()=>{let active=true;void client.request('/daily-source-options',returnSourceOptionsSchema).then(result=>{if(!active)return;setLoading(false);if(result.ok){setOptions(result.value);setError('');}else setError(result.error.message);});return()=>{active=false;};},[refresh]);
  function change(patch:Partial<ReturnChoice>){onChange({...value,...patch,confirmed:false});}
  const readonly=disabled||loading,count=value.workSources.length+value.releases.length;
  return<details className="panel panel-padding"><summary>Acquire live sources for this private return review</summary><div className="form-stack">
    <p className="help">Optional native Slack/Teams/mailbox/issue work and current public release feeds are acquired before the saved brief. Exact policy versions, native authorization generations, private-access/triage consent, page/message/retention budgets and source review remain in force. No old cache is substituted for a failed or unselected live source.</p>
    {error&&<p role="alert" className="form-error">{error}</p>}{loading&&<p role="status">Loading your authorized live return sources...</p>}
    <button type="button" className="text-button" disabled={readonly} onClick={()=>{setLoading(true);setRefresh(value=>value+1);}}>Reload live return-source policies</button>
    <fieldset disabled={readonly}><legend>Native private work sources, at most four</legend>{options.workSources.map(option=>{
      const selected=value.workSources.some(source=>source.kind===option.source.kind&&source.id===option.source.id);
      return<label className="check-label" key={`${option.source.kind}:${option.source.id}`}><input type="checkbox" checked={selected} disabled={!selected&&(!option.ready||value.workSources.length>=4)} onChange={event=>change({workSources:event.target.checked?[...value.workSources,nativeWorkSourceSchema.parse(option.source)]:value.workSources.filter(source=>source.kind!==option.source.kind||source.id!==option.source.id)})}/>{option.label} / native {option.source.kind}<span className="help">{option.detail}</span></label>;
    })}{!options.workSources.length&&<p className="help">Configure explicit native read sources in Source discovery or Daily briefs first. No connector is selected automatically.</p>}</fieldset>
    <fieldset disabled={readonly}><legend>Current public release feeds, at most three</legend>{options.releases.map(source=>{
      const selected=value.releases.some(ref=>ref.id===source.id);
      return<label className="check-label" key={source.id}><input type="checkbox" checked={selected} disabled={!selected&&(!source.enabled||value.releases.length>=3)} onChange={event=>change({releases:event.target.checked?[...value.releases,{id:source.id,version:source.version}]:value.releases.filter(ref=>ref.id!==source.id)})}/>{source.name} / policy {source.version}{!source.enabled?' / disabled':''}</label>;
    })}{!options.releases.length&&<p className="help">No public release feed is configured. Add the actual feed in Release Radar; no provider/company defaults are assumed.</p>}</fieldset>
    <label className="check-label"><input type="checkbox" disabled={disabled} checked={value.continueOnError} onChange={event=>change({continueOnError:event.target.checked})}/>Explicitly keep successful live sources if another source fails or reports partial coverage, retaining diagnostics</label>
    {count>0&&<label className="check-label"><input type="checkbox" disabled={disabled} checked={value.confirmed} onChange={event=>onChange({...value,confirmed:event.target.checked})}/>I confirm these exact {count} source selections for this owner-private return review. No follow-up is auto-accepted, private content is not shared, and no message or external write is authorized.</label>}
    <p className="help">Source jobs and their exact parent/child cancellations persist across navigation. Up to three total tasks are admitted per owner, including this parent; queued sources wait their turn. Parent interruption stops queued child authority instead of silently resuming it later. The complete run is bounded to fifteen minutes.</p>
  </div></details>;
}
