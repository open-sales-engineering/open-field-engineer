import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {z} from 'zod';
import type {PoolClient} from 'pg';
import {accountSchema,connectorConfigSchema,type RunRequest} from '@ofe/contracts';
import {discoveredToolSchema} from '@ofe/contracts/runtime';
import {ticketSourceProfileSchema,ticketSourceSchema,ticketSourceSaveSchema,ticketSnapshotSchema,zendeskTicketSchema,type TicketSourceProfile,type IntegrationExecution} from '@ofe/contracts/domain';
import {WorkspaceRepository,sameConfigurationTarget} from './repository.js';
import {requireWrite} from './database.js';
import {OperationError} from './errors.js';
import {sourceField} from './source-fields.js';

const sourceRowSchema=z.object({
  id:z.uuid(),account_id:z.uuid(),version:z.number().int().positive(),profile:ticketSourceProfileSchema,
  configuration_target:connectorConfigSchema,snapshot:ticketSnapshotSchema.nullable(),
});
type SourceRow=z.infer<typeof sourceRowSchema>;
const publicSource=(row:SourceRow)=>ticketSourceSchema.parse({id:row.id,accountId:row.account_id,version:row.version,profile:row.profile,snapshot:row.snapshot});
const positiveId=(value:unknown)=>typeof value==='number'&&Number.isSafeInteger(value)&&value>0?String(value):typeof value==='string'?value:undefined;

export function ticketArguments(profile:TicketSourceProfile):Record<string,unknown>{
  let value:string|number=profile.organizationId;
  if(profile.lookupMode==='number'){
    value=Number(profile.organizationId);
    if(!Number.isSafeInteger(value))throw new OperationError('OFE_TICKET_ID','This organization ID needs a text lookup argument to avoid losing precision.');
  }else if(profile.lookupMode==='search')value=`type:ticket organization:"${profile.organizationName}"`;
  const args={...profile.extraArguments,[profile.lookupParameter]:value};
  if(Buffer.byteLength(JSON.stringify(args))>12_000)throw new OperationError('OFE_TOOL_ARGUMENTS','Ticket lookup arguments exceed 12 KB. Narrow the additional arguments.');
  return args;
}

export function readTickets(profile:TicketSourceProfile,output:string){
  if(Buffer.byteLength(output)>500_000)throw new OperationError('OFE_TICKET_SIZE','The ticket response exceeds 500 KB. Narrow the page or lookup.',413);
  let data:unknown;
  try{data=JSON.parse(output);}catch{throw new OperationError('OFE_TICKET_FORMAT','The ticket tool must return structured JSON, not a generated summary. Check the response mapping.',502);}
  const rows=sourceField(data,profile.mapping.recordsPath);
  if(!Array.isArray(rows))throw new OperationError('OFE_TICKET_FORMAT','The configured records path must identify a JSON array. No ticket fields were guessed.',502);
  if(rows.length>500)throw new OperationError('OFE_TICKET_SIZE','A ticket snapshot supports at most 500 records. Narrow the MCP page; nothing was truncated.',413);
  const tickets=rows.map((row:unknown)=>{
    const field=(path:string|undefined)=>path?sourceField(row,path):undefined;
    const organizationId=positiveId(field(profile.mapping.organizationIdPath));
    if(organizationId!==profile.organizationId)throw new OperationError('OFE_TICKET_SCOPE','The source returned a ticket without the selected Zendesk organization ID. No new snapshot was saved. Check the lookup and organization mapping.',409);
    const id=positiveId(field(profile.mapping.idPath));
    const assignee=field(profile.mapping.assigneePath);
    const parsed=zendeskTicketSchema.safeParse({
      id,organizationId,subject:field(profile.mapping.subjectPath),status:field(profile.mapping.statusPath),
      priority:field(profile.mapping.priorityPath)??null,
      assignee:typeof assignee==='number'&&Number.isSafeInteger(assignee)?String(assignee):assignee??null,
      updatedAt:field(profile.mapping.updatedAtPath)??null,
      url:`${new URL(profile.zendeskUrl).origin}/agent/tickets/${encodeURIComponent(id??'')}`,
    });
    if(!parsed.success)throw new OperationError('OFE_TICKET_FORMAT','Observed ticket fields do not match the saved mapping. Check IDs, subject, status, priority and timestamp fields; no values were invented.',502);
    return parsed.data;
  });
  if(new Set(tickets.map(ticket=>ticket.id)).size!==tickets.length)throw new OperationError('OFE_TICKET_FORMAT','The source returned duplicate ticket IDs. Correct the lookup before saving a snapshot.',502);
  return tickets;
}

export class TicketService{
  constructor(readonly repository:WorkspaceRepository){}
  private scope(){return[this.repository.principal.workspaceId,this.repository.principal.user.id];}
  private async account(client:PoolClient,accountId:string){
    const result=await client.query('SELECT body FROM accounts WHERE workspace_id=$1 AND id=$2',[this.repository.principal.workspaceId,accountId]);
    if(!result.rowCount)throw new OperationError('OFE_NOT_FOUND','Customer not found in this workspace.',404);
    return accountSchema.parse(result.rows[0]?.body);
  }
  private async connection(client:PoolClient,id:string,toolName?:string){
    const rows=await client.query("SELECT body,discovered_tools FROM configurations WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND kind='connector'",[...this.scope(),id]);
    if(!rows.rowCount)throw new OperationError('OFE_NOT_FOUND','Zendesk integration connection not found for this user.',404);
    const config=connectorConfigSchema.parse(rows.rows[0]?.body);
    if(!['mcp','api'].includes(config.kind)||!config.enabled)throw new OperationError('OFE_TICKET_CONNECTION','Select an enabled API or MCP connection in Settings.',409);
    const tools=z.array(discoveredToolSchema).parse(rows.rows[0]?.discovered_tools).filter(tool=>config.allowedTools.includes(tool.name)&&tool.readOnlyHint&&!tool.destructiveHint&&!tool.unsupportedReason);
    if(toolName&&!tools.some(tool=>tool.name===toolName))throw new OperationError('OFE_TICKET_READ_TOOL','Choose an explicitly allowed, declared read-only ticket lookup tool. Rediscover and review changed tools in Settings.',403);
    return{config,tools};
  }
  async tools(connectorId:string){
    return this.repository.transaction(async client=>(await this.connection(client,connectorId)).tools);
  }
  async get(accountId:string){
    return this.repository.transaction(async client=>{
      await this.account(client,accountId);
      const rows=await client.query('SELECT * FROM ticket_sources WHERE workspace_id=$1 AND user_id=$2 AND account_id=$3',[...this.scope(),accountId]);
      return{source:rows.rowCount?publicSource(sourceRowSchema.parse(rows.rows[0])):null};
    });
  }
  async save(accountId:string,input:unknown){
    const data=ticketSourceSaveSchema.parse(input);ticketArguments(data.profile);
    return this.repository.transaction(async client=>{
      requireWrite(this.repository.principal);await this.account(client,accountId);
      const {config}=await this.connection(client,data.profile.connectorId,data.profile.toolName);
      const existing=await client.query('SELECT id,version FROM ticket_sources WHERE workspace_id=$1 AND user_id=$2 AND account_id=$3 FOR UPDATE',[...this.scope(),accountId]);
      const previous=existing.rows[0];
      if(previous?(previous.id!==data.sourceId||previous.version!==data.expectedVersion):data.expectedVersion!==0)throw new OperationError('OFE_TICKET_STALE','The ticket source changed. Reload this customer before saving.',409);
      const result=await client.query(`
        INSERT INTO ticket_sources(workspace_id,user_id,id,account_id,connector_id,profile,configuration_target)
        VALUES($1,$2,$3,$4,$5,$6,$7)
        ON CONFLICT(workspace_id,user_id,account_id) DO UPDATE SET
          connector_id=excluded.connector_id,profile=excluded.profile,configuration_target=excluded.configuration_target,
          version=ticket_sources.version+1,snapshot=NULL,updated_at=now()
        RETURNING *
      `,[...this.scope(),previous?.id??randomUUID(),accountId,config.id,data.profile,config]);
      return{source:publicSource(sourceRowSchema.parse(result.rows[0]))};
    },true);
  }
  async remove(accountId:string,input:unknown){
    const data=z.object({sourceId:z.uuid(),expectedVersion:z.number().int().positive()}).strict().parse(input);
    await this.repository.transaction(async client=>{
      requireWrite(this.repository.principal);await this.account(client,accountId);
      const result=await client.query('DELETE FROM ticket_sources WHERE workspace_id=$1 AND user_id=$2 AND account_id=$3 AND id=$4 AND version=$5',[...this.scope(),accountId,data.sourceId,data.expectedVersion]);
      if(!result.rowCount)throw new OperationError('OFE_TICKET_STALE','The ticket source changed. Reload this customer before clearing it.',409);
    },true);
    return{source:null};
  }
  async prepare(request:RunRequest){
    const {accountId,ticketSource:expected}=request;
    if(!accountId||!expected||request.integration)throw new OperationError('OFE_TICKET_SCOPE','Ticket fetching requires a customer and the saved ticket source identity/version, not arbitrary tool arguments.');
    return this.repository.transaction(async client=>{
      requireWrite(this.repository.principal);
      const account=await this.account(client,accountId);
      const rows=await client.query('SELECT * FROM ticket_sources WHERE workspace_id=$1 AND user_id=$2 AND account_id=$3',[...this.scope(),account.id]);
      if(!rows.rowCount)throw new OperationError('OFE_TICKET_SOURCE',"Save this customer's Zendesk ticket mapping first.",409);
      const ticketSource=sourceRowSchema.parse(rows.rows[0]);
      if(ticketSource.id!==expected.sourceId||ticketSource.version!==expected.expectedVersion)throw new OperationError('OFE_TICKET_STALE','The ticket source changed. Reload before fetching.',409);
      const {config}=await this.connection(client,ticketSource.profile.connectorId,ticketSource.profile.toolName);
      if(!sameConfigurationTarget(config,ticketSource.configuration_target))throw new OperationError('OFE_TICKET_STALE','The connection destination or authentication target changed. Review and save the Zendesk ticket mapping again.',409);
      return{config,account,args:ticketArguments(ticketSource.profile),ticketSource};
    });
  }
  async complete(request:RunRequest,context:Awaited<ReturnType<TicketService['prepare']>>,output:string,execution?:IntegrationExecution){
    const tickets=readTickets(context.ticketSource.profile,output);
    const snapshot=ticketSnapshotSchema.parse({
      runId:request.runId,fetchedAt:new Date().toISOString(),tickets,execution,
      coverage:'One explicitly approved integration response; not an exhaustive Zendesk inventory. No automatic pagination. Archived or unreturned tickets may be missing.',
    });
    await this.repository.transaction(async client=>{
      requireWrite(this.repository.principal);
      const job=await client.query("SELECT id FROM jobs WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND status='running' AND cancellation_requested=false AND lease_expires_at>now() FOR UPDATE",[...this.scope(),request.runId]);
      if(!job.rowCount)throw new OperationError('OFE_CANCELLED','Ticket fetching was cancelled. No new snapshot was saved.',409);
      const account=await this.account(client,context.account.id);
      if(account.updatedAt!==context.account.updatedAt)throw new OperationError('OFE_TICKET_STALE','The customer changed during fetching. Fetch again against its current record.',409);
      const {config}=await this.connection(client,context.config.id,context.ticketSource.profile.toolName);
      if(!sameConfigurationTarget(config,context.config)||!isDeepStrictEqual(config.apiAlternatives,context.config.apiAlternatives))throw new OperationError('OFE_TICKET_STALE','The source connection or API routing changed during fetching. Review it before retrying.',409);
      const result=await client.query(`
        UPDATE ticket_sources SET snapshot=$6,version=version+1,updated_at=now()
        WHERE workspace_id=$1 AND user_id=$2 AND account_id=$3 AND id=$4 AND version=$5 RETURNING id
      `,[...this.scope(),account.id,context.ticketSource.id,context.ticketSource.version,snapshot]);
      if(!result.rowCount)throw new OperationError('OFE_TICKET_STALE','The saved ticket source changed during fetching. The previous snapshot was kept.',409);
      await client.query("UPDATE jobs SET status='completed',result=$4,progress='Zendesk ticket snapshot saved',updated_at=now() WHERE workspace_id=$1 AND user_id=$2 AND id=$3",[...this.scope(),request.runId,{accountId:account.id,ticketSourceId:context.ticketSource.id,ticketCount:tickets.length,fetchedAt:snapshot.fetchedAt}]);
      await client.query("INSERT INTO audit_events(workspace_id,user_id,action,target_id) VALUES($1,$2,'tickets.fetched',$3)",[...this.scope(),context.ticketSource.id]);
    },true);
  }
}
