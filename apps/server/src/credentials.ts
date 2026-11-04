import { connectorSaveSchema, providerSaveSchema, type ConnectorConfig, type ConnectorSave, type ProviderConfig, type ProviderSave } from '@ofe/contracts';
import {discoveredToolSchema} from '@ofe/contracts/runtime';
import {WorkspaceRepository,sameConfigurationTarget} from './repository.js';
import { OperationError } from './errors.js';
import {apiToolMetadata,apiTargetFingerprint} from './api-tools.js';
import {sourceField} from './source-fields.js';
import {isDeepStrictEqual} from 'node:util';
import type {PoolClient} from 'pg';

export class CredentialResolver {
  constructor(readonly repository: WorkspaceRepository) {}
  get secureStorage() { return true; }
  private async key(config: ProviderConfig | ConnectorConfig, apiKey?: string): Promise<string | null | undefined> {
    if (config.keyMode === 'environment') {
      if (!this.repository.principal.user.isPlatformAdmin || !config.keyEnv || !this.repository.config.allowedEnvironmentKeys.includes(config.keyEnv)) {
        throw new OperationError('OFE_ENVIRONMENT_FORBIDDEN', 'Only the platform administrator can use explicitly allowlisted provider environment keys.', 403);
      }
      return null;
    }
    if (config.keyMode === 'none') return null;
    if (apiKey) return apiKey;
    if (!await this.repository.hasSecret(config.id, 'api-key')) throw new OperationError('OFE_KEY_MISSING', 'Enter a provider key. Keys are encrypted by the server before persistence.');
    return undefined;
  }
  async saveProvider(input: ProviderSave) {
    const parsed = providerSaveSchema.parse(input);
    await this.repository.saveConfig('provider', parsed.config, await this.key(parsed.config, parsed.apiKey));
  }
  async saveConnector(input: ConnectorSave) {
    const parsed = connectorSaveSchema.parse(input);
    if(parsed.config.kind==='api'&&parsed.config.keyMode==='stored'&&!parsed.apiKey){
      const previous=await this.repository.getConnector(parsed.config.id);
      if(previous?.kind==='api'&&(previous.url!==parsed.config.url||previous.api?.authentication!==parsed.config.api?.authentication||previous.api?.username!==parsed.config.api?.username||previous.api?.headerName!==parsed.config.api?.headerName))throw new OperationError('OFE_API_CREDENTIAL_REVIEW','Enter the API credential again for the changed endpoint or authentication target. Saved credentials are not silently carried to a new destination.',409);
    }
    if(parsed.config.kind==='api')apiToolMetadata(parsed.config);
    if((parsed.config.kind==='mcp'||parsed.config.kind==='api')&&parsed.config.allowedTools.length){
      const row=(await this.repository.configurations()).find((item)=>item.id===parsed.config.id&&item.kind==='connector');
      if(!row||!sameConfigurationTarget(connectorSaveSchema.shape.config.parse(row.body),parsed.config))throw new OperationError('OFE_TOOL_SELECTION','Save the disabled connection with no selected tools, then discover and review its current endpoint before enabling tools.',409);
      const tools=row.discovered_tools.map((tool)=>discoveredToolSchema.parse(tool)).filter((tool)=>!tool.unsupportedReason);
      const names=new Set(tools.map((tool)=>tool.name));
      if(parsed.config.allowedTools.some((name)=>!names.has(name)))throw new OperationError('OFE_TOOL_SELECTION','Only currently discovered, supported tool names may be selected. Discover this server and review its tool list.',409);
    }
    if((parsed.config.kind==='mcp'||parsed.config.kind==='api')&&parsed.config.enabled&&!parsed.config.allowedTools.length)throw new OperationError('OFE_MCP_PERMISSION','Discover and allow at least one supported operation before enabling this connection.',409);
    if(parsed.config.kind==='mcp'){
      const rows=await this.repository.configurations();
      const own=rows.find(row=>row.kind==='connector'&&row.id===parsed.config.id);
      const sourceTools=own?.discovered_tools.map(tool=>discoveredToolSchema.parse(tool))??[];
      const previous=own?connectorSaveSchema.shape.config.parse(own.body):undefined;
      for(const [name,routes]of Object.entries(parsed.config.apiAlternatives??{}))for(const alternative of routes){
        const source=sourceTools.find(tool=>tool.name===name&&!tool.unsupportedReason);
        const target=rows.find(row=>row.kind==='connector'&&row.id===alternative.connectorId);
        const config=target?connectorSaveSchema.shape.config.parse(target.body):undefined;
        if(!source||!config||config.kind!=='api'||!config.enabled||!config.allowedTools.includes(alternative.toolName)){
          if(source&&previous?.apiAlternatives?.[name]?.some(route=>isDeepStrictEqual(route,alternative)))continue;
          throw new OperationError('OFE_API_PAIRING','Pair a reviewed MCP operation with an enabled, explicitly permitted API operation owned by this user.',409);
        }
        const native=apiToolMetadata(config).find(tool=>tool.name===alternative.toolName);
        if(!native||source.readOnlyHint&&!native.readOnlyHint)throw new OperationError('OFE_API_PAIRING','A read-only MCP operation cannot be paired with an API write.',403);
        const fingerprint=apiTargetFingerprint(config,alternative.toolName);
        if(alternative.targetFingerprint&&alternative.targetFingerprint!==fingerprint)throw new OperationError('OFE_API_PAIRING','An API target changed. Open API-first pairings and explicitly review its current operation again.',409);
        alternative.targetFingerprint=fingerprint;
        for(const path of Object.values(alternative.responseMap??{}))sourceField({},path);
      }
    }
    if (parsed.config.authMode === 'oauth' && !parsed.config.oauth) throw new OperationError('OFE_OAUTH_CONFIG', 'Enter the registered OAuth client ID and scopes.');
    await this.repository.saveConfig('connector', parsed.config, await this.key(parsed.config, parsed.apiKey), parsed.clientSecret);
  }
  async providerKey(config: ProviderConfig | ConnectorConfig): Promise<string | undefined> {
    if (config.keyMode === 'none') return undefined;
    if (config.keyMode === 'environment') {
      if (!this.repository.principal.user.isPlatformAdmin || !config.keyEnv || !this.repository.config.allowedEnvironmentKeys.includes(config.keyEnv)) {
        throw new OperationError('OFE_ENVIRONMENT_FORBIDDEN', 'This server environment key is not available to this user.', 403);
      }
      const value = process.env[config.keyEnv];
      if (!value) throw new OperationError('OFE_KEY_MISSING', 'The allowlisted provider environment key is unset.');
      return value;
    }
    const value = await this.repository.secret(config.id, 'api-key');
    if (!value) throw new OperationError('OFE_KEY_MISSING', 'The provider key is missing. Replace it in Settings.');
    return value;
  }
  async providerKeyWith(client:PoolClient,config:ProviderConfig|ConnectorConfig):Promise<string|undefined>{
    if(config.keyMode!=='stored')return this.providerKey(config);
    const value=await this.repository.secretWith(client,config.id,'api-key');
    if(!value)throw new OperationError('OFE_KEY_MISSING','The provider key is missing. Replace it in Settings.');
    return value;
  }
}
