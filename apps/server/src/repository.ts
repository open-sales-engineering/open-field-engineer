import { randomUUID } from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import { z } from 'zod';
import type { PoolClient } from 'pg';
import {
  accountSchema, artifactSchema, connectorConfigSchema, engagementSchema, mutationSchema,
  opportunitySchema, providerConfigSchema, secretHeaderValuesSchema, taskSchema, threadSchema, workspaceSchema,
  type AppState, type ConnectorConfig, type DiscoveredTool, type Entity, type Mutation,
  type ProviderConfig, type Thread, type Workspace,
} from '@ofe/contracts';
import { Database, requireWrite,requireLiveWorkspace, type Principal } from './database.js';
import { SecretBox } from './cryptography.js';
import { OperationError } from './errors.js';
import type { ServerConfig } from './config.js';
import {CatalogService,resolveCallTopic} from './catalog.js';
import {CompanyService} from './company.js';
import {storedSignIn} from './mcp-oauth.js';
import {catalogFields,catalogRecordSchema,uiPreferencesSchema,APP_VERSION} from '@ofe/contracts/domain';
import {join} from 'node:path';

const configRowSchema = z.object({
  id: z.uuid(), kind: z.enum(['provider', 'connector']), body: z.unknown(),
  discovered_tools: z.array(z.unknown()), discovery_fingerprint: z.string().nullable(),
});
const secretSchema = z.object({ ciphertext: z.string() });
const configurationTargetSchema=z.object({
  kind:z.string(),url:z.string().optional(),baseUrl:z.string().optional(),authMode:z.string().optional(),oauth:z.unknown().optional(),
  api:z.unknown().optional(),auth:z.unknown().optional(),
});
export function sameConfigurationTarget(left:ProviderConfig|ConnectorConfig,right:ProviderConfig|ConnectorConfig){
  return isDeepStrictEqual(configurationTargetSchema.parse(left),configurationTargetSchema.parse(right));
}

export class WorkspaceRepository {
  constructor(
    readonly database: Database,
    readonly principal: Principal,
    readonly secrets: SecretBox,
    readonly config: ServerConfig,
  ) {}

  get dataDirectory(){
    return join(this.config.dataDirectory,'workspaces',this.principal.workspaceId,...this.principal.demo?['demo',String(this.principal.demo.generation)]:[]);
  }
  async transaction<T>(action: (client: PoolClient) => Promise<T>, mutation = false): Promise<T> {
    return this.database.transaction(this.principal, async (client) => {
      if (mutation) await client.query('SELECT id FROM workspaces WHERE id=$1 FOR UPDATE', [this.principal.workspaceId]);
      const result = await action(client);
      if (mutation) await client.query('UPDATE workspaces SET revision=revision+1,updated_at=now() WHERE id=$1', [this.principal.workspaceId]);
      return result;
    });
  }
  async snapshotWith(client: PoolClient): Promise<Workspace> {
    const scope = this.principal.workspaceId;
    const accounts = await client.query('SELECT body FROM accounts WHERE workspace_id=$1 ORDER BY updated_at DESC,id', [scope]);
    const entries = await client.query('SELECT kind,body FROM entries WHERE workspace_id=$1 ORDER BY updated_at DESC,id', [scope]);
    const revision = await client.query('SELECT revision::integer AS revision FROM workspaces WHERE id=$1', [scope]);
    const rows = z.array(z.object({ kind: z.string(), body: z.unknown() })).parse(entries.rows);
    const record = (kind: string) => rows.filter((row) => row.kind === kind).map((row) => row.body);
    return workspaceSchema.parse({
      revision: revision.rows[0]?.revision,
      accounts: accounts.rows.map((row) => row.body),
      opportunities: record('opportunity'), engagements: record('engagement'),
      tasks: record('task'), artifacts: record('artifact'), threads: record('thread'),
    });
  }
  async snapshot(): Promise<Workspace> { return this.transaction((client) => this.snapshotWith(client)); }

  private async account(client: PoolClient, id: string | undefined): Promise<void> {
    if (!id) return;
    const result = await client.query('SELECT id FROM accounts WHERE workspace_id=$1 AND id=$2', [this.principal.workspaceId, id]);
    if (!result.rowCount) throw new OperationError('OFE_NOT_FOUND', 'Account not found in this workspace.', 404);
  }
  private async entry(client: PoolClient, kind: Exclude<Entity, 'account'>, record: { id: string; accountId?: string }, privateOwner = false): Promise<void> {
    await this.account(client, record.accountId);
    const existing = await client.query('SELECT kind,owner_id FROM entries WHERE workspace_id=$1 AND id=$2 FOR UPDATE', [this.principal.workspaceId, record.id]);
    if (existing.rowCount && existing.rows[0]?.kind !== kind) throw new OperationError('OFE_CONFLICT', 'The identifier belongs to another record type.', 409);
    if(privateOwner&&existing.rowCount&&existing.rows[0]?.owner_id!==this.principal.user.id)throw new OperationError('OFE_SCOPE','A shared record cannot be relabeled as private research. Create a new private draft instead.',409);
    await client.query(`
      INSERT INTO entries(workspace_id,id,kind,account_id,owner_id,body,created_by)
      VALUES($1,$2,$3,$4,$5,$6,$7)
      ON CONFLICT(workspace_id,id) DO UPDATE SET account_id=excluded.account_id,body=excluded.body,updated_at=now()
    `, [this.principal.workspaceId, record.id, kind, record.accountId ?? null, privateOwner ? this.principal.user.id : null, record, this.principal.user.id]);
  }

  async mutate(input: Mutation): Promise<Workspace> {
    requireWrite(this.principal);
    const mutation = mutationSchema.parse(input);
    await this.transaction(async (client) => {
      if (mutation.type === 'delete') {
        if(mutation.entity==='engagement'&&(await client.query('SELECT 1 FROM demo_records WHERE workspace_id=$1 AND call_id=$2 LIMIT 1',[this.principal.workspaceId,mutation.id])).rowCount)throw new OperationError('OFE_DEMO_CALL_LINK','This call has linked demos. Reassign or delete those demo records before deleting the call.',409);
        if(mutation.entity==='account')await client.query('INSERT INTO vault_tombstones(workspace_id,path) SELECT workspace_id,path FROM workspace_documents WHERE workspace_id=$1 AND account_id=$2 ON CONFLICT DO NOTHING',[this.principal.workspaceId,mutation.id]);
        const result = mutation.entity === 'account'
          ? await client.query('DELETE FROM accounts WHERE workspace_id=$1 AND id=$2', [this.principal.workspaceId, mutation.id])
          : await client.query('DELETE FROM entries WHERE workspace_id=$1 AND id=$2 AND kind=$3', [this.principal.workspaceId, mutation.id, mutation.entity]);
        if (!result.rowCount) throw new OperationError('OFE_NOT_FOUND', 'Record not found.', 404);
        await client.query("INSERT INTO audit_events(workspace_id,user_id,action,target_id,metadata) VALUES($1,$2,'record.deleted',$3,$4)", [this.principal.workspaceId, this.principal.user.id, mutation.id, { entity: mutation.entity }]);
        return;
      }
      const id = mutation.id ?? randomUUID();
      const previous = mutation.type === 'save-account'
        ? await client.query('SELECT body FROM accounts WHERE workspace_id=$1 AND id=$2 FOR UPDATE', [this.principal.workspaceId, id])
        : await client.query('SELECT body FROM entries WHERE workspace_id=$1 AND id=$2 FOR UPDATE', [this.principal.workspaceId, id]);
      const createdAt = previous.rowCount ? z.object({ createdAt: z.iso.datetime() }).parse(previous.rows[0]?.body).createdAt : new Date().toISOString();
      const previousBody=previous.rowCount?z.record(z.string(),z.unknown()).parse(previous.rows[0]?.body):{};
      const record = { ...previousBody,...mutation, id, createdAt, updatedAt: new Date().toISOString() };
      switch (mutation.type) {
        case 'save-account': {
          const account=accountSchema.parse(record);
          const before=previous.rowCount?accountSchema.parse(previousBody):undefined;
          if(account.customStatusId){
            const status=await client.query("SELECT body FROM workspace_catalog WHERE workspace_id=$1 AND id=$2 AND kind='status'",[this.principal.workspaceId,account.customStatusId]);
            if(!status.rowCount)throw new OperationError('OFE_ACCOUNT_STATUS','The custom status is unavailable in this workspace.',409);
            account.status=z.object({semanticStatus:accountSchema.shape.status.unwrap()}).parse(status.rows[0]?.body).semanticStatus;
          }
          if(account.commercial&&!isDeepStrictEqual(account.commercial,before?.commercial))throw new OperationError('OFE_CRM_VERIFICATION','Commercial verification snapshots can only be applied from reviewed source evidence.',403);
          if(account.commercial&&account.crm?.accountId!==account.commercial.accountId)account.commercial=undefined;
          for(const[category,response]of Object.entries(account.competitorResponses??{})){
            if(response.status!=='selected')continue;
            for(const id of response.competitorIds){
              const competitor=await client.query("SELECT body FROM workspace_catalog WHERE workspace_id=$1 AND id=$2 AND kind='competitor'",[this.principal.workspaceId,id]);
              if(!competitor.rowCount||(competitor.rows[0]?.body.category||'General')!==category)throw new OperationError('OFE_COMPETITOR_CATEGORY','A selected competitor must belong to the stated category in this workspace.',409);
            }
          }
          if(mutation.competitorResponses){
            const catalog=(await client.query("SELECT id,body FROM workspace_catalog WHERE workspace_id=$1 AND kind='competitor'",[this.principal.workspaceId])).rows;
            const categories=new Set(Object.keys(mutation.competitorResponses));
            account.competitorIds=[...new Set([
              ...account.competitorIds?.filter(id=>!catalog.some(row=>row.id===id&&categories.has(row.body.category||'General')))??[],
              ...Object.values(mutation.competitorResponses).flatMap(response=>response.status==='selected'?response.competitorIds:[]),
            ])];
          }
          if(account.crm?.verifiedAt&&(!before?.crm?.verifiedAt||account.crm.verifiedAt!==before.crm.verifiedAt||
            account.crm.accountId!==before.crm.accountId||account.crm.connectorId!==before.crm.connectorId||
            account.annualRevenue!==before.annualRevenue||account.currency!==before.currency)){
            account.crm={...account.crm,verifiedAt:undefined};
          }
          const references=[
            ...(account.executiveId?[{id:account.executiveId,kind:'executive'}]:[]),
            ...(account.territoryId?[{id:account.territoryId,kind:'territory'}]:[]),
            ...(account.periodIds??[]).map((id)=>({id,kind:'period'})),
            ...(account.competitorIds??[]).map((id)=>({id,kind:'competitor'})),
            ...(account.partnerIds??[]).map((id)=>({id,kind:'partner'})),
          ];
          for(const reference of references){
            const found=await client.query('SELECT 1 FROM workspace_catalog WHERE workspace_id=$1 AND id=$2 AND kind=$3',[this.principal.workspaceId,reference.id,reference.kind]);
            if(!found.rowCount)throw new OperationError('OFE_ACCOUNT_REFERENCE','An account catalog reference is unavailable in this workspace.',409);
          }
          await client.query(`
            INSERT INTO accounts(workspace_id,id,body,created_by) VALUES($1,$2,$3,$4)
            ON CONFLICT(workspace_id,id) DO UPDATE SET body=excluded.body,updated_at=now()
          `, [this.principal.workspaceId, id, account, this.principal.user.id]);
          break;
        }
        case 'save-opportunity': {
          const opportunity=opportunitySchema.parse(record);
          if(opportunity.customStageId){
            const stage=await client.query("SELECT body FROM workspace_catalog WHERE workspace_id=$1 AND id=$2 AND kind='stage'",[this.principal.workspaceId,opportunity.customStageId]);
            if(!stage.rowCount)throw new OperationError('OFE_OPPORTUNITY_STAGE','The custom stage is unavailable in this workspace.',409);
            opportunity.stage=catalogFields.stage.parse(stage.rows[0]?.body).outcome;
          }
          await this.entry(client,'opportunity',opportunity);break;
        }
        case 'save-engagement': {
          const call=engagementSchema.parse(record);
          if(call.customKindId){
            const type=await client.query("SELECT 1 FROM workspace_catalog WHERE workspace_id=$1 AND id=$2 AND kind='engagement-type'",[this.principal.workspaceId,call.customKindId]);
            if(!type.rowCount)throw new OperationError('OFE_ENGAGEMENT_TYPE','The custom engagement type is unavailable in this workspace.',409);
            call.kind='general';
          }
          Object.assign(call,await resolveCallTopic(client,this.principal.workspaceId,call,previous.rowCount?engagementSchema.parse(previousBody):undefined));
          if(previous.rowCount&&typeof previousBody.accountId==='string'&&previousBody.accountId!==call.accountId){
            if(previousBody.calendarSource)throw new OperationError('OFE_CALL_SOURCE_BINDING','A calendar-imported call retains its original customer/source association. Create a separately reviewed call instead of reassigning its evidence.',409);
            const linked=await client.query('SELECT 1 FROM call_transcripts WHERE workspace_id=$1 AND call_id=$2 LIMIT 1',[this.principal.workspaceId,id]);
            if(linked.rowCount)throw new OperationError('OFE_CALL_BINDING','This call has transcripts and cannot be reassigned without reviewing its linked source records.',409);
            if((await client.query('SELECT 1 FROM customer_followups WHERE workspace_id=$1 AND call_id=$2 UNION ALL SELECT 1 FROM customer_feedback WHERE workspace_id=$1 AND call_id=$2 LIMIT 1',[this.principal.workspaceId,id])).rowCount)throw new OperationError('OFE_CALL_BINDING','This call has source-backed follow-ups or feedback and cannot be reassigned to another customer.',409);
            if((await client.query('SELECT 1 FROM demo_records WHERE workspace_id=$1 AND call_id=$2 LIMIT 1',[this.principal.workspaceId,id])).rowCount)throw new OperationError('OFE_DEMO_CALL_LINK','This call has linked demos. Reassign those demo records before changing its customer.',409);
          }
          for(const documentId of[call.notesDocumentId,call.prepDocumentId].filter((value):value is string=>Boolean(value))){
            const doc=await client.query('SELECT 1 FROM workspace_documents WHERE workspace_id=$1 AND id=$2 AND (account_id=$3 OR account_id IS NULL)',[this.principal.workspaceId,documentId,call.accountId]);
            if(!doc.rowCount)throw new OperationError('OFE_DOCUMENT_SCOPE','The linked document belongs to a different account or workspace.',409);
          }
          await this.entry(client,'engagement',call);
          if(call.date)await new CatalogService(this).assignActivityWith(client,call.accountId,call.date);
          break;
        }
        case 'save-task': await this.entry(client, 'task', taskSchema.parse(record)); break;
        case 'save-artifact': {
          const artifact=artifactSchema.parse(record);
          await this.entry(client,'artifact',artifact,artifact.playbookId==='cfp-suggestions');break;
        }
      }
    }, true);
    return this.snapshot();
  }
  async getThread(id: string): Promise<Thread | undefined> {
    return this.transaction(async (client) => {
      const result = await client.query("SELECT body FROM entries WHERE workspace_id=$1 AND id=$2 AND kind='thread'", [this.principal.workspaceId, id]);
      return result.rowCount ? threadSchema.parse(result.rows[0]?.body) : undefined;
    });
  }
  async appendMessage(id: string, accountId: string | undefined, title: string, message: Thread['messages'][number],purpose:'work'|'career'='work'): Promise<void> {
    await this.transaction(async (client) => {
      const result = await client.query("SELECT body FROM entries WHERE workspace_id=$1 AND id=$2 AND kind='thread' FOR UPDATE", [this.principal.workspaceId, id]);
      const previous = result.rowCount ? threadSchema.parse(result.rows[0]?.body) : undefined;
      if (previous && previous.accountId !== accountId) throw new OperationError('OFE_SCOPE', 'A conversation cannot change account scope.', 409);
      if(previous&&previous.purpose!==purpose)throw new OperationError('OFE_PURPOSE','A conversation cannot change between work and private Career purposes. Start a new thread.',409);
      const now = new Date().toISOString();
      await this.entry(client, 'thread', threadSchema.parse({
        id, accountId,purpose,title: previous?.title ?? title, createdAt: previous?.createdAt ?? now, updatedAt: now,
        messages: [...(previous?.messages ?? []), message],
      }), true);
    }, true);
  }
  async completeRun(id: string, content: string, artifact?: z.infer<typeof artifactSchema>, jobId?: string,companyVersion?:number): Promise<void> {
    await this.transaction(async (client) => {
      if(companyVersion!==undefined)await new CompanyService(this).verifyWith(client,companyVersion);
      if (jobId) {
        const job = await client.query("SELECT id FROM jobs WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND status='running' AND cancellation_requested=false AND lease_expires_at>now() FOR UPDATE", [this.principal.workspaceId,this.principal.user.id,jobId]);
        if (!job.rowCount) throw new OperationError('OFE_CANCELLED', 'Task cancelled or its lease expired. No completed draft was saved.', 409);
      }
      const result = await client.query("SELECT body FROM entries WHERE workspace_id=$1 AND id=$2 AND kind='thread' FOR UPDATE", [this.principal.workspaceId, id]);
      if (!result.rowCount) throw new OperationError('OFE_NOT_FOUND', 'The conversation was deleted. No completed draft was saved.', 404);
      const thread = threadSchema.parse(result.rows[0]?.body);
      await this.entry(client, 'thread', threadSchema.parse({
        ...thread, updatedAt: new Date().toISOString(),
        messages: [...thread.messages, { role: 'assistant', content, createdAt: new Date().toISOString() }],
      }), true);
      if (artifact) {
        if (artifact.accountId !== thread.accountId) throw new OperationError('OFE_SCOPE', 'The draft must use the conversation account.', 409);
        await this.entry(client, 'artifact', artifactSchema.parse(artifact),artifact.playbookId==='cfp-suggestions');
      }
      if (jobId) await client.query(`
        UPDATE jobs SET status='completed',result=coalesce(result,'{}'::jsonb)||$4::jsonb,progress='Completed',approval=NULL,approval_decision=NULL,updated_at=now()
        WHERE workspace_id=$1 AND user_id=$2 AND id=$3
      `, [this.principal.workspaceId,this.principal.user.id,jobId,{threadId:id,artifactId:artifact?.id,companyVersion}]);
    }, true);
  }

  async configurations() {
    return this.transaction(async (client) => {
      const result = await client.query('SELECT id,kind,body,discovered_tools,discovery_fingerprint FROM configurations WHERE workspace_id=$1 AND user_id=$2 ORDER BY created_at,id', [this.principal.workspaceId, this.principal.user.id]);
      return z.array(configRowSchema).parse(result.rows);
    });
  }
  async providers(): Promise<ProviderConfig[]> { return (await this.configurations()).filter((row) => row.kind === 'provider').map((row) => providerConfigSchema.parse(row.body)); }
  async connectors(): Promise<ConnectorConfig[]> { return (await this.configurations()).filter((row) => row.kind === 'connector').map((row) => connectorConfigSchema.parse(row.body)); }
  async getProvider(id: string) { return (await this.providers()).find((item) => item.id === id); }
  async getConnector(id: string) { return (await this.connectors()).find((item) => item.id === id); }
  async getConnectorWith(client:PoolClient,id:string){
    const row=(await client.query("SELECT body FROM configurations WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND kind='connector'",[this.principal.workspaceId,this.principal.user.id,id])).rows[0];
    return row?connectorConfigSchema.parse(row.body):undefined;
  }

  private secretContext(id: string, slot: string) { return `${this.principal.workspaceId}:${this.principal.user.id}:${id}:${slot}`; }
  async secret(id: string, slot: string): Promise<string | undefined> {
    return this.transaction((client)=>this.secretWith(client,id,slot));
  }
  async secretWith(client:PoolClient,id:string,slot:string):Promise<string|undefined>{
    requireLiveWorkspace(this.principal);
    const result=await client.query('SELECT ciphertext FROM credentials WHERE workspace_id=$1 AND user_id=$2 AND owner_id=$3 AND slot=$4',[this.principal.workspaceId,this.principal.user.id,id,slot]);
    return result.rowCount?this.secrets.decrypt(secretSchema.parse(result.rows[0]).ciphertext,this.secretContext(id,slot)):undefined;
  }
  async saveSecretWith(client: PoolClient, id: string, slot: string, value: string | null | undefined) {
    if (value === undefined) return;
    requireLiveWorkspace(this.principal);
    if (value === null) await client.query('DELETE FROM credentials WHERE workspace_id=$1 AND user_id=$2 AND owner_id=$3 AND slot=$4', [this.principal.workspaceId, this.principal.user.id, id, slot]);
    else await client.query(`
      INSERT INTO credentials(workspace_id,user_id,owner_id,slot,ciphertext) VALUES($1,$2,$3,$4,$5)
      ON CONFLICT(workspace_id,user_id,owner_id,slot) DO UPDATE SET ciphertext=excluded.ciphertext,updated_at=now()
    `, [this.principal.workspaceId, this.principal.user.id, id, slot, this.secrets.encrypt(value, this.secretContext(id, slot))]);
  }
  async saveSecret(id: string, slot: string, value: string | null) { await this.transaction((client) => this.saveSecretWith(client, id, slot, value)); }
  async hasSecret(id: string, slot: string): Promise<boolean> {
    return this.transaction(async (client) => Boolean((await client.query('SELECT 1 FROM credentials WHERE workspace_id=$1 AND user_id=$2 AND owner_id=$3 AND slot=$4', [this.principal.workspaceId, this.principal.user.id, id, slot])).rowCount));
  }
  async saveConfig(kind: 'provider' | 'connector', config: ProviderConfig | ConnectorConfig, key?: string | null, clientSecret?: string): Promise<void> {
    await this.transaction(client=>this.saveConfigWith(client,kind,config,key,clientSecret),true);
  }
  async saveConfigWith(client:PoolClient,kind:'provider'|'connector',config:ProviderConfig|ConnectorConfig,key?:string|null,clientSecret?:string):Promise<void>{
      const previous = await client.query('SELECT kind,body FROM configurations WHERE workspace_id=$1 AND user_id=$2 AND id=$3 FOR UPDATE', [this.principal.workspaceId, this.principal.user.id, config.id]);
      if (previous.rowCount && previous.rows[0]?.kind !== kind) throw new OperationError('OFE_CONFLICT', 'This identifier belongs to another configuration type.', 409);
      const previousConfig=previous.rowCount?(kind==='connector'?connectorConfigSchema.parse(previous.rows[0]?.body):providerConfigSchema.parse(previous.rows[0]?.body)):undefined;
      const changedEndpoint=previousConfig&&!sameConfigurationTarget(previousConfig,config);
      await client.query(`
        INSERT INTO configurations(workspace_id,user_id,id,kind,body) VALUES($1,$2,$3,$4,$5)
        ON CONFLICT(workspace_id,user_id,id) DO UPDATE SET body=excluded.body,updated_at=now()
      `, [this.principal.workspaceId, this.principal.user.id, config.id, kind, config]);
      if (changedEndpoint) {
        await client.query("DELETE FROM credentials WHERE workspace_id=$1 AND user_id=$2 AND owner_id=$3 AND slot IN ('oauth-tokens','oauth-client','oauth-discovery','oauth-verifier','auth-headers')", [this.principal.workspaceId, this.principal.user.id, config.id]);
        await client.query("UPDATE configurations SET discovered_tools='[]',discovery_fingerprint=NULL WHERE workspace_id=$1 AND user_id=$2 AND id=$3", [this.principal.workspaceId, this.principal.user.id, config.id]);
      }
      await this.saveSecretWith(client, config.id, 'api-key', key);
      await this.saveSecretWith(client, config.id, 'oauth-client-secret', clientSecret);
  }
  async removeConfig(id: string) {
    await this.transaction(async (client) => {
      await client.query("UPDATE task_schedules SET is_enabled=false,pending_request=NULL,last_error='The source connection was removed. Review this schedule before explicitly restoring admission.' WHERE workspace_id=$1 AND user_id=$2 AND (request->'connectorIds' ? $3::text OR request->'chatSource'->>'connectionId'=$3::text OR request->'mailbox'->>'connectionId'=$3::text)",[this.principal.workspaceId,this.principal.user.id,id]);
      const result = await client.query('DELETE FROM configurations WHERE workspace_id=$1 AND user_id=$2 AND id=$3', [this.principal.workspaceId, this.principal.user.id, id]);
      if (!result.rowCount) throw new OperationError('OFE_NOT_FOUND', 'Configuration not found.', 404);
    }, true);
  }
  async saveDiscoveredTools(id: string, tools: DiscoveredTool[], fingerprint: string,target:ConnectorConfig) {
    await this.transaction(async (client) => {
      const rows=await client.query("SELECT body,discovery_fingerprint FROM configurations WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND kind='connector' FOR UPDATE",[this.principal.workspaceId,this.principal.user.id,id]);
      if(!rows.rowCount)throw new OperationError('OFE_NOT_FOUND','Connector not found.',404);
      const current=connectorConfigSchema.parse(rows.rows[0]?.body);
      if(!sameConfigurationTarget(current,target))throw new OperationError('OFE_MCP_STALE','This connection changed during discovery. Discover its current endpoint before selecting tools.',409);
      const changed=rows.rows[0]?.discovery_fingerprint!==fingerprint&&current.allowedTools.length>0;
      await client.query('UPDATE configurations SET discovered_tools=$4,discovery_fingerprint=$5,body=$6,updated_at=now() WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[this.principal.workspaceId,this.principal.user.id,id,JSON.stringify(tools),fingerprint,changed?{...current,enabled:false,allowedTools:[],apiAlternatives:undefined}:current]);
    }, true);
  }

  async state(): Promise<AppState> {
    return this.transaction(async (client) => {
      await client.query('SELECT id FROM workspaces WHERE id=$1 FOR SHARE', [this.principal.workspaceId]);
      const workspace = await this.snapshotWith(client);
      const rows = await client.query('SELECT id,kind,body FROM configurations WHERE workspace_id=$1 AND user_id=$2 ORDER BY created_at,id', [this.principal.workspaceId, this.principal.user.id]);
      const keys = await client.query('SELECT owner_id,slot FROM credentials WHERE workspace_id=$1 AND user_id=$2', [this.principal.workspaceId, this.principal.user.id]);
      const present = new Set(keys.rows.map((row) => `${row.owner_id}:${row.slot}`));
      const detail = await client.query("SELECT owner_id,slot,ciphertext FROM credentials WHERE workspace_id=$1 AND user_id=$2 AND slot IN ('oauth-tokens','auth-headers')", [this.principal.workspaceId, this.principal.user.id]);
      const catalogRows=await client.query('SELECT id,kind,body AS data,version FROM workspace_catalog WHERE workspace_id=$1 ORDER BY created_at,id',[this.principal.workspaceId]);
      const catalog=z.array(catalogRecordSchema).parse(catalogRows.rows);
      const experience=(await client.query('SELECT body,version FROM user_experiences WHERE workspace_id=$1 AND user_id=$2',[this.principal.workspaceId,this.principal.user.id])).rows[0];
      const hasKey = (item: ProviderConfig | ConnectorConfig) => {
        if(this.principal.demo)return false;
        if(item.kind==='calendar-google'||item.kind==='calendar-outlook')return present.has(`${item.id}:calendar-tokens`);
        if (item.kind === 'mcp' && item.authMode === 'oauth') return present.has(`${item.id}:oauth-tokens`);
        if (item.keyMode === 'stored') return present.has(`${item.id}:api-key`);
        return item.keyMode === 'environment' && Boolean(this.principal.user.isPlatformAdmin && item.keyEnv && this.config.allowedEnvironmentKeys.includes(item.keyEnv) && process.env[item.keyEnv]);
      };
      return {
        workspace,
        providers: rows.rows.filter((row) => row.kind === 'provider').map((row) => {
          const value = providerConfigSchema.parse(row.body); return { ...value, hasKey: hasKey(value) };
        }),
        connectors: rows.rows.filter((row) => row.kind === 'connector').map((row) => {
          const value = connectorConfigSchema.parse(row.body);
          if(value.kind!=='mcp'||this.principal.demo)return { ...value, hasKey: hasKey(value) };
          // An unreadable credential counts as absent, so the workspace still loads and the connection asks for it again.
          const stored=(slot:string)=>{
            const found=detail.rows.find(item=>item.owner_id===value.id&&item.slot===slot);
            try{return found?this.secrets.decrypt(String(found.ciphertext),this.secretContext(value.id,slot)):undefined;}catch{return undefined;}
          };
          const names=value.auth?.secretHeaders??[],held=names.length?Object.keys(secretHeaderValuesSchema.catch({}).parse(JSON.parse(stored('auth-headers')??'{}'))):[];
          return { ...value, hasKey: hasKey(value)&&names.every(name=>held.includes(name)), ...(value.authMode==='oauth'?{signIn:storedSignIn(stored('oauth-tokens'))}:{}), ...(names.length?{storedSecretHeaders:held.filter(name=>names.includes(name))}:{}) };
        }),
        secureStorage: true, version: APP_VERSION,
        jobs: [], workspaceId: this.principal.workspaceId, workspaceName: this.principal.workspaceName,
        demo:this.principal.demo,
        role: this.principal.role, user: this.principal.user,
        allowedEnvironmentKeys: this.principal.user.isPlatformAdmin&&!this.principal.demo ? this.config.allowedEnvironmentKeys : [],
        catalog,
        company:await new CompanyService(this).getWith(client),
        experience:{settings:uiPreferencesSchema.parse(experience?.body??{}),version:experience?.version??0},
      };
    });
  }
}
