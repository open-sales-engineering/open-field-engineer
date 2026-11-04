import {randomUUID,createHash} from 'node:crypto';
import {z} from 'zod';
import {accountSchema,type RunRequest,type RunEvent} from '@ofe/contracts';
import {WorkspaceRepository} from './repository.js';
import {CredentialResolver} from './credentials.js';
import {openExternalTools} from './connectors.js';
import {boundedText,resolveInvocation,type ExposedTool} from './context.js';
import {OperationError} from './errors.js';
import {requireWrite} from './database.js';
import {crmCandidateSchema as candidateSchema,crmProposalSchema as integrationProposalSchema} from '@ofe/contracts/domain';
import {sourceField as atPath} from './source-fields.js';
import {TicketService} from './tickets.js';
import type {IntegrationExecution} from '@ofe/contracts/domain';

const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export class IntegrationWorkflowService{
  constructor(readonly repository:WorkspaceRepository){}
  async prepare(request:RunRequest){
    if(request.workflow==='zendesk-tickets')return new TicketService(this.repository).prepare(request);
    requireWrite(this.repository.principal);
    if(!request.integration)throw new OperationError('OFE_INTEGRATION','Choose an MCP server and tool.');
    const config=await this.repository.getConnector(request.integration.connectorId);
    if(!config||!['mcp','api'].includes(config.kind)||!config.enabled)throw new OperationError('OFE_INTEGRATION','The selected MCP/API connection is unavailable or disabled.',409);
    if(!config.allowedTools.includes(request.integration.toolName))throw new OperationError('OFE_TOOL_PERMISSION','The selected tool has not been allowed for this connection.',403);
    if(request.workflow==='crm-enrich'){
      if(!request.accountId||!request.integration.lookupParameter||!request.integration.mapping)throw new OperationError('OFE_CRM_SCOPE','CRM enrichment requires a selected account, lookup parameter and observed field mapping.');
      const account=(await this.repository.snapshot()).accounts.find((row)=>row.id===request.accountId);
      if(!account)throw new OperationError('OFE_NOT_FOUND','Account not found.',404);
      if(request.integration.arguments&&Object.keys(request.integration.arguments).length)throw new OperationError('OFE_CRM_SCOPE','CRM lookup arguments are derived from the saved account, not arbitrary supplied text.');
      return{config,account,args:{[request.integration.lookupParameter]:account.crm?.connectorId===config.id?account.crm.accountId:account.name}};
    }
    return{config,account:undefined,args:request.integration.arguments??{}};
  }
  async proposals(accountId?:string){
    return this.repository.transaction(async(client)=>{
      const result=await client.query('SELECT * FROM integration_proposals WHERE workspace_id=$1 AND user_id=$2 AND ($3::uuid IS NULL OR account_id=$3) ORDER BY created_at DESC LIMIT 100',[this.repository.principal.workspaceId,this.repository.principal.user.id,accountId??null]);
      return result.rows.map((row)=>integrationProposalSchema.parse({
        id:row.id,accountId:row.account_id,connectorId:row.connector_id,status:row.status,
        candidates:row.body.candidates,createdAt:new Date(row.created_at).toISOString(),
      }));
    });
  }
  async review(id:string,input:unknown){
    requireWrite(this.repository.principal);
    const decision=z.object({action:z.enum(['apply','discard']),candidateId:z.string().max(200).optional()}).strict().parse(input);
    await this.repository.transaction(async(client)=>{
      const rows=await client.query('SELECT * FROM integration_proposals WHERE workspace_id=$1 AND user_id=$2 AND id=$3 FOR UPDATE',[this.repository.principal.workspaceId,this.repository.principal.user.id,id]);
      if(!rows.rowCount)throw new OperationError('OFE_NOT_FOUND','Enrichment proposal not found.',404);
      const row=z.object({account_id:z.uuid(),connector_id:z.uuid(),base_account_hash:z.string(),status:z.string(),body:z.object({candidates:z.array(candidateSchema)})}).parse(rows.rows[0]);
      if(row.status!=='pending')throw new OperationError('OFE_CRM_STALE','This enrichment proposal was already reviewed.',409);
      if(decision.action==='apply'){
        const accountRows=await client.query('SELECT body FROM accounts WHERE workspace_id=$1 AND id=$2 FOR UPDATE',[this.repository.principal.workspaceId,row.account_id]);
        if(!accountRows.rowCount)throw new OperationError('OFE_NOT_FOUND','Account not found.',404);
        const account=accountSchema.parse(accountRows.rows[0]?.body);
        if(digest(account)!==row.base_account_hash)throw new OperationError('OFE_CRM_STALE','The account changed during enrichment. Run enrichment again before applying.',409);
        const candidate=row.body.candidates.find((entry)=>entry.accountId===decision.candidateId);
        if(!candidate)throw new OperationError('OFE_CRM_SELECTION','Select one observed CRM account before applying.');
        const updated=accountSchema.parse({
          ...account,
          ...(candidate.annualRevenue!==undefined&&candidate.currency?{annualRevenue:candidate.annualRevenue,currency:candidate.currency}:{}),
          ...(candidate.website?{website:candidate.website}:{}),
          crm:{connectorId:row.connector_id,accountId:candidate.accountId,accountUrl:candidate.accountUrl,verifiedAt:new Date().toISOString()},
          commercial:account.crm?.connectorId===row.connector_id&&account.crm.accountId===candidate.accountId?account.commercial:undefined,
          updatedAt:new Date().toISOString(),
        });
        await client.query('UPDATE accounts SET body=$3,updated_at=now() WHERE workspace_id=$1 AND id=$2',[this.repository.principal.workspaceId,row.account_id,updated]);
      }
      await client.query('UPDATE integration_proposals SET status=$4,updated_at=now() WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[this.repository.principal.workspaceId,this.repository.principal.user.id,id,decision.action==='apply'?'applied':'discarded']);
      await client.query("INSERT INTO audit_events(workspace_id,user_id,action,target_id) VALUES($1,$2,$3,$4)",[this.repository.principal.workspaceId,this.repository.principal.user.id,decision.action==='apply'?'crm.enrichment.applied':'crm.enrichment.discarded',id]);
    },true);
  }
  async saveResult(request:RunRequest,context:Awaited<ReturnType<IntegrationWorkflowService['prepare']>>,output:string,execution?:IntegrationExecution){
    if('ticketSource'in context){
      await new TicketService(this.repository).complete(request,context,output,execution);return;
    }
    let proposalId:string|undefined;
    await this.repository.transaction(async(client)=>{
      const job=await client.query("SELECT id FROM jobs WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND status='running' AND cancellation_requested=false AND lease_expires_at>now() FOR UPDATE",[this.repository.principal.workspaceId,this.repository.principal.user.id,request.runId]);
      if(!job.rowCount)throw new OperationError('OFE_CANCELLED','Integration task was cancelled.',409);
      if(request.workflow==='crm-enrich'){
        const mapping=request.integration?.mapping;
        if(!mapping||!context.account)throw new OperationError('OFE_CRM_MAPPING','CRM mapping is missing.');
        let body:unknown;
        try{body=JSON.parse(output);}catch{throw new OperationError('OFE_CRM_FORMAT','This CRM tool did not return JSON data. Select a structured account lookup tool; no fields were guessed.',502);}
        const extracted=atPath(body,mapping.recordsPath);
        const rows=Array.isArray(extracted)?extracted:[extracted];
        if(!rows.length||rows.length>30)throw new OperationError('OFE_CRM_RESULTS','The lookup returned zero or too many candidates. Narrow the lookup.',409);
        const candidates=rows.map((entry)=>{
          const annualRevenue=mapping.revenuePath?atPath(entry,mapping.revenuePath):undefined;
          const currency=mapping.currencyPath?atPath(entry,mapping.currencyPath):undefined;
          const observed=candidateSchema.safeParse({
            accountId:atPath(entry,mapping.idPath),name:atPath(entry,mapping.namePath),
            ...(typeof annualRevenue==='number'&&typeof currency==='string'?{annualRevenue,currency}:{}),
            website:mapping.websitePath?atPath(entry,mapping.websitePath):undefined,
            accountUrl:mapping.accountUrlPath?atPath(entry,mapping.accountUrlPath):undefined,
          });
          if(!observed.success)throw new OperationError('OFE_CRM_FORMAT','Observed CRM fields do not match the mapping. Check the source field paths; no fields were guessed.',502);
          return observed.data;
        });
        if(new Set(candidates.map((entry)=>entry.accountId)).size!==candidates.length)throw new OperationError('OFE_CRM_AMBIGUOUS','The CRM returned duplicate account identities. Correct the lookup before applying.',409);
        proposalId=randomUUID();
        await client.query('INSERT INTO integration_proposals(workspace_id,user_id,id,account_id,connector_id,base_account_hash,body) VALUES($1,$2,$3,$4,$5,$6,$7)',[this.repository.principal.workspaceId,this.repository.principal.user.id,proposalId,context.account.id,context.config.id,digest(context.account),{candidates}]);
      }
      await client.query("UPDATE jobs SET status='completed',result=$4,progress=$5,updated_at=now() WHERE workspace_id=$1 AND user_id=$2 AND id=$3",[this.repository.principal.workspaceId,this.repository.principal.user.id,request.runId,proposalId?{proposalId,execution}:{toolOutput:boundedText(output),execution},proposalId?'CRM enrichment ready for review':'Integration operation completed']);
    },true);
  }
}
export class IntegrationRunner{
  private readonly controller=new AbortController();
  constructor(private readonly service:IntegrationWorkflowService,private readonly request:RunRequest,private readonly emit:(event:RunEvent)=>Promise<void>,private readonly approve:(tool:ExposedTool,args:Record<string,unknown>,signal:AbortSignal)=>Promise<void>){}
  cancelAll(){this.controller.abort();}
  invalidateRecord(id:string){if(id===this.request.accountId)this.cancelAll();}
  invalidateProvider(){}
  invalidateConnector(id:string){if(id===this.request.integration?.connectorId||this.request.connectorIds.includes(id))this.cancelAll();}
  async run(request:RunRequest){
    const context=await this.service.prepare(request);
    const signal=AbortSignal.any([this.controller.signal,AbortSignal.timeout(300_000)]);
    await this.emit({runId:request.runId,type:'progress',message:'Preparing the selected integration operation...'});
    const toolName='ticketSource'in context?context.ticketSource.profile.toolName:request.integration!.toolName;
    const session=await openExternalTools([{...context.config,allowedTools:[toolName]}],new CredentialResolver(this.service.repository),signal);
    let output:string;let execution:IntegrationExecution|undefined;
    try{
      const selected=session.tools[0];if(!selected)throw new OperationError('OFE_TOOL_PERMISSION','The selected integration operation is unavailable.',409);
      const {tool,argumentsValue}=await resolveInvocation(selected,context.args,signal);
      execution={transport:tool.transport??'mcp',connectorId:tool.connectorId??context.config.id,operationName:tool.operationName??tool.displayName??tool.name};
      if(request.workflow==='zendesk-tickets'&&!tool.readOnlyHint)throw new OperationError('OFE_TICKET_READ_TOOL','Ticket fetching requires a live, declared read-only MCP tool.',403);
      if(Buffer.byteLength(JSON.stringify(context.args))>12_000)throw new OperationError('OFE_TOOL_ARGUMENTS','Tool arguments exceed the allowed budget.');
      await this.approve(tool,argumentsValue,signal);
      if('ticketSource'in context){
        const current=await this.service.prepare(request);
        if(current.account?.updatedAt!==context.account.updatedAt)throw new OperationError('OFE_TICKET_STALE','The customer changed while waiting for approval. Fetch again against its current record.',409);
      }
      signal.throwIfAborted();
      await this.emit({runId:request.runId,type:'progress',message:'Reading the explicitly approved source...'});
      output=await tool.execute(argumentsValue,signal);
      if(Buffer.byteLength(output)>500_000)throw new OperationError(request.workflow==='zendesk-tickets'?'OFE_TICKET_SIZE':'OFE_CRM_SIZE','The source response is too large. Narrow the lookup.',413);
    }finally{await session.close();}
    signal.throwIfAborted();
    await this.service.saveResult(request,context,output,execution);
  }
}
