import { z } from 'zod';
import { auth, type OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js';
import { OAuthClientInformationSchema, OAuthTokensSchema, type OAuthClientInformationMixed, type OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js';
import type { ConnectorConfig } from '@ofe/contracts';
import { WorkspaceRepository } from './repository.js';
import { opaqueToken, tokenHash } from './cryptography.js';
import { OperationError } from './errors.js';

function fingerprint(config: ConnectorConfig) {
  return tokenHash(JSON.stringify({ url: config.url, authMode: config.authMode, oauth: config.oauth }));
}
interface InteractiveFlow {
  state: string;
  browserHash: string;
  sessionHash: string;
  verifier?: string;
}

export class McpOAuthProvider implements OAuthClientProvider {
  authorizationUrl?: string;
  private verifier?: string;
  constructor(
    private readonly config: ConnectorConfig,
    private readonly repository: WorkspaceRepository,
    private readonly flow?: InteractiveFlow,
  ) { this.verifier = flow?.verifier; }

  get redirectUrl() { return `${this.repository.config.publicOrigin}/api/v1/mcp/oauth/callback`; }
  get clientMetadata() {
    return {
      redirect_uris: [this.redirectUrl], client_name: 'Open Field Engineer',
      grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'],
      scope: this.config.oauth?.scopes.join(' '),
      token_endpoint_auth_method: 'client_secret_post',
    };
  }
  state() {
    if (!this.flow) throw new OperationError('OFE_OAUTH_REQUIRED', 'Connect this MCP server in Settings before running its tools.', 409);
    return this.flow.state;
  }
  async clientInformation(): Promise<OAuthClientInformationMixed | undefined> {
    if (!this.config.oauth) throw new OperationError('OFE_OAUTH_CONFIG', 'Configure a registered OAuth client before connecting.', 409);
    if (!this.config.oauth.issuer) throw new OperationError('OFE_OAUTH_ISSUER', 'Enter the authorization server issuer that owns this registered OAuth client.', 409);
    return {
      client_id: this.config.oauth.clientId,
      client_secret: await this.repository.secret(this.config.id, 'oauth-client-secret'),
      issuer: this.config.oauth.issuer,
    };
  }
  async saveClientInformation(information: OAuthClientInformationMixed) {
    const parsed = OAuthClientInformationSchema.parse(information);
    if (parsed.client_id !== this.config.oauth?.clientId || (parsed.issuer && parsed.issuer !== this.config.oauth?.issuer)) {
      throw new OperationError('OFE_OAUTH_ISSUER', 'The MCP server advertised a different authorization server. Review the connection configuration.', 409);
    }
    await this.repository.saveSecret(this.config.id, 'oauth-client', JSON.stringify(information));
  }
  async tokens(): Promise<OAuthTokens | undefined> {
    const value = await this.repository.secret(this.config.id, 'oauth-tokens');
    if (!value) return undefined;
    const tokens = OAuthTokensSchema.parse(JSON.parse(value));
    if (tokens.issuer && tokens.issuer !== this.config.oauth?.issuer) throw new OperationError('OFE_OAUTH_ISSUER', 'Saved tokens belong to a different authorization server. Reconnect this integration.', 409);
    return tokens;
  }
  async saveTokens(tokens: OAuthTokens) {
    if (tokens.issuer && tokens.issuer !== this.config.oauth?.issuer) throw new OperationError('OFE_OAUTH_ISSUER', 'The token issuer does not match the registered client.', 409);
    const previous = await this.tokens();
    await this.repository.saveSecret(this.config.id, 'oauth-tokens', JSON.stringify({ ...tokens, refresh_token: tokens.refresh_token ?? previous?.refresh_token }));
  }
  async saveCodeVerifier(verifier: string) {
    if (!this.flow) throw new OperationError('OFE_OAUTH_REQUIRED', 'Interactive sign-in is required. Connect the integration in Settings.', 409);
    this.verifier = verifier;
  }
  codeVerifier() {
    if (!this.verifier) throw new OperationError('OFE_OAUTH_STATE', 'The authorization verifier is missing or expired. Start sign-in again.', 400);
    return this.verifier;
  }
  async redirectToAuthorization(url: URL) {
    if (!this.flow || !this.verifier) throw new OperationError('OFE_OAUTH_REQUIRED', 'The integration needs sign-in. Connect it in Settings; background jobs never open authentication automatically.', 409);
    if (url.protocol !== 'https:' && !(this.repository.config.NODE_ENV !== 'production' && ['localhost','127.0.0.1','[::1]'].includes(url.hostname))) throw new OperationError('OFE_OAUTH_URL', 'OAuth authorization requires HTTPS.');
    const hash = tokenHash(this.flow.state);
    const context = `mcp-oauth:${this.repository.principal.user.id}:${hash}`;
    await this.repository.database.pool.query(`
      INSERT INTO oauth_states(state_hash,browser_hash,purpose,user_id,workspace_id,owner_id,encrypted_payload,expires_at)
      VALUES($1,$2,'mcp',$3,$4,$5,$6,now()+interval '10 minutes')
    `, [hash, this.flow.browserHash, this.repository.principal.user.id, this.repository.principal.workspaceId, this.config.id,
      this.repository.secrets.encrypt(JSON.stringify({
        verifier: this.verifier, sessionHash: this.flow.sessionHash, configFingerprint: fingerprint(this.config),
      }), context)]);
    this.authorizationUrl = url.toString();
  }
  async invalidateCredentials(scope: 'all' | 'client' | 'tokens' | 'verifier' | 'discovery') {
    const slots = scope === 'all' ? ['oauth-tokens','oauth-client','oauth-discovery'] :
      scope === 'client' ? ['oauth-client'] : scope === 'tokens' ? ['oauth-tokens'] :
        scope === 'discovery' ? ['oauth-discovery'] : [];
    for (const slot of slots) await this.repository.saveSecret(this.config.id, slot, null);
  }
}

export async function beginMcpAuthorization(repository: WorkspaceRepository, config: ConnectorConfig, sessionHash: string) {
  if (config.authMode !== 'oauth') throw new OperationError('OFE_OAUTH_CONFIG', 'Select OAuth authentication for this connector first.', 409);
  const browserToken = opaqueToken();
  const provider = new McpOAuthProvider(config, repository, { state: opaqueToken(), browserHash: tokenHash(browserToken), sessionHash });
  try {
    const result = await auth(provider, { serverUrl: config.url, scope: config.oauth?.scopes.join(' ') });
    if (result === 'AUTHORIZED') return { url: repository.config.publicOrigin, browserToken };
    if (!provider.authorizationUrl) throw new OperationError('OFE_OAUTH_URL', 'The MCP server returned no authorization URL.', 502);
    return { url: provider.authorizationUrl, browserToken };
  } catch (error) {
    if (error instanceof OperationError) throw error;
    throw new OperationError('OFE_OAUTH_CONNECT', 'MCP OAuth could not start. Verify the registered client, issuer, callback URL and provider app approval.', 502);
  }
}

export async function finishMcpAuthorization(
  repository: WorkspaceRepository, config: ConnectorConfig,
  savedPayload: string, state: string, code: string, sessionHash: string,
) {
  const hash = tokenHash(state);
  const saved = z.object({ verifier: z.string(), sessionHash: z.string(), configFingerprint: z.string() }).parse(
    JSON.parse(repository.secrets.decrypt(savedPayload, `mcp-oauth:${repository.principal.user.id}:${hash}`)),
  );
  if (saved.sessionHash !== sessionHash || saved.configFingerprint !== fingerprint(config)) throw new OperationError('OFE_OAUTH_STATE', 'The session or connector changed during authorization. Start sign-in again.', 409);
  const provider = new McpOAuthProvider(config, repository, { state, browserHash: '', sessionHash, verifier: saved.verifier });
  try {
    const result = await auth(provider, { serverUrl: config.url, authorizationCode: code, scope: config.oauth?.scopes.join(' ') });
    if (result !== 'AUTHORIZED') throw new OperationError('OFE_OAUTH_INCOMPLETE', 'OAuth authorization did not complete. Reconnect this integration.', 401);
  } catch (error) {
    if (error instanceof OperationError) throw error;
    throw new OperationError('OFE_OAUTH_EXCHANGE', 'The authorization code could not be verified or exchanged. Start sign-in again.', 401);
  }
}
