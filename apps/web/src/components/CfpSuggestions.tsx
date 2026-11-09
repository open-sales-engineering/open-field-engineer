import {useEffect,useState,type FormEvent} from 'react';
import {z} from 'zod';
import type {AppState,Artifact,JobSummary} from '@ofe/contracts';
import {jobSummarySchema} from '@ofe/contracts/runtime';
import {client} from '../api';
import {Markdown} from './Markdown';
import {WorkspaceIntro} from './WorkspaceIntro';

const active=(job:JobSummary)=>['queued','running','waiting_approval'].includes(job.status);
const cfpJobs=(state:AppState)=>state.jobs.filter((job)=>job.kind==='cfp-research');
const cfpReports=(state:AppState)=>state.workspace.artifacts.filter((artifact)=>artifact.playbookId==='cfp-suggestions');

export default function CfpSuggestions({state,onChange,onOpenLink,onSettings}:{
  state:AppState;onChange(state:AppState):void;onOpenLink(url:string):void;onSettings():void;
}){
  const [jobs,setJobs]=useState<JobSummary[]>(()=>cfpJobs(state));
  const [reports,setReports]=useState<Artifact[]>(()=>cfpReports(state));
  const [providerId,setProviderId]=useState(()=>cfpJobs(state)[0]?.request.providerId??'');
  const [connectorIds,setConnectorIds]=useState<string[]>(()=>state.connectors.filter((row)=>row.enabled&&(row.kind==='mcp'||row.kind==='api'||row.kind==='issues')).map((row)=>row.id));
  const previous=cfpJobs(state)[0]?.request.cfp;
  const [topics,setTopics]=useState(previous?.topics??'');
  const [background,setBackground]=useState(previous?.background??'');
  const [region,setRegion]=useState(previous?.region??'');
  const [formats,setFormats]=useState(previous?.formats??'Talks, workshops or panels');
  const [busy,setBusy]=useState(false);const [error,setError]=useState('');
  const working=jobs.some(active);
  const connectors=state.connectors.filter((row)=>row.enabled&&(row.kind==='mcp'||row.kind==='api'||row.kind==='issues'));

  useEffect(()=>{
    let alive=true;
    void client.load().then((result)=>{
      if(!alive)return;
      if(result.ok){onChange(result.value);setJobs(cfpJobs(result.value));setReports(cfpReports(result.value));}
      else setError(result.error.message);
    });
    return()=>{alive=false;};
  },[onChange]);
  useEffect(()=>{
    if(!working)return;
    let alive=true;let polling=false;
    const timer=setInterval(()=>{void(async()=>{
      if(polling)return;polling=true;
      try{
        const result=await client.request('/jobs',z.array(jobSummarySchema));
        if(!alive)return;
        if(!result.ok){setError(result.error.message);return;}
        const latest=result.value.filter((job)=>job.kind==='cfp-research');
        if(!latest.some(active)){
          const saved=await client.load();if(!alive)return;
          if(saved.ok){onChange(saved.value);setReports(cfpReports(saved.value));}
          else setError(saved.error.message);
        }
        setJobs(latest);
      }finally{polling=false;}
    })();},1500);
    return()=>{alive=false;clearInterval(timer);};
  },[working,onChange]);

  async function research(event:FormEvent<HTMLFormElement>){
    event.preventDefault();setBusy(true);setError('');
    const result=await client.request('/jobs',jobSummarySchema,'POST',{
      runId:crypto.randomUUID(),threadId:crypto.randomUUID(),providerId,connectorIds,workflow:'cfp-research',
      prompt:'Find current calls for proposals matching my supplied interests and background. Suggest a source-backed shortlist and possible talk angles. Do not submit anything.',
      cfp:{topics,background,region,formats},
    });
    setBusy(false);if(result.ok)setJobs((current)=>[result.value,...current.filter((job)=>job.id!==result.value.id)]);else setError(result.error.message);
  }
  async function cancel(job:JobSummary){const result=await client.cancelRun(job.id);if(!result.ok)setError(result.error.message);}
  async function exportReport(id:string){const result=await client.exportArtifact(id);if(!result.ok)setError(result.error.message);}
  return<div className="settings-stack">
    <WorkspaceIntro title="Find a stage for your expertise"><p>Research CFPs from explicitly approved read-only integrations. Only the interests and background below are supplied: no customer records, private Career evidence or persistent memory. Reports are private drafts; verify organizer deadlines and terms before acting.</p></WorkspaceIntro>
    {error&&<p className="form-error" role="alert">{error}</p>}
    <section className="panel"><div className="panel-heading"><h3>Your research criteria</h3><span className="tag">No automatic submissions</span></div>
      <form className="form-stack" onSubmit={(event)=>{void research(event);}}>
        <label>Topics and interests<textarea value={topics} onChange={(event)=>setTopics(event.target.value)} rows={3} required maxLength={2000} disabled={busy||working} placeholder="Technical subjects you want to speak about"/></label>
        <label>Relevant background<textarea value={background} onChange={(event)=>setBackground(event.target.value)} rows={3} maxLength={4000} disabled={busy||working} placeholder="Experience or prior talks you explicitly want considered"/></label>
        <div className="form-row"><label>Region / travel preferences<input value={region} onChange={(event)=>setRegion(event.target.value)} maxLength={500} disabled={busy||working} placeholder="Remote, Europe, local events..."/></label><label>Session formats<input value={formats} onChange={(event)=>setFormats(event.target.value)} maxLength={500} disabled={busy||working}/></label></div>
        <label>Research model<select value={providerId} required onChange={(event)=>setProviderId(event.target.value)} disabled={busy||working}><option value="">Choose a provider</option>{state.providers.filter((row)=>row.toolsEnabled!==false).map((row)=><option key={row.id} value={row.id}>{row.label} / {row.model}</option>)}</select></label>
        <fieldset className="career-evidence"><legend>Approved research integrations</legend>
          {connectors.map((row)=><label className="check-label" key={row.id}><input type="checkbox" checked={connectorIds.includes(row.id)} disabled={busy||working} onChange={(event)=>setConnectorIds(event.target.checked?[...connectorIds,row.id]:connectorIds.filter((id)=>id!==row.id))}/>{row.label}</label>)}
          <p className="help">Only tools declared read-only by trusted servers can be used, and each call still needs exact approval. An annotation is not a security guarantee. Choose source integrations capable of finding current event/CFP pages; coverage is limited to their returned evidence.</p>
        </fieldset>
        {!connectors.length&&<div className="form-error"><p>Connect and enable a source integration before researching CFPs. The app will not invent conferences or use model memory as source evidence.</p><button className="text-button" type="button" onClick={onSettings}>Configure integrations</button></div>}
        <button className="button" type="submit" disabled={busy||working||!providerId||!topics.trim()||!connectorIds.length||state.role==='viewer'}>{working?'Research running on the server...':busy?'Starting...':'Research CFP suggestions'}</button>
      </form>
    </section>
    {jobs.slice(0,5).map((job)=><section className="panel panel-padding" key={job.id} aria-label="CFP research task"><div className="section-tools"><div><strong>{job.status.replaceAll('_',' ')}</strong><p className="help">{job.progress||'Queued on the server.'}</p>{job.error&&<p className="form-error">{job.error.message}</p>}</div>{active(job)&&<button className="button secondary small" type="button" onClick={()=>{void cancel(job);}}>Cancel CFP research</button>}</div>{job.status==='waiting_approval'&&<p className="help">Review the exact source call in the approval dialog. Research continues across navigation and disconnection; no external write is permitted by this workflow.</p>}</section>)}
    <section className="panel"><div className="panel-heading"><h3>Saved CFP research</h3><span className="tag">Private to your user</span></div>
      {!reports.length?<p className="panel-padding muted">Run research to save a source-backed shortlist with observed links, quoted evidence and suggested talk angles. Nothing is submitted automatically.</p>
        :reports.map((report)=><article className="cfp-report panel-padding" key={report.id}><div className="section-tools"><p className="help">{new Date(report.createdAt).toLocaleString()} / {report.provider} / {report.model}</p><button className="text-button" type="button" onClick={()=>{void exportReport(report.id);}}>Export CFP report</button></div><Markdown content={report.content} onOpenLink={onOpenLink}/></article>)}
    </section>
  </div>;
}
