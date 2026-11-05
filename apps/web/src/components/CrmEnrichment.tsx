import {lazy,Suspense,useEffect,useState,type FormEvent} from 'react';
import {z} from 'zod';
import type {Account,AppState} from '@ofe/contracts';
import {crmProposalSchema} from '@ofe/contracts/domain';
import {appStateSchema} from '@ofe/contracts/runtime';
import {client} from '../api';
import {Modal} from './Modal';

type Proposal=z.infer<typeof crmProposalSchema>;
const NativeWorkflows=lazy(()=>import('./NativeWorkflows'));
export function CrmEnrichment({account,state,onChange,onClose}:{account:Account;state:AppState;onChange(state:AppState):void;onClose():void}){
  const [connectorId,setConnectorId]=useState(account.crm?.connectorId??'');
  const [toolName,setToolName]=useState('');
  const [proposals,setProposals]=useState<Proposal[]>([]);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const connector=state.connectors.find((row)=>row.id===connectorId);
  const commercial=state.workspace.accounts.find(row=>row.id===account.id)?.commercial;
  useEffect(()=>{
    let active=true;void client.request(`/crm/proposals?accountId=${account.id}`,z.array(crmProposalSchema)).then((result)=>{if(!active)return;if(result.ok)setProposals(result.value);else setError(result.error.message);});
    return()=>{active=false;};
  },[account.id]);
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();const form=new FormData(event.currentTarget);const text=(name:string)=>String(form.get(name)??'');
    setBusy(true);setError('');
    const result=await client.run({
      runId:crypto.randomUUID(),threadId:crypto.randomUUID(),accountId:account.id,prompt:'Look up the selected CRM account using saved identity and observed fields only.',
      connectorIds:[connectorId],workflow:'crm-enrich',
      integration:{connectorId,toolName,lookupParameter:text('parameter'),mapping:{
        recordsPath:text('recordsPath'),idPath:text('idPath'),namePath:text('namePath'),
        revenuePath:text('revenuePath')||undefined,currencyPath:text('currencyPath')||undefined,
        websitePath:text('websitePath')||undefined,accountUrlPath:text('accountUrlPath')||undefined,
      }},
    });
    setBusy(false);
    if(result.ok)onChange(result.value);else setError(result.error.message);
    const loaded=await client.request(`/crm/proposals?accountId=${account.id}`,z.array(crmProposalSchema));
    if(loaded.ok)setProposals(loaded.value);else setError(loaded.error.message);
  }
  async function review(proposal:Proposal,action:'apply'|'discard',candidateId?:string){
    setBusy(true);setError('');
    const result=await client.request(`/crm/proposals/${proposal.id}/reviews`,appStateSchema,'POST',{action,candidateId});
    setBusy(false);if(result.ok){onChange(result.value);setProposals((rows)=>rows.map((row)=>row.id===proposal.id?{...row,status:action==='apply'?'applied':'discarded'}:row));}else setError(result.error.message);
  }
  return<Modal title={`Enrich ${account.name} from CRM`} onClose={onClose} busy={busy} wide>
    <div className="form-stack">
      <p className="help">Choose a structured account-lookup API or MCP operation and map its observed JSON fields. Paired equivalent operations prefer API. The lookup value comes from this saved account, never notes or transcripts. Execution needs exact approval; applying changes is a second explicit action.</p>
      <a href="/?view=discovery">Commercial verification and remote source profiles</a>
      <Suspense fallback={<p role="status">Loading native account workflows...</p>}><NativeWorkflows state={state} onChange={onChange} accountId={account.id}/></Suspense>
      {commercial&&<section className="panel panel-padding"><h3>Verified commercial snapshot</h3><p>Observed {commercial.verifiedAt} / CRM account {commercial.accountId}</p><p>Paid seats: {commercial.paidSeats??'Not observed'} / Tier: {commercial.tier??'Not observed'} / Segment: {commercial.segment??'Not observed'}</p>{Object.entries(commercial.totals).map(([currency,amount])=><p key={currency}>Linked opportunity value: {amount} {currency}</p>)}<details><summary>Source opportunity and milestone proof</summary><pre>{JSON.stringify(commercial.opportunities,null,2)}</pre></details></section>}
      {error&&<p className="form-error" role="alert">{error}</p>}
      <form className="form-stack" onSubmit={(event)=>{void submit(event);}}>
        <label>CRM connection<select value={connectorId} required disabled={busy} onChange={(event)=>{setConnectorId(event.target.value);setToolName('');}}><option value="">Choose an API or MCP connection</option>{state.connectors.filter((row)=>(row.kind==='mcp'||row.kind==='api')&&row.enabled).map((row)=><option key={row.id} value={row.id}>{row.label} / {row.kind.toUpperCase()}</option>)}</select></label>
        <label>Allowed account lookup tool<select value={toolName} required disabled={busy} onChange={(event)=>setToolName(event.target.value)}><option value="">Choose a tool</option>{connector?.allowedTools.map((name)=><option key={name} value={name}>{name}</option>)}</select></label>
        <label>Lookup parameter name<input name="parameter" required pattern="[A-Za-z_][A-Za-z0-9_]*" placeholder="accountName" disabled={busy}/><span className="help">Value: {account.crm?.connectorId===connectorId?account.crm.accountId:account.name}. Query/SQL templates are not generated.</span></label>
        <details><summary>Map the tool's JSON response</summary><div className="form-stack">
          <label>Records path (blank for the root)<input name="recordsPath" placeholder="records" disabled={busy}/></label>
          <div className="form-row"><label>Account ID field path<input name="idPath" required defaultValue="id" disabled={busy}/></label><label>Account name field path<input name="namePath" required defaultValue="name" disabled={busy}/></label></div>
          <div className="form-row"><label>Recurring revenue field path (optional)<input name="revenuePath" placeholder="annualRevenue" disabled={busy}/></label><label>Currency field path (required for amounts)<input name="currencyPath" placeholder="currency" disabled={busy}/></label></div>
          <div className="form-row"><label>Website field path (optional)<input name="websitePath" placeholder="website" disabled={busy}/></label><label>CRM account URL field path (optional)<input name="accountUrlPath" placeholder="url" disabled={busy}/></label></div>
        </div></details>
        <button className="button" type="submit" disabled={busy||!connectorId||!toolName}>{busy?'Waiting for source / approval...':'Preview CRM enrichment'}</button>
      </form>
      {proposals.filter((row)=>row.status==='pending').map((proposal)=><section className="panel" key={proposal.id}><div className="panel-heading"><h3>Observed account candidates</h3><button className="text-button" type="button" disabled={busy} onClick={()=>{void review(proposal,'discard');}}>Discard proposal</button></div><div className="panel-padding">
        <p className="help">Applying publishes these observed fields to the shared workspace. A newer account edit blocks stale results. Monetary values are applied only with an observed currency; no estimate is substituted.</p>
        {proposal.candidates.map((candidate)=><article className="career-row" key={candidate.accountId}><div><strong>{candidate.name}</strong><p><code>{candidate.accountId}</code></p>{candidate.annualRevenue!==undefined&&<p>ARR {candidate.annualRevenue} {candidate.currency??'currency unavailable'}</p>}{candidate.website&&<p>{candidate.website}</p>}</div><button className="button" type="button" disabled={busy} onClick={()=>{void review(proposal,'apply',candidate.accountId);}}>Apply this CRM account</button></article>)}
      </div></section>)}
    </div>
  </Modal>;
}
