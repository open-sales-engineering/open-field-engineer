import {lazy,Suspense,useEffect,useState,type FormEvent} from 'react';
import {z} from 'zod';
import type {AppState} from '@ofe/contracts';
import {followupSchema,writingProposalSchema} from '@ofe/contracts/domain';
import {client} from '../api';
import {Modal} from './Modal';
import {Markdown} from './Markdown';
import {generationRequest,initialGenerationChoice} from '../generation';
const GenerationSources=lazy(()=>import('./GenerationSources'));

type Followup=z.infer<typeof followupSchema>;
export default function WritingControls({state,followups,onChange,onOpenLink}:{state:AppState;followups:Followup[];onChange():void;onOpenLink(url:string):void}){
  const [proposals,setProposals]=useState<z.infer<typeof writingProposalSchema>[]>([]),[examples,setExamples]=useState<Followup[]>([]);
  const [providerId,setProviderId]=useState(''),[selected,setSelected]=useState<string[]>([]),[refining,setRefining]=useState<Followup>(),[review,setReview]=useState<z.infer<typeof writingProposalSchema>>();
  const [content,setContent]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const [generation,setGeneration]=useState(initialGenerationChoice);
  useEffect(()=>{let alive=true;void Promise.all([client.request('/writing/proposals',z.array(writingProposalSchema)),client.request('/writing/examples',z.array(followupSchema))]).then(([drafts,sent])=>{if(!alive)return;if(drafts.ok)setProposals(drafts.value);else setError(drafts.error.message);if(sent.ok)setExamples(sent.value);else setError(sent.error.message);});return()=>{alive=false;};},[]);
  async function reload(){const result=await client.request('/writing/proposals',z.array(writingProposalSchema));if(result.ok)setProposals(result.value);else setError(result.error.message);}
  async function generate(workflow:'followup-refine'|'style-analyze',prompt:string,currentBody?:string){
    const sources=workflow==='followup-refine'?generationRequest(generation):{ok:true as const,value:undefined};if(!sources.ok){setError(sources.error.message);return;}
    setBusy(true);setError('');
    const result=await client.run({runId:crypto.randomUUID(),threadId:crypto.randomUUID(),providerId,prompt,connectorIds:[],workflow,accountId:workflow==='followup-refine'?refining?.accountId:undefined,generationSources:sources.value,writing:{followupId:workflow==='followup-refine'?refining?.id:undefined,expectedVersion:workflow==='followup-refine'?refining?.version:undefined,currentBody,exampleIds:workflow==='style-analyze'?selected:[]}});
    setBusy(false);await reload();if(result.ok)setRefining(undefined);else setError(result.error.message);
  }
  async function refine(event:FormEvent<HTMLFormElement>){
    event.preventDefault();const form=new FormData(event.currentTarget);await generate('followup-refine',String(form.get('instruction')),String(form.get('body')));
  }
  async function apply(action:'apply'|'discard',accountId?:string){
    if(!review)return;setBusy(true);setError('');
    const result=await client.request(`/writing/proposals/${review.id}/reviews`,z.array(writingProposalSchema),'POST',{expectedVersion:review.version,action,content,accountId:review.kind==='style-analyze'?accountId:undefined});
    setBusy(false);if(result.ok){setProposals(result.value);setReview(undefined);onChange();}else setError(result.error.message);
  }
  return <section className="panel"><div className="panel-heading"><h3>Refinement and approved writing style</h3></div><div className="panel-padding form-stack">
    {error&&<p role="alert" className="form-error">{error}</p>}<label>Writing model<select value={providerId} onChange={event=>setProviderId(event.target.value)} disabled={busy}><option value="">Choose a provider</option>{state.providers.map(provider=><option value={provider.id} key={provider.id}>{provider.label} / {provider.model}</option>)}</select></label>
    <label>Saved follow-up to refine<select value={refining?.id??''} disabled={busy} onChange={event=>{setGeneration(initialGenerationChoice());setRefining(followups.find(row=>row.id===event.target.value));}}><option value="">Choose a follow-up</option>{followups.map(row=><option key={row.id} value={row.id}>{row.title}</option>)}</select></label>
    <details><summary>Analyze my reviewed sent examples</summary><p className="help">Select at least three of your sent/replied examples. Only generic tone/formatting preferences may be approved; customer identities and facts are rejected.</p>{examples.map(row=><label className="check-label" key={row.id}><input type="checkbox" checked={selected.includes(row.id)} disabled={busy} onChange={event=>setSelected(event.target.checked?[...selected,row.id]:selected.filter(id=>id!==row.id))}/>{row.title}</label>)}<button type="button" className="button secondary" disabled={busy||!providerId||selected.length<3||state.role==='viewer'} onClick={()=>{void generate('style-analyze','Analyze reusable writing preferences from these explicitly selected sent examples.');}}>Analyze selected sent examples</button></details>
    {proposals.filter(proposal=>proposal.status==='pending').map(proposal=><section className="panel panel-padding" key={proposal.id}><span className="eyebrow">{proposal.kind} / Not yet applied</span><Markdown content={proposal.content} onOpenLink={onOpenLink}/>{proposal.sourceEvidence&&<details><summary>Inspect acquired drafting sources and partial coverage</summary><pre className="transcript-preview">{JSON.stringify(proposal.sourceEvidence,null,2)}</pre></details>}<button type="button" className="button secondary" onClick={()=>{setReview(proposal);setContent(proposal.content);}}>Review writing proposal</button></section>)}
    {refining&&<Modal title="Refine the current follow-up answer" onClose={()=>setRefining(undefined)} busy={busy} wide><form className="form-stack" onSubmit={event=>{void refine(event);}}>{error&&<p role="alert" className="form-error">{error}</p>}<blockquote>{refining.sourceQuote}</blockquote><label>Current answer<textarea name="body" rows={10} maxLength={40_000} defaultValue={refining.body}/></label><label>Refinement instruction<textarea name="instruction" required rows={3} maxLength={4000}/></label><Suspense fallback={<p role="status">Loading drafting evidence controls...</p>}><GenerationSources key={refining.id} accountId={refining.accountId} value={generation} onChange={setGeneration} disabled={busy||state.role==='viewer'}/></Suspense><p className="help">The original source request and current answer remain bound to this follow-up. Changed saved facts/source permissions block application. This is a private proposal until explicitly applied.</p><button type="submit" className="button" disabled={busy||!providerId||state.role==='viewer'}>Generate refinement proposal</button></form></Modal>}
    {review&&<Modal title="Review writing proposal" onClose={()=>setReview(undefined)} busy={busy} wide><form className="form-stack" onSubmit={event=>{event.preventDefault();void apply('apply',String(new FormData(event.currentTarget).get('accountId')??'')||undefined);}}>{error&&<p role="alert" className="form-error">{error}</p>}<label>Approved content<textarea rows={12} maxLength={review.kind==='style-analyze'?12_000:40_000} value={content} onChange={event=>setContent(event.target.value)}/></label>{review.kind==='style-analyze'&&<label>Writing preference scope<select name="accountId"><option value="">General work, inherited by customer drafts</option>{state.workspace.accounts.map(account=><option key={account.id} value={account.id}>{account.name}</option>)}</select><span className="help">Inherited preferences can be excluded for one customer in Memory. Forgetting prevents this approved proposal from being recaptured.</span></label>}<footer className="modal-footer"><button type="button" className="button secondary" disabled={busy} onClick={()=>{void apply('discard');}}>Discard writing proposal</button><button type="submit" className="button" disabled={busy||state.role==='viewer'}>Apply reviewed writing</button></footer></form></Modal>}
  </div></section>;
}
