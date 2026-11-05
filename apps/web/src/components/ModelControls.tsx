import {useEffect,useRef,useState} from 'react';
import type {AppState,ProviderSummary,RunRequest} from '@ofe/contracts';
import {modelCapabilitiesSchema,reasoningEffortSchema,reasoningModeSchema,type ModelCapabilities,type ModelCapabilityRef,type ReasoningEffort,type ReasoningMode} from '@ofe/contracts/domain';
import {client} from '../api';

export default function ModelControls({provider,reasoning,setReasoning,maxTokens,setMaxTokens,disabled,onState}:{
  provider:ProviderSummary;reasoning:string;setReasoning(value:string,ref?:ModelCapabilityRef):void;
  maxTokens:string;setMaxTokens(value:string):void;disabled:boolean;onState(value:AppState):void;
}){
  const [capabilities,setCapabilities]=useState<ModelCapabilities>(),[loading,setLoading]=useState(true),[error,setError]=useState(''),[busy,setBusy]=useState(false),[runId,setRunId]=useState('');
  const [unverified,setUnverified]=useState(false),[probeEffort,setProbeEffort]=useState<ReasoningEffort>('low'),[probeMode,setProbeMode]=useState<ReasoningMode>(provider.reasoningMode??(provider.kind==='anthropic'||provider.kind==='gemini'?'budget':'native')),[consent,setConsent]=useState(false);
  const mounted=useRef(false);
  useEffect(()=>{mounted.current=true;let active=true;void client.request(`/providers/${provider.id}/model-capabilities`,modelCapabilitiesSchema).then(result=>{
    if(!active)return;setLoading(false);if(result.ok)setCapabilities(result.value);else setError(result.error.message);
  });return()=>{active=false;mounted.current=false;};},[provider.id]);
  const choices=capabilities?.snapshot?.choices??[],fallbackMode=capabilities?.defaultMode??probeMode;
  const manual=reasoningEffortSchema.options.filter(effort=>!(provider.kind==='anthropic'&&effort==='minimal')).map(effort=>({effort,mode:fallbackMode})).filter(value=>!choices.some(choice=>choice.mode===value.mode&&choice.effort===value.effort));
  const readonly=disabled||busy||loading,tokenLimit=Math.min(32768,capabilities?.snapshot?.outputTokenLimit??32768);
  function choose(value:string){
    if(!value){setReasoning('');return;}
    if(!capabilities)return;
    const [mode,effort]=value.split(':'),known=choices.some(choice=>choice.mode===mode&&choice.effort===effort);
    setReasoning(value,{bindingId:capabilities.bindingId,snapshotId:known?capabilities.snapshot?.id:undefined,unverified:!known});
  }
  async function discover(action:'metadata'|'probe'){
    if(!capabilities)return;
    setBusy(true);setError('');const id=crypto.randomUUID();setRunId(id);
    const capabilityRequest:RunRequest['capabilityRequest']=action==='metadata'?{action,bindingId:capabilities.bindingId}:{action,bindingId:capabilities.bindingId,effort:probeEffort,mode:probeMode,confirmedInference:true};
    const result=await client.run({runId:id,threadId:id,providerId:provider.id,connectorIds:[],workflow:'model-capabilities',prompt:action==='metadata'?'Inspect the exact configured model native capability metadata.':'Run the explicitly confirmed fixed synthetic reasoning parameter and invalid-value checks.',capabilityRequest});
    if(!mounted.current)return;
    if(result.ok)onState(result.value);else setError(result.error.message);
    const fresh=await client.request(`/providers/${provider.id}/model-capabilities`,modelCapabilitiesSchema);
    if(!mounted.current)return;
    if(fresh.ok){setCapabilities(fresh.value);setReasoning('');}else setError(fresh.error.message);
    setConsent(false);setBusy(false);setRunId('');
  }
  return<>
    <div className="assistant-toolbar"><label>Per-turn reasoning<select value={reasoning} disabled={readonly||!capabilities} onChange={event=>choose(event.target.value)}><option value="">Provider default</option>{choices.map(choice=><option key={`${choice.mode}:${choice.effort}`} value={`${choice.mode}:${choice.effort}`}>{choice.effort} / {choice.mode} / {choice.evidence}</option>)}{unverified&&manual.map(choice=><option key={`${choice.mode}:${choice.effort}`} value={`${choice.mode}:${choice.effort}`}>{choice.effort} / {choice.mode} / unverified</option>)}</select></label><label>Per-turn output tokens<input type="number" min={256} max={tokenLimit} value={maxTokens} placeholder={String(provider.maxOutputTokens??4096)} disabled={readonly} onChange={event=>setMaxTokens(event.target.value)}/></label><p className="help">Stored defaults stay unchanged. Only current declared/observed controls appear automatically; acceptance alone is not capability proof.</p></div>
    <details className="panel panel-padding"><summary>Live model capabilities</summary><div className="form-stack">
      {error&&<p role="alert" className="form-error">{error}</p>}{loading&&<p role="status">Reading private saved capability observations; no inference...</p>}
      {busy&&<p role="status">Discovery is a durable server task. It continues across navigation; cancel here or in Server tasks.</p>}
      <p className="help">{capabilities?.snapshot?.coverage??'No current observation for this exact model, endpoint and credential. Support remains unknown, without model-name guessing or an automatic probe.'}</p>
      {capabilities?.snapshot&&<p className="help">Observed {new Date(capabilities.snapshot.observedAt).toLocaleString()}; expires {new Date(capabilities.snapshot.expiresAt).toLocaleString()}. {choices.length} declared/observed controls.</p>}
      <button className="button secondary" type="button" disabled={readonly||!capabilities} onClick={()=>{void discover('metadata');}}>Refresh native model metadata (no inference)</button>
      <label className="check-label"><input type="checkbox" checked={unverified} disabled={readonly||!capabilities} onChange={event=>{setUnverified(event.target.checked);if(!event.target.checked&&!choices.some(choice=>`${choice.mode}:${choice.effort}`===reasoning))setReasoning('');}}/>Explicitly allow unverified per-turn overrides; the provider may reject or ignore them</label>
      <fieldset disabled={readonly||!capabilities}><legend>Optional fixed synthetic reasoning probe</legend>
        <p className="help">Sends no customer data, history, memory, custom instructions or tools. Two requests test one setting and an invalid value for the same parameter. Both may incur usage if the provider ignores validation. A valid reply without matching telemetry and parameter-specific rejection remains unknown.</p>
        <label>Probe reasoning mode<select value={probeMode} onChange={event=>{setProbeMode(reasoningModeSchema.parse(event.target.value));setConsent(false);}}>{(provider.kind==='anthropic'?reasoningModeSchema.options:[provider.kind==='gemini'?'budget':'native']).map(mode=><option value={mode} key={mode}>{mode}</option>)}</select></label>
        <label>Probe reasoning effort<select value={probeEffort} onChange={event=>{setProbeEffort(reasoningEffortSchema.parse(event.target.value));setConsent(false);}}>{reasoningEffortSchema.options.filter(effort=>!(provider.kind==='anthropic'&&effort==='minimal')).map(effort=><option key={effort} value={effort}>{effort}</option>)}</select></label>
        <label className="check-label"><input type="checkbox" checked={consent} onChange={event=>setConsent(event.target.checked)}/>I approve these two fixed synthetic requests and possible provider usage, up to {probeEffort==='high'?'9,216':probeEffort==='medium'?'5,120':'2,048'} output tokens per request</label>
        <button className="button secondary" type="button" disabled={!consent} onClick={()=>{void discover('probe');}}>Run confirmed synthetic probe</button>
      </fieldset>
      {busy&&runId&&<button className="button danger" type="button" onClick={()=>{void client.cancelRun(runId).then(result=>{if(!result.ok)setError(result.error.message);});}}>Cancel model discovery</button>}
    </div></details>
  </>;
}
