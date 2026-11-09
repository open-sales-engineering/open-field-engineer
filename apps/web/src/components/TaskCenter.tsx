import {useEffect,useState} from 'react';
import {z} from 'zod';
import {jobSummarySchema} from '@ofe/contracts/runtime';
import type {JobSummary} from '@ofe/contracts';
import {client} from '../api';
import {WorkspaceIntro} from './WorkspaceIntro';

export default function TaskCenter(){
  const [jobs,setJobs]=useState<JobSummary[]>([]);const [error,setError]=useState('');
  useEffect(()=>{
    let active=true;let loading=false;
    const load=async()=>{if(loading)return;loading=true;const result=await client.request('/jobs',z.array(jobSummarySchema));loading=false;if(!active)return;if(result.ok)setJobs(result.value);else setError(result.error.message);};
    void load();const timer=setInterval(()=>{void load();},2000);
    return()=>{active=false;clearInterval(timer);};
  },[]);
  async function cancel(id:string){const result=await client.cancelRun(id);if(!result.ok)setError(result.error.message);}
  return<div className="settings-stack"><WorkspaceIntro title="Server-owned tasks"><p>Tasks continue when you switch pages or disconnect. Only their owner can inspect or cancel them. Interrupted work is not automatically replayed after possible external effects.</p></WorkspaceIntro>{error&&<p className="form-error" role="alert">{error}</p>}
    {jobs.map((job)=><article className="panel" key={job.id}><div className="panel-heading"><div><span className="eyebrow">{job.kind} / {job.status}</span><h3>{job.progress||'Queued'}</h3></div>{['queued','running','waiting_approval'].includes(job.status)&&<button className="button secondary" type="button" onClick={()=>{void cancel(job.id);}}>Cancel task</button>}</div><div className="panel-padding"><p className="note-text">{job.request.prompt}</p><small>{new Date(job.createdAt).toLocaleString()} / {job.id}</small>{job.error&&<p className="form-error">{job.error.code}: {job.error.message}</p>}{job.result&&<details className="source-details"><summary>Result references</summary><pre className="transcript-preview">{JSON.stringify(job.result,null,2)}</pre></details>}</div></article>)}
    {!jobs.length&&<p className="panel-padding muted">No server tasks have been submitted by this user in this workspace.</p>}
  </div>;
}
