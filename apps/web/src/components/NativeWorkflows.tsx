import {useEffect,useState} from 'react';
import {z} from 'zod';
import type {AppState,RunRequest} from '@ofe/contracts';
import {accountPlanSchema,nativeActionSchema,nativeSourceResultSchema,feedbackSchema,crmProposalSchema} from '@ofe/contracts/domain';
import {appStateSchema} from '@ofe/contracts/runtime';
import {client} from '../api';
import {Modal} from './Modal';

type Action=z.infer<typeof nativeActionSchema>;
type Feedback=z.infer<typeof feedbackSchema>;
export default function NativeWorkflows({state,onChange,accountId,callId,feedback,onFeedbackChange}:{state:AppState;onChange(state:AppState):void;accountId:string;callId?:string;feedback?:Feedback;onFeedbackChange?():void}){
  const [crmId,setCrmId]=useState(''),[githubId,setGithubId]=useState(''),[role,setRole]=useState(''),[issueType,setIssueType]=useState(''),[issueUrl,setIssueUrl]=useState(''),[body,setBody]=useState('');
  const [plan,setPlan]=useState<z.infer<typeof accountPlanSchema>|null>(null),[actions,setActions]=useState<Action[]>([]),[result,setResult]=useState<z.infer<typeof nativeSourceResultSchema>>(),[sourceJob,setSourceJob]=useState('');
  const [error,setError]=useState(''),[busy,setBusy]=useState(false),[selected,setSelected]=useState<Action>(),[proposals,setProposals]=useState<z.infer<typeof crmProposalSchema>[]>([]);
  useEffect(()=>{
    let active=true;void Promise.all([client.request(`/accounts/${accountId}/issue-plan`,accountPlanSchema.nullable()),client.request(`/native-actions?accountId=${accountId}`,z.array(nativeActionSchema))]).then(([plan,actions])=>{
      if(!active)return;if(plan.ok){setPlan(plan.value);setIssueUrl(plan.value?.url??'');}else setError(plan.error.message);if(actions.ok)setActions(actions.value);else setError(actions.error.message);
    });return()=>{active=false;};
  },[accountId]);
  async function reload(){
    const [plan,actions]=await Promise.all([client.request(`/accounts/${accountId}/issue-plan`,accountPlanSchema.nullable()),client.request(`/native-actions?accountId=${accountId}`,z.array(nativeActionSchema))]);
    if(plan.ok)setPlan(plan.value);else setError(plan.error.message);if(actions.ok)setActions(actions.value);else setError(actions.error.message);
  }
  async function run(purpose:NonNullable<RunRequest['native']>['purpose'],teamAction:'inspect'|'assign'|'unassign'='inspect'){
    setBusy(true);setError('');const runId=crypto.randomUUID();
    const response=await client.run({runId,threadId:crypto.randomUUID(),accountId,prompt:'Execute this explicitly selected, source-bound native workflow. No inferred identity or external-action retry.',connectorIds:[],workflow:'native-source',native:{purpose,connectorId:purpose.startsWith('crm-')?crmId:githubId,teamAction,role:role||undefined,issueUrl:purpose==='plan-verify'?issueUrl:undefined,expectedPlanVersion:purpose==='plan-verify'||purpose==='plan-note'?plan?.version??0:undefined,callId,feedbackId:feedback?.id,expectedFeedbackVersion:feedback?.version,issueType:issueType||undefined,body:body||undefined}});
    setBusy(false);
    if(response.ok){
      onChange(response.value);setSourceJob(runId);
      const parsed=nativeSourceResultSchema.safeParse(response.value.jobs.find(job=>job.id===runId)?.result?.native);
      if(parsed.success)setResult(parsed.data);else setError('The completed task returned no validated native workflow result.');
      if(purpose==='crm-lookup'){const loaded=await client.request(`/crm/proposals?accountId=${accountId}`,z.array(crmProposalSchema));if(loaded.ok)setProposals(loaded.value);else setError(loaded.error.message);}
      await reload();
    }else setError(response.error.message);
  }
  async function confirm(action:Action,reconcile=false){
    setBusy(true);setError('');
    const response=await client.run({runId:crypto.randomUUID(),threadId:crypto.randomUUID(),accountId,prompt:reconcile?'Reconcile this uncertain effect using native reads only; never repeat its write.':'Confirm the exact reviewed native action once.',connectorIds:[],workflow:'native-action',nativeAction:{id:action.id,expectedVersion:action.version,confirmed:true,reconcile}});
    setBusy(false);setSelected(undefined);await reload();
    if(response.ok){onChange(response.value);onFeedbackChange?.();}else setError(response.error.message);
  }
  async function apply(proposal:z.infer<typeof crmProposalSchema>,candidateId:string){
    setBusy(true);const response=await client.request(`/crm/proposals/${proposal.id}/reviews`,appStateSchema,'POST',{action:'apply',candidateId});setBusy(false);
    if(response.ok){onChange(response.value);setProposals(current=>current.filter(item=>item.id!==proposal.id));}else setError(response.error.message);
  }
  async function link(number:number){
    if(!feedback)return;setBusy(true);setError('');const response=await client.request(`/feedback/${feedback.id}/native-issue-links`,z.array(feedbackSchema),'POST',{jobId:sourceJob,issueNumber:number,expectedVersion:feedback.version});setBusy(false);
    if(response.ok)onFeedbackChange?.();else setError(response.error.message);
  }
  const readonly=busy||state.role==='viewer',account=state.workspace.accounts.find(account=>account.id===accountId);
  return <section className="panel panel-padding"><h3>{feedback?'Native issue search and reviewed publication':callId?'Publish only reviewed linked call notes':'Native CRM identity, team and account plan'}</h3><p className="help">Dedicated native source policies, not model-written queries. Reads still need exact approvals in Server tasks. Writes require this separate immutable preview plus exact transport approval, native confirmation and an audit. Uncertain actions are never automatically repeated.</p>{error&&<p role="alert" className="form-error">{error}</p>}
    {!callId&&!feedback&&<fieldset className="form-stack"><legend>Native Salesforce / {account?.name}</legend><label>Native CRM connection<select value={crmId} onChange={event=>{setCrmId(event.target.value);setResult(undefined);setRole('');}}><option value="">Choose your reviewed Salesforce API</option>{state.connectors.filter(connector=>connector.kind==='api'&&connector.api?.service==='salesforce'&&connector.enabled).map(connector=><option key={connector.id} value={connector.id}>{connector.label}</option>)}</select></label><div className="row-actions"><button type="button" className="button secondary" disabled={readonly||!crmId} onClick={()=>{void run('crm-lookup');}}>Look up exact native account</button><button type="button" className="button secondary" disabled={readonly||!crmId} onClick={()=>{void run('crm-commercial');}}>Verify native linked opportunities</button><button type="button" className="button secondary" disabled={readonly||!crmId} onClick={()=>{void run('crm-team');}}>Inspect native self and team roles</button></div>{result?.self&&<p>Native credential owner: {result.self.email} / {result.self.id}. Current own memberships: {result.members?.map(member=>member.role).join(', ')||'None observed'}.</p>}<label>Observed active native role<select value={role} onChange={event=>setRole(event.target.value)}><option value="">Inspect and choose a role</option>{result?.roles?.map(role=><option key={role}>{role}</option>)}</select></label><div className="row-actions"><button type="button" className="button secondary" disabled={readonly||!crmId||!role} onClick={()=>{void run('crm-team','assign');}}>Preview own account-team assignment</button><button type="button" className="button secondary" disabled={readonly||!crmId} onClick={()=>{void run('crm-team','unassign');}}>Preview own account-team removal</button></div></fieldset>}
    {proposals.filter(proposal=>proposal.status==='pending').map(proposal=><section key={proposal.id}><h4>Observed native account candidates</h4>{proposal.candidates.map(candidate=><p key={candidate.accountId}>{candidate.name} / {candidate.accountId} <button type="button" className="text-button" disabled={readonly} onClick={()=>{void apply(proposal,candidate.accountId);}}>Apply observed native identity</button></p>)}</section>)}
    <fieldset className="form-stack"><legend>{feedback?'Feedback repository scope':'Verified account-plan issue'}</legend><label>Native issue connection<select value={githubId} onChange={event=>{setGithubId(event.target.value);setResult(undefined);setIssueType('');}}><option value="">Choose your reviewed GitHub API</option>{state.connectors.filter(connector=>connector.kind==='api'&&connector.api?.service==='github'&&connector.enabled).map(connector=><option key={connector.id} value={connector.id}>{connector.label} / {connector.repository}</option>)}</select></label>
      {!feedback&&!callId&&<><label>Canonical account-plan issue URL<input type="url" value={issueUrl} onChange={event=>setIssueUrl(event.target.value)}/></label><button type="button" className="button secondary" disabled={readonly||!githubId||!issueUrl} onClick={()=>{void run('plan-verify');}}>Verify and save observed account-plan issue</button></>}
      {!feedback&&plan&&<p>Verified issue: {plan.title} / {plan.url} / version {plan.version}. Notes publication requires verification on your own selected connection.</p>}
      {feedback&&<><label>Observed native issue type<select value={issueType} onChange={event=>setIssueType(event.target.value)}><option value="">Classified body only / no native type selected</option>{result?.issueTypes?.map(type=><option key={type}>{type}</option>)}</select></label><button type="button" className="button secondary" disabled={readonly||!githubId} onClick={()=>{void run('feedback-search');}}>Find type-aware native issue matches</button>{result?.issues?.map(issue=><p key={issue.number}>{issue.title} / {issue.type??'No native type'} / {issue.url} <button type="button" className="text-button" disabled={readonly||!sourceJob} onClick={()=>{void link(issue.number);}}>Link this observed issue</button></p>)}</>}
      {(feedback||callId)&&<><label>Optional explicitly edited publication body<textarea rows={6} maxLength={11_800} value={body} onChange={event=>setBody(event.target.value)} placeholder="Leave blank to preview the current source-bound note or classified feedback. Review and redact before confirming."/></label><button type="button" className="button secondary" disabled={readonly||!githubId||Boolean(callId&&!plan)} onClick={()=>{void run(feedback?'feedback-issue':'plan-note');}}>{feedback?'Preview classified feedback issue creation':'Preview account-plan call-note comment'}</button></>}
    </fieldset>
    {result&&<p role="status">{result.coverage}</p>}
    <button type="button" className="text-button" disabled={busy} onClick={()=>{void reload();}}>Reload native action history</button>
    {actions.map(action=><article className="career-row" key={action.id}><div><strong>{action.title}</strong><p>{action.status} / version {action.version} / expires {action.expiresAt}</p>{action.error&&<p role="alert">{action.error}</p>}{action.result&&<details><summary>Native confirmation / audit result</summary><pre>{JSON.stringify(action.result,null,2)}</pre></details>}</div>{action.status==='ready'&&<button type="button" className="button secondary" disabled={readonly} onClick={()=>setSelected(action)}>Review exact native action</button>}{action.status==='unknown'&&<button type="button" className="button secondary" disabled={readonly} onClick={()=>{void confirm(action,true);}}>Reconcile native evidence without writing</button>}</article>)}
    {selected&&<Modal title="Confirm this exact native action" onClose={()=>setSelected(undefined)} busy={busy} wide><div className="form-stack"><p>{selected.title}</p><pre>{JSON.stringify(selected.preview,null,2)}</pre><p className="help">This exact action is single-use. Publication includes a unique visible-in-source reconciliation marker. Source/credential changes block dispatch; an uncertain result blocks duplicate previews until natively reconciled.</p><button type="button" className="button danger" disabled={readonly} onClick={()=>{void confirm(selected);}}>Confirm exact native action once</button></div></Modal>}
  </section>;
}
