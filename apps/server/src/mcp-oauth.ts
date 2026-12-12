import { z } from 'zod';
import type { PoolClient } from 'pg';
import { auth, discoverOAuthServerInfo, type OAuthClientProvider, type OAuthDiscoveryState } from '@modelcontextprotocol/sdk/client/auth.js';
import { OAuthClientInformationFullSchema, OAuthClientInformationSchema, OAuthTokensSchema, type OAuthClientInformationMixed, type OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js';
import type { ConnectorConfig } from '@ofe/contracts';
import type { WorkspaceRepository } from './repository.js';
import { opaqueToken, tokenHash } from './cryptography.js';
import { logFailure, OperationError } from './errors.js';

function fingerprint(config: ConnectorConfig) {
  return tokenHash(JSON.stringify({ url: config.url, authMode: config.authMode, oauth: config.oauth }));
}
const dynamic = (config: ConnectorConfig) => config.oauth?.registration === 'dynamic';
const sameIssuer = (left: string, right: string | undefined) => right !== undefined && left.replace(/\/$/, '') === right.replace(/\/$/, '');
const registrationMethods = ['none', 'client_secret_post', 'client_secret_basic'] as const;
type ClientMethod = typeof registrationMethods[number];
const savedClientSchema = z.union([OAuthClientInformationFullSchema, OAuthClientInformationSchema]);
const lifetimeSchema = z.object({ obtained_at: z.number().finite().optional(), expires_in: z.number().finite().optional() });
const signInRequired = () => new OperationError('OFE_OAUTH_REQUIRED', 'Connect this MCP server in Settings before running its tools.', 409);
interface InteractiveFlow {
  state: string;
  browserHash: string;
  sessionHash: string;
  verifier?: string;
}

function parseTokens(value: string | undefined) {
  if (!value) return undefined;
  const raw: unknown = JSON.parse(value);
  return { tokens: OAuthTokensSchema.parse(raw), ...lifetimeSchema.parse(raw) };
}
// An access token is renewed when it is close to expiry or past half of its lifetime, so regular use
// keeps both the access token and a sliding refresh token alive. Unknown lifetimes wait for a 401.
function stale(stored: NonNullable<ReturnType<typeof parseTokens>>, now = Date.now()) {
  if (stored.obtained_at === undefined || stored.expires_in === undefined) return false;
  const lifetime = stored.expires_in * 1000, age = now - stored.obtained_at;
  return age >= lifetime - 300_000 || age >= lifetime / 2;
}
export function storedSignIn(value: string | undefined): 'renewing' | 'expiring' | undefined {
  try { const stored = parseTokens(value); return stored ? stored.tokens.refresh_token ? 'renewing' : 'expiring' : undefined; } catch { return undefined; }
}

export function oauthFetch(repository: WorkspaceRepository, signal?: AbortSignal): typeof fetch {
  return async (input, init) => {
    const target = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    if (target.protocol !== 'https:' && !(repository.config.NODE_ENV !== 'production' && target.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(target.hostname))) throw new OperationError('OFE_OAUTH_URL', 'OAuth requests require HTTPS.');
    return fetch(input, { ...init, redirect: 'error', signal: AbortSignal.any([...(signal ? [signal] : []), ...(init?.signal ? [init.signal] : []), AbortSignal.timeout(30_000)]) });
  };
}

export class McpOAuthProvider implements OAuthClientProvider {
  authorizationUrl?: string;
  rejected?: 'all' | 'client' | 'tokens';
  addClientAuthentication?: OAuthClientProvider['addClientAuthentication'];
  validateResourceURL?: OAuthClientProvider['validateResourceURL'];
  private verifier?: string;
  private discovery?: OAuthDiscoveryState;
  private registrationMethod: ClientMethod = 'client_secret_basic';
  constructor(
    private readonly config: ConnectorConfig,
    private readonly repository: WorkspaceRepository,
    private readonly flow?: InteractiveFlow,
    private readonly client?: PoolClient,
  ) {
    this.verifier = flow?.verifier;
    const method = this.forcedMethod;
    // An explicit choice overrides both the SDK's preference order and what the server advertises.
    if (method) this.addClientAuthentication = async (headers, parameters) => {
      const information = await this.clientInformation();
      if (!information) throw signInRequired();
      if (method !== 'none' && !information.client_secret) throw new OperationError('OFE_OAUTH_CONFIG', 'This client authentication method needs a client secret. Enter it, or choose a public client.', 409);
      if (method === 'client_secret_basic') headers.set('Authorization', `Basic ${Buffer.from(`${information.client_id}:${information.client_secret}`).toString('base64')}`);
      else {
        parameters.set('client_id', information.client_id);
        if (method === 'client_secret_post' && information.client_secret) parameters.set('client_secret', information.client_secret);
      }
    };
    if (config.oauth?.resourceIndicator === false) this.validateResourceURL = () => Promise.resolve(undefined);
  }

  private get forcedMethod(): ClientMethod | undefined {
    const method = this.config.oauth?.clientAuthentication;
    return method && method !== 'auto' ? method : undefined;
  }
  private read(slot: string) { return this.client ? this.repository.secretWith(this.client, this.config.id, slot) : this.repository.secret(this.config.id, slot); }
  private async write(slot: string, value: string | null) {
    if (this.client) await this.repository.saveSecretWith(this.client, this.config.id, slot, value);
    else await this.repository.saveSecret(this.config.id, slot, value);
  }
  get redirectUrl() { return `${this.repository.config.publicOrigin}/api/v1/mcp/oauth/callback`; }
  get clientMetadata() {
    return {
      redirect_uris: [this.redirectUrl], client_name: 'Open Field Engineer',
      grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'],
      scope: this.config.oauth?.scopes.join(' '),
      token_endpoint_auth_method: this.forcedMethod ?? (dynamic(this.config) ? this.registrationMethod : 'client_secret_post'),
    };
  }
  // Interactive sign-in discovers once, up front, so the requested scope can account for what the server supports.
  useDiscovery(state: OAuthDiscoveryState) {
    this.negotiate(state);
    this.discovery = state;
  }
  discoveryState() { return this.discovery; }
  private negotiate(state: OAuthDiscoveryState) {
    const supported = state.authorizationServerMetadata?.token_endpoint_auth_methods_supported;
    this.registrationMethod = registrationMethods.find((method) => supported?.includes(method)) ?? 'client_secret_basic';
  }
  // Runs before registration: pick a client authentication method the discovered server accepts,
  // and never let a background job register with, or follow, a changed authorization server.
  async saveDiscoveryState(state: OAuthDiscoveryState) {
    if (!dynamic(this.config)) return;
    this.negotiate(state);
    if (this.flow) return;
    const stored = await this.clientInformation();
    if (!stored) throw signInRequired();
    if (stored.issuer && !sameIssuer(stored.issuer, state.authorizationServerUrl)) throw new OperationError('OFE_OAUTH_ISSUER', 'The MCP server now advertises a different authorization server. Reconnect this integration in Settings.', 409);
  }
  state() {
    if (!this.flow) throw signInRequired();
    return this.flow.state;
  }
  async clientInformation(): Promise<OAuthClientInformationMixed | undefined> {
    if (!this.config.oauth) throw new OperationError('OFE_OAUTH_CONFIG', 'Configure OAuth for this connector before connecting.', 409);
    if (dynamic(this.config)) {
      const saved = await this.read('oauth-client');
      return saved ? savedClientSchema.parse(JSON.parse(saved)) : undefined;
    }
    if (!this.config.oauth.clientId) throw new OperationError('OFE_OAUTH_CONFIG', 'Enter the registered OAuth client ID before connecting.', 409);
    if (!this.config.oauth.issuer) throw new OperationError('OFE_OAUTH_ISSUER', 'Enter the authorization server issuer that owns this registered OAuth client.', 409);
    return {
      client_id: this.config.oauth.clientId,
      client_secret: await this.read('oauth-client-secret'),
      issuer: this.config.oauth.issuer,
    };
  }
  async saveClientInformation(information: OAuthClientInformationMixed) {
    if (dynamic(this.config)) {
      if (!this.flow) throw new OperationError('OFE_OAUTH_REQUIRED', 'Client registration needs interactive sign-in. Connect the integration in Settings.', 409);
      await this.write('oauth-client', JSON.stringify(savedClientSchema.parse(information)));
      return;
    }
    const parsed = OAuthClientInformationSchema.parse(information);
    if (parsed.client_id !== this.config.oauth?.clientId || (parsed.issuer && !sameIssuer(parsed.issuer, this.config.oauth?.issuer))) {
      throw new OperationError('OFE_OAUTH_ISSUER', 'The MCP server advertised a different authorization server. Review the connection configuration.', 409);
    }
    await this.write('oauth-client', JSON.stringify(information));
  }
  async stored() {
    const stored = parseTokens(await this.read('oauth-tokens'));
    if (stored && !dynamic(this.config) && stored.tokens.issuer && !sameIssuer(stored.tokens.issuer, this.config.oauth?.issuer)) throw new OperationError('OFE_OAUTH_ISSUER', 'Saved tokens belong to a different authorization server. Reconnect this integration.', 409);
    return stored;
  }
  async tokens(): Promise<OAuthTokens | undefined> { return (await this.stored())?.tokens; }
  // A refresh response may omit the refresh token; the one already held stays valid, so it is kept.
  async saveTokens(tokens: OAuthTokens) {
    if (!dynamic(this.config) && tokens.issuer && !sameIssuer(tokens.issuer, this.config.oauth?.issuer)) throw new OperationError('OFE_OAUTH_ISSUER', 'The token issuer does not match the registered client.', 409);
    const previous = await this.tokens();
    await this.write('oauth-tokens', JSON.stringify({ ...tokens, refresh_token: tokens.refresh_token ?? previous?.refresh_token, obtained_at: Date.now() }));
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
    for (const [name, value] of Object.entries(this.config.oauth?.authorizationParameters ?? {})) url.searchParams.set(name, value);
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
    if (scope === 'all' || scope === 'client' || scope === 'tokens') this.rejected = scope;
    const slots = scope === 'all' ? ['oauth-tokens','oauth-client','oauth-discovery'] :
      scope === 'client' ? ['oauth-client'] : scope === 'tokens' ? ['oauth-tokens'] :
        scope === 'discovery' ? ['oauth-discovery'] : [];
    for (const slot of slots) await this.write(slot, null);
  }
}

// The scope to request: what the connection configures, else what the server advertises, plus
// offline_access whenever the authorization server offers it, so the sign-in can renew itself.
function requestedScope(config: ConnectorConfig, state: OAuthDiscoveryState) {
  const scopes = config.oauth?.scopes.length ? [...config.oauth.scopes] : [...state.resourceMetadata?.scopes_supported ?? []];
  if (state.authorizationServerMetadata?.scopes_supported?.includes('offline_access') && !scopes.includes('offline_access')) scopes.push('offline_access');
  return scopes.length ? scopes.join(' ') : undefined;
}

export async function beginMcpAuthorization(repository: WorkspaceRepository, config: ConnectorConfig, sessionHash: string) {
  if (config.authMode !== 'oauth') throw new OperationError('OFE_OAUTH_CONFIG', 'Select OAuth authentication for this connector first.', 409);
  const browserToken = opaqueToken();
  const provider = new McpOAuthProvider(config, repository, { state: opaqueToken(), browserHash: tokenHash(browserToken), sessionHash });
  const fetchFn = oauthFetch(repository);
  try {
    const information = await discoverOAuthServerInfo(config.url, { fetchFn });
    const discovery: OAuthDiscoveryState = { authorizationServerUrl: String(information.authorizationServerUrl), authorizationServerMetadata: information.authorizationServerMetadata, resourceMetadata: information.resourceMetadata };
    provider.useDiscovery(discovery);
    const result = await auth(provider, { serverUrl: config.url, scope: requestedScope(config, discovery), fetchFn });
    if (result === 'AUTHORIZED') return { url: repository.config.publicOrigin, browserToken };
    if (!provider.authorizationUrl) throw new OperationError('OFE_OAUTH_URL', 'The MCP server returned no authorization URL.', 502);
    return { url: provider.authorizationUrl, browserToken };
  } catch (error) {
    if (error instanceof OperationError) throw error;
    logFailure('MCP OAuth start', error);
    throw new OperationError('OFE_OAUTH_CONNECT', dynamic(config)
      ? 'MCP OAuth could not start. This server may not register clients automatically, or may admit only approved clients. Use a registered OAuth client or a token instead.'
      : 'MCP OAuth could not start. Verify the registered client, issuer, callback URL and provider app approval.', 502);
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
    const result = await auth(provider, { serverUrl: config.url, authorizationCode: code, scope: config.oauth?.scopes.join(' '), fetchFn: oauthFetch(repository) });
    if (result !== 'AUTHORIZED') throw new OperationError('OFE_OAUTH_INCOMPLETE', 'OAuth authorization did not complete. Reconnect this integration.', 401);
  } catch (error) {
    if (error instanceof OperationError) throw error;
    throw new OperationError('OFE_OAUTH_EXCHANGE', 'The authorization code could not be verified or exchanged. Start sign-in again.', 401);
  }
}

const renewalBackoff = new Map<string, number>();
// The access token for one use of a signed-in connection. It renews the sign-in when the token is
// stale or the server just rejected it (`rejected`), one caller at a time: a rotating refresh token
// must never be presented twice, or the authorization server revokes the whole sign-in.
export async function mcpAccessToken(repository: WorkspaceRepository, config: ConnectorConfig, options: { rejected?: string; resourceMetadataUrl?: URL; signal?: AbortSignal } = {}): Promise<string> {
  const usable = (stored: Awaited<ReturnType<McpOAuthProvider['stored']>>) => stored && stored.tokens.access_token !== options.rejected && !stale(stored) ? stored.tokens.access_token : undefined;
  const current = await new McpOAuthProvider(config, repository).stored();
  if (!current) throw signInRequired();
  const ready = usable(current);
  if (ready) return ready;
  const key = `${repository.principal.workspaceId}:${repository.principal.user.id}:${config.id}:mcp-oauth-refresh`;
  const accepted = current.tokens.access_token !== options.rejected ? current.tokens.access_token : undefined;
  // Nothing to renew with, or a renewal just failed: keep using a token the server has not rejected.
  if (accepted && (!current.tokens.refresh_token || (renewalBackoff.get(key) ?? 0) > Date.now())) return accepted;
  const outcome = await repository.transaction(async (client): Promise<{ token: string } | { error: OperationError }> => {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [key]);
    const provider = new McpOAuthProvider(config, repository, undefined, client);
    const stored = await provider.stored();
    if (!stored) return { error: signInRequired() };
    const renewed = usable(stored);
    if (renewed) return { token: renewed };
    const usableUntilRejected = stored.tokens.access_token !== options.rejected ? stored.tokens.access_token : undefined;
    if (!stored.tokens.refresh_token) return usableUntilRejected ? { token: usableUntilRejected } : { error: new OperationError('OFE_OAUTH_REQUIRED', 'This sign-in has expired and the service issued no way to renew it. Sign in again in Settings.', 409) };
    try {
      const result = await auth(provider, { serverUrl: config.url, scope: config.oauth?.scopes.join(' ') || undefined, resourceMetadataUrl: options.resourceMetadataUrl, fetchFn: oauthFetch(repository, options.signal) });
      const token = result === 'AUTHORIZED' ? (await provider.stored())?.tokens.access_token : undefined;
      if (token) { renewalBackoff.delete(key); return { token }; }
    } catch (error) {
      if (options.signal?.aborted) throw error;
      if (provider.rejected) return { error: new OperationError('OFE_OAUTH_REQUIRED', 'The service ended this sign-in (it expired, was revoked or its policy changed). Sign in again in Settings.', 409) };
      if (error instanceof OperationError && error.code !== 'OFE_OAUTH_REQUIRED') return { error };
      logFailure('MCP OAuth renewal', error);
    }
    renewalBackoff.set(key, Date.now() + 60_000);
    // A failed renewal that the service did not reject keeps the sign-in: a token that still works is used, and the next use retries.
    return usableUntilRejected ? { token: usableUntilRejected } : { error: new OperationError('OFE_OAUTH_REFRESH', 'The sign-in could not be renewed right now. It was kept; try again shortly.', 503) };
  });
  if ('error' in outcome) throw outcome.error;
  return outcome.token;
}
