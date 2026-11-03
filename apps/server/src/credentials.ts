import { connectorSaveSchema, providerSaveSchema, type ConnectorConfig, type ConnectorSave, type ProviderConfig, type ProviderSave } from '@ofe/contracts';
import {discoveredToolSchema} from '@ofe/contracts/runtime';
import {WorkspaceRepository,sameConfigurationTarget} from './repository.js';
import { OperationError } from './errors.js';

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
    if(parsed.config.kind==='mcp'&&parsed.config.allowedTools.length){
      const row=(await this.repository.configurations()).find((item)=>item.id===parsed.config.id&&item.kind==='connector');
      if(!row||!sameConfigurationTarget(connectorSaveSchema.shape.config.parse(row.body),parsed.config))throw new OperationError('OFE_TOOL_SELECTION','Save the disabled connection with no selected tools, then discover and review its current endpoint before enabling tools.',409);
      const tools=row.discovered_tools.map((tool)=>discoveredToolSchema.parse(tool)).filter((tool)=>!tool.unsupportedReason);
      const names=new Set(tools.map((tool)=>tool.name));
      if(parsed.config.allowedTools.some((name)=>!names.has(name)))throw new OperationError('OFE_TOOL_SELECTION','Only currently discovered, supported tool names may be selected. Discover this server and review its tool list.',409);
    }
    if(parsed.config.kind==='mcp'&&parsed.config.enabled&&!parsed.config.allowedTools.length)throw new OperationError('OFE_MCP_PERMISSION','Discover and allow at least one supported tool before enabling this MCP connection.',409);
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
}
