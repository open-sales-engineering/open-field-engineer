import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import {isDeepStrictEqual} from 'node:util';
import {connectorConfigSchema,type ConnectorConfig,type DiscoveredTool} from '@ofe/contracts';
import {discoveredToolSchema} from '@ofe/contracts/runtime';
import type { ExposedTool } from './context.js';
import { CredentialResolver } from './credentials.js';
import { logFailure, OperationError } from './errors.js';
import { requestJson } from './providers.js';
import { McpOAuthProvider } from './mcp-oauth.js';
import {apiToolMetadata,apiTools} from './api-tools.js';
import {withApiAlternative} from './api-routing.js';
import {requireWrite} from './database.js';
import {sameConfigurationTarget} from './repository.js';
import {APP_VERSION} from '@ofe/contracts/domain';

export interface ToolSession {
  tools: ExposedTool[];
  close(): Promise<void>;
}

function connectorFailure(error: unknown): OperationError {
  if (error instanceof Error && error.name === 'UnauthorizedError') {
    return new OperationError('OFE_MCP_AUTH', 'The MCP server requires authentication. Configure a bearer token or reconnect its registered OAuth client in Settings.');
  }
  return new OperationError('OFE_MCP', 'The MCP operation failed. Check the server URL, token, tool permissions and server logs.');
}

function toolMetadata(tool:Awaited<ReturnType<Client['listTools']>>['tools'][number]):DiscoveredTool{
  return{
    name:tool.name,description:(tool.description??'').slice(0,2000),readOnlyHint:tool.annotations?.readOnlyHint===true,
    inputSchema:tool.inputSchema,destructiveHint:tool.annotations?.destructiveHint===true,openWorldHint:tool.annotations?.openWorldHint!==false,
    unsupportedReason:tool.execution?.taskSupport==='required'?'Task-based MCP tools are not supported.':undefined,
  };
}

async function connectMcp(config: ConnectorConfig, credentials: CredentialResolver, signal: AbortSignal) {
  await credentials.assertTarget(config);
  const key = config.authMode === 'oauth' ? undefined : await credentials.providerKey(config);
  const origin = new URL(config.url).origin;
  const client = new Client({ name: 'open-field-engineer', version: APP_VERSION }, { capabilities: {} });
  const transport = new StreamableHTTPClientTransport(new URL(config.url), {
    ...(config.authMode === 'oauth' ? { authProvider: new McpOAuthProvider(config, credentials.repository) } : {}),
    requestInit: { headers: key ? { Authorization: `Bearer ${key}` } : {}, redirect: 'error' },
    reconnectionOptions: { maxRetries: 0, initialReconnectionDelay: 1000, maxReconnectionDelay: 1000, reconnectionDelayGrowFactor: 1 },
    fetch: async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (new URL(url).origin !== origin && config.authMode !== 'oauth') throw new OperationError('OFE_MCP_ORIGIN', 'The MCP server attempted to contact a different origin.');
      const target = new URL(url);
      if (target.protocol !== 'https:' && !(credentials.repository.config.NODE_ENV !== 'production' && target.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(target.hostname))) throw new OperationError('OFE_MCP_ORIGIN', 'MCP and OAuth requests require HTTPS.');
      return fetch(input, {
        ...init, redirect: 'error',
        signal: AbortSignal.any([signal, ...(init?.signal ? [init.signal] : []), AbortSignal.timeout(30_000)]),
      });
    },
  });
  let closing: Promise<void> | undefined;
  const close = () => {
    closing ??= client.close();
    return closing;
  };
  const onAbort = () => { void close().catch((error: unknown) => logFailure('MCP cancellation cleanup', error)); };
  signal.addEventListener('abort', onAbort, { once: true });
  try {
    await client.connect(transport, { signal, timeout: 30_000 });
    const tools: Awaited<ReturnType<Client['listTools']>>['tools'] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 5; page++) {
      const result = await client.listTools(cursor ? { cursor } : undefined, { signal, timeout: 30_000 });
      tools.push(...result.tools);
      if (tools.length > 1000) throw new OperationError('OFE_MCP_TOOL_LIMIT', 'This server exposes more than 1000 tools. Narrow its tool surface.');
      cursor = result.nextCursor;
      if (!cursor) break;
    }
    if (cursor) throw new OperationError('OFE_MCP_TOOL_LIMIT', 'Tool discovery exceeded five pages. Narrow the server tool surface.');
    if (new Set(tools.map((tool) => tool.name)).size !== tools.length) throw new OperationError('OFE_MCP_TOOL_NAMES', 'The MCP server returned duplicate tool names. Correct its tool configuration before connecting.');
    return {
      client, tools,
      close: async () => {
        signal.removeEventListener('abort', onAbort);
        await close();
      },
    };
  } catch (error) {
    signal.removeEventListener('abort', onAbort);
    try { await close(); } catch (cleanupError) { logFailure('MCP failed-connection cleanup', cleanupError); }
    if (signal.aborted) signal.throwIfAborted();
    if (error instanceof OperationError) throw error;
    throw connectorFailure(error);
  }
}

export async function discoverTools(
  config: ConnectorConfig,
  credentials: CredentialResolver,
  signal: AbortSignal,
): Promise<DiscoveredTool[]> {
  if(config.kind==='api')return apiToolMetadata(config);
  if (config.kind === 'issues') {
    return [{ name: 'read_issues', description: 'Read the first 30 issues in the configured repository. No writes or cross-repository search.', readOnlyHint: true }];
  }
  const session = await connectMcp(config, credentials, signal);
  try {
    return session.tools.map(toolMetadata);
  } finally {
    await session.close();
  }
}

const issuesSchema = z.array(z.object({
  number: z.number(), title: z.string(), body: z.string().nullable().optional(),
  html_url: z.url(), state: z.string(), pull_request: z.unknown().optional(),
}));

export async function openExternalTools(
  configs: ConnectorConfig[],
  credentials: CredentialResolver,
  signal: AbortSignal,
): Promise<ToolSession> {
  const tools: ExposedTool[] = [];
  const sessions: { close(): Promise<void> }[] = [];
  const reviewed=new Map((await credentials.repository.configurations()).filter((row)=>row.kind==='connector').map((row)=>[row.id,row.discovered_tools.map((tool)=>discoveredToolSchema.parse(tool))]));
  async function close() {
    const results = await Promise.allSettled(sessions.map((session) => session.close()));
    const failed = results.filter((result) => result.status === 'rejected');
    for (const result of failed) if (result.status === 'rejected') logFailure('MCP session cleanup', result.reason);
    if (failed.length) throw new OperationError('OFE_MCP_CLEANUP', 'A connector could not be disconnected cleanly. Restart the app before retrying.');
  }
  async function currentMcp(config:ConnectorConfig,name:string){
    const row=(await credentials.repository.configurations()).find(item=>item.kind==='connector'&&item.id===config.id);
    requireWrite(credentials.repository.principal);
    const parsed=row?connectorConfigSchema.parse(row.body):undefined;
    if(!parsed||!parsed.enabled||!parsed.allowedTools.includes(name)||!sameConfigurationTarget(parsed,config)||!isDeepStrictEqual(parsed.apiAlternatives,config.apiAlternatives))throw new OperationError('OFE_MCP_CHANGED','The MCP connection, permission or transport routing changed. Review it before retrying.',409);
    const metadata=row?.discovered_tools.map(value=>discoveredToolSchema.parse(value)).find(value=>value.name===name);
    if(!isDeepStrictEqual(metadata,reviewed.get(config.id)?.find(value=>value.name===name)))throw new OperationError('OFE_MCP_CHANGED','The reviewed MCP operation changed. Review it again before execution.',409);
  }
  function liveTool(config:ConnectorConfig,session:Awaited<ReturnType<typeof connectMcp>>,allowedName:string,index:number,toolIndex:number):ExposedTool{
    const tool=session.tools.find(item=>item.name===allowedName);
    if(!tool)throw new OperationError('OFE_MCP_PERMISSION','A previously allowed tool is no longer exposed by this MCP server. Review the tool list in Settings.');
    const previous=reviewed.get(config.id)?.find(item=>item.name===allowedName);
    if(!previous||!isDeepStrictEqual(previous,JSON.parse(JSON.stringify(toolMetadata(tool)))))throw new OperationError('OFE_MCP_CHANGED','A selected remote tool changed its schema, description or permission hints. Discover and explicitly review the connection again before running it.',409);
    if(tool.execution?.taskSupport==='required')throw new OperationError('OFE_MCP_TASKS','A selected MCP tool requires task-based execution, which is not supported. Unselect that tool in Settings.');
    return{
      name:`mcp_${index}_${toolIndex}`,displayName:tool.name,operationName:tool.name,transport:'mcp',
      description:`${config.label}: ${tool.name}. ${(tool.description??'').slice(0,1500)} Requires user approval.`,
      parameters:tool.inputSchema,connectorId:config.id,connectorLabel:config.label,requiresApproval:true,
      readOnlyHint:tool.annotations?.readOnlyHint===true&&tool.annotations?.destructiveHint!==true,
      execute:async(args,callSignal)=>{
        await currentMcp(config,allowedName);callSignal.throwIfAborted();
        try{
          const result=CallToolResultSchema.parse(await session.client.callTool({name:tool.name,arguments:args},CallToolResultSchema,{signal:callSignal,timeout:30_000}));
          if(result.isError)throw new OperationError('OFE_MCP_TOOL','The MCP tool reported a failure. Inspect the server logs before retrying.');
          if(result.structuredContent)return JSON.stringify(result.structuredContent);
          const text=result.content.filter(block=>block.type==='text').map(block=>block.text).join('\n');
          if(text)return text;
          throw new OperationError('OFE_MCP_CONTENT','The MCP tool returned no supported text or structured content.');
        }catch(error){if(callSignal.aborted)callSignal.throwIfAborted();if(error instanceof OperationError)throw error;throw connectorFailure(error);}
      },
    };
  }
  try {
    for (const [index, config] of configs.entries()) {
      signal.throwIfAborted();
      if(config.kind!=='mcp'&&config.kind!=='issues'&&config.kind!=='api')throw new OperationError('OFE_CONNECTOR_KIND','Native calendar, mailbox and chat OAuth sources are available only through their dedicated workflows, not generic model tools.',403);
      if (!config.enabled) throw new OperationError('OFE_CONNECTOR_DISABLED', 'A selected connector is disabled. Enable it in Settings or remove it from this run.');
      if(config.kind==='api'){
        const native=await apiTools(config,credentials);
        tools.push(...native.map((tool,toolIndex)=>({...tool,name:`api_${index}_${toolIndex}`})));
        continue;
      }
      if (config.kind === 'issues') {
        const key=config.authMode==='oauth'?undefined:await credentials.providerKey(config);
        tools.push({
          name: `issues_${index}`,operationName:'read_issues',transport:'api', displayName: 'Read repository issues', description: `Read issues from ${config.repository}. Covers the first 30 issues; no writes.`,
          parameters: {
            type: 'object',
            properties: { state: { type: 'string', enum: ['open', 'closed', 'all'] }, query: { type: 'string', maxLength: 200 } },
            additionalProperties: false,
          },
          connectorId: config.id, connectorLabel: config.label, requiresApproval: true,readOnlyHint:true,
          execute: async (args, callSignal) => {
            const parsed = z.object({ state: z.enum(['open', 'closed', 'all']).default('open'), query: z.string().max(200).optional() }).strict().parse(args);
            const repository = config.repository?.split('/').map(encodeURIComponent).join('/');
            if (!repository) throw new OperationError('OFE_INPUT', 'Choose a repository for this issue connector.');
            const url = new URL(`${config.url.replace(/\/+$/, '')}/repos/${repository}/issues`);
            url.searchParams.set('state', parsed.state);
            url.searchParams.set('per_page', '30');
            const data = issuesSchema.parse(await requestJson(url.toString(), {
              headers: { Accept: 'application/vnd.github+json', ...(key ? { Authorization: `Bearer ${key}` } : {}) },
            }, callSignal));
            const issues = data.filter((item) => !item.pull_request).filter((item) => !parsed.query ||
              `${item.title}\n${item.body ?? ''}`.toLowerCase().includes(parsed.query.toLowerCase()));
            return JSON.stringify({
              issues: issues.map((item) => ({ ...item, body: item.body?.slice(0, 4000) })),
              coverage: 'First 30 issue-list entries only; query filtering is local. Results are not exhaustive.',
            });
          },
        });
        continue;
      }
      if (!config.allowedTools.length) throw new OperationError('OFE_MCP_PERMISSION', 'No MCP tools have been allowed for this connector. Discover and select tools in Settings.');
      let connecting:Promise<Awaited<ReturnType<typeof connectMcp>>>|undefined;
      const live=()=>{
        connecting??=connectMcp(config,credentials,signal).then(session=>{sessions.push(session);return session;});
        return connecting;
      };
      for (const [toolIndex, allowedName] of config.allowedTools.entries()) {
        const previous=reviewed.get(config.id)?.find(item=>item.name===allowedName);
        if(!previous?.inputSchema||previous.unsupportedReason)throw new OperationError('OFE_MCP_CHANGED','A selected MCP operation lacks a reviewed input schema. Discover and review it again.',409);
        const logical:ExposedTool={
          name:`mcp_${index}_${toolIndex}`,operationName:allowedName,displayName:allowedName,transport:'mcp',
          description:`${config.label}: ${allowedName}. ${previous.description} Requires exact approval.`,
          parameters:previous.inputSchema,connectorId:config.id,connectorLabel:config.label,requiresApproval:true,
          readOnlyHint:previous.readOnlyHint&&!previous.destructiveHint,
          resolve:async(args,callSignal)=>{callSignal.throwIfAborted();await currentMcp(config,allowedName);return{tool:liveTool(config,await live(),allowedName,index,toolIndex),argumentsValue:args};},
          execute:()=>{throw new OperationError('OFE_API_ROUTE_REQUIRED','Resolve the selected transport before execution.',403);},
        };
        tools.push(withApiAlternative(logical,config,credentials));
      }
    }
    if (tools.length > 20_000) throw new OperationError('OFE_TOOL_LIMIT', 'The selected integration catalog exceeds 20,000 permitted tools. Narrow the configured integration scope.');
    return { tools, close };
  } catch (error) {
    await close();
    throw error;
  }
}
