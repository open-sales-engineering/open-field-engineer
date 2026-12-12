import {lazy,Suspense,useEffect,useState,type FormEvent} from 'react';
import { Check, KeyRound, Pencil, Plug, Plus, ShieldCheck, Trash2 } from 'lucide-react';
import { z } from 'zod';
import {
  connectorConfigSchema, defaultTokenHeader, defaultTokenScheme, oauthClientAuthentications, providerConfigSchema,
  type AppState, type ConnectorConfig, type ConnectorSave, type ConnectorSummary,
  connectorDirectory, directoryConnector, type ConnectorDirectoryId, type DiscoveredTool, type ProviderConfig, type ProviderSave, type ProviderSummary, type Result,
} from '@ofe/contracts';
import { Modal } from './Modal';
import { Catalog } from './Catalog';
import {AppearanceSettings} from './AppearanceSettings';
import {CredentialFields} from './CredentialFields';
import {authenticationLabels,ConnectorDirectory} from './ConnectorDirectory';
import {PersonalPreferences} from './PersonalPreferences';
import {nativeDesktop} from '../desktop';
import {uiExperienceSchema,reasoningEffortSchema,reasoningModeSchema,type UiExperience} from '@ofe/contracts/domain';
const AiCustomization=lazy(()=>import('./AiCustomization'));
const CompanySettings=lazy(()=>import('./CompanySettings'));
const Operations=lazy(()=>import('./Operations'));
const NativeProtection=lazy(()=>import('./NativeProtection'));
const NativePreferences=lazy(()=>import('./NativePreferences'));
const NativeUpdates=lazy(()=>import('./NativeUpdates'));
const ApiIntegrationEditor=lazy(()=>import('./ApiIntegrationEditor'));
const ApiRoutingEditor=lazy(()=>import('./ApiRoutingEditor'));

export interface SettingsActions {
  saveProvider(input: ProviderSave): Promise<Result<AppState>>;
  removeProvider(id: string): void;
  listModels(id: string): Promise<Result<string[]>>;
  saveConnector(input: ConnectorSave): Promise<Result<AppState>>;
  removeConnector(id: string): void;
  discoverTools(id: string): Promise<Result<DiscoveredTool[]>>;
  exportWorkspace(): void;
  authorizeConnector(id: string): void;
  disconnectConnector(id: string): void;
  invite(email: string, role: string): Promise<Result<{ url: string; expiresAt: string }>>;
  linkSso(): void;
  applyState(state:AppState):void;
  experience?:UiExperience;
  updateExperience?(experience:UiExperience):void;
  openSetup?():void;
  openTour?():void;
}

const presets = {
  openai: { label: 'OpenAI', url: 'https://api.openai.com/v1', env: 'OPENAI_API_KEY' },
  compatible: { label: 'OpenAI-compatible', url: 'http://127.0.0.1:11434/v1', env: 'OPENAI_COMPATIBLE_API_KEY' },
  anthropic: { label: 'Anthropic', url: 'https://api.anthropic.com/v1', env: 'ANTHROPIC_API_KEY' },
  gemini: { label: 'Google Gemini', url: 'https://generativelanguage.googleapis.com/v1beta', env: 'GEMINI_API_KEY' },
};

function keyDescription(config: ProviderSummary | ConnectorSummary): string {
  if ('authMode' in config && config.authMode === 'oauth') return !config.hasKey ? 'OAuth sign-in required' : config.signIn === 'expiring' ? 'Signed in until this token expires (the service issued no renewal)' : 'Signed in, renews automatically';
  if (config.keyMode === 'none') return 'Keyless endpoint';
  if (!config.hasKey) return 'Key not available';
  return config.keyMode === 'stored' ? 'Server-encrypted key' : `Environment: ${config.keyEnv}`;
}

function ProviderEditor({ provider, secure, onSave, onClose }: {
  provider?: ProviderSummary; secure: boolean;
  onSave(input: ProviderSave): Promise<Result<AppState>>; onClose(): void;
}) {
  const [kind, setKind] = useState<ProviderConfig['kind']>(provider?.kind ?? 'openai');
  const [label, setLabel] = useState(provider?.label ?? '');
  const [baseUrl, setBaseUrl] = useState(provider?.baseUrl ?? presets.openai.url);
  const [model, setModel] = useState(provider?.model ?? '');
  const [keyMode, setKeyMode] = useState<ProviderConfig['keyMode']>(provider?.keyMode ?? (secure ? 'stored' : 'environment'));
  const [keyEnv, setKeyEnv] = useState(provider?.keyEnv ?? presets.openai.env);
  const [apiKey, setApiKey] = useState('');
  const [toolsEnabled, setToolsEnabled] = useState(provider?.toolsEnabled !== false);
  const [maxOutputTokens,setMaxOutputTokens]=useState(provider?.maxOutputTokens??4096);
  const [reasoningEffort,setReasoningEffort]=useState<ProviderConfig['reasoningEffort']>(provider?.reasoningEffort);
  const [reasoningMode,setReasoningMode]=useState<ProviderConfig['reasoningMode']>(provider?.reasoningMode);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  function changeKind(value: string) {
    const next = providerConfigSchema.shape.kind.parse(value);
    setKind(next);
    setReasoningMode(undefined);
    setBaseUrl(presets[next].url);
    setKeyEnv(presets[next].env);
    setKeyMode(next === 'compatible' ? 'none' : secure ? 'stored' : 'environment');
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    const parsed = providerConfigSchema.safeParse({
      id: provider?.id ?? crypto.randomUUID(), label, kind, baseUrl, model, toolsEnabled,maxOutputTokens,reasoningEffort,reasoningMode,
      keyMode, keyEnv: keyMode === 'environment' ? keyEnv : undefined,
    });
    if (!parsed.success) { setError(parsed.error.issues.map((issue) => issue.message).join(' ')); return; }
    setBusy(true);
    setError('');
    const key = apiKey.trim();
    setApiKey('');
    const result = await onSave({ config: parsed.data, apiKey: keyMode === 'stored' && key ? key : undefined });
    setBusy(false);
    if (result.ok) onClose();
    else setError(result.error.message);
  }
  return <Modal title={provider ? 'Edit model provider' : 'Add model provider'} onClose={onClose} busy={busy}>
    <form className="form-stack" onSubmit={(event) => { void submit(event); }}>
      {error && <p role="alert" className="form-error">{error}</p>}
      <label>Provider protocol<select value={kind} onChange={(event) => changeKind(event.target.value)} disabled={busy}>{Object.entries(presets).map(([id, preset]) => <option key={id} value={id}>{preset.label}</option>)}</select></label>
      <label>Display name<input required maxLength={200} placeholder={`My ${presets[kind].label} provider`} value={label} onChange={(event) => setLabel(event.target.value)} disabled={busy} /></label>
      <label>API base URL<input required type="url" value={baseUrl} onChange={(event) => setBaseUrl(event.target.value)} disabled={busy} /><span className="help">Use the API root, including /v1 or /v1beta. HTTP is allowed only on localhost.</span></label>
      <label>Model ID<input required maxLength={200} placeholder="Enter a model available to your endpoint" value={model} onChange={(event) => setModel(event.target.value)} disabled={busy} /></label>
      <CredentialFields mode={keyMode} setMode={setKeyMode} environment={keyEnv} setEnvironment={setKeyEnv} apiKey={apiKey} setApiKey={setApiKey} stored={provider?.keyMode === 'stored' && provider.hasKey} secure={secure} busy={busy} allowNone={kind === 'compatible'} />
      <label className="check-label"><input type="checkbox" checked={toolsEnabled} onChange={(event) => setToolsEnabled(event.target.checked)} disabled={busy} />Enable function calling for this model</label>
      <p className="help">Turn function calling off for text-only endpoints. Account context still works; external connectors require function calling.</p>
      <div className="form-row"><label>Maximum output tokens<input type="number" required min={256} max={32768} value={maxOutputTokens} onChange={(event)=>setMaxOutputTokens(Number(event.target.value))} disabled={busy}/></label><label>Reasoning effort<select value={reasoningEffort??''} onChange={(event)=>setReasoningEffort(event.target.value?reasoningEffortSchema.parse(event.target.value):undefined)} disabled={busy}><option value="">Provider default</option>{reasoningEffortSchema.options.map(effort=><option key={effort} value={effort}>{effort}</option>)}</select></label></div>
      <label>Default reasoning protocol mode<select value={reasoningMode??''} disabled={busy} onChange={event=>setReasoningMode(event.target.value?reasoningModeSchema.parse(event.target.value):undefined)}><option value="">Existing protocol default</option>{(kind==='anthropic'?reasoningModeSchema.options:[kind==='gemini'?'budget':'native']).map(mode=><option key={mode} value={mode}>{mode}</option>)}</select></label>
      <p className="help">Saved defaults are explicit configuration, not discovered support. Chat has live native metadata and optional consented synthetic probes. Unsupported choices fail explicitly. Anthropic manual budget mode needs at least 1,536 output tokens; adaptive/native effort is separate.</p>
      <footer className="modal-footer"><button type="button" className="button secondary" onClick={onClose} disabled={busy}>Cancel</button><button type="submit" className="button" disabled={busy}>{busy ? 'Saving...' : 'Save provider'}</button></footer>
    </form>
  </Modal>;
}

// "Name: value" or "name=value" lines; a line without a separator is a bare name.
const pairs = (text: string, separator: string) => text.split('\n').map((line) => line.trim()).filter(Boolean).map((line): [string, string] => {
  const index = line.indexOf(separator);
  return index < 0 ? [line, ''] : [line.slice(0, index).trim(), line.slice(index + 1).trim()];
});
const lines = (values: Readonly<Record<string, string>> | undefined, separator: string) => Object.entries(values ?? {}).map(([name, value]) => `${name}${separator}${value}`).join('\n');
const clientAuthenticationLabels: Record<typeof oauthClientAuthentications[number], string> = {
  auto: 'Automatic (what the server supports)', none: 'Public client with PKCE, no secret',
  client_secret_post: 'Client secret in the request body', client_secret_basic: 'Client secret as HTTP Basic',
};

function ConnectorEditor({ connector, preset, secure, onSave, onClose }: {
  connector?: ConnectorSummary; preset?: ConnectorDirectoryId; secure: boolean;
  onSave(input: ConnectorSave): Promise<Result<AppState>>; onClose(): void;
}) {
  const [kind, setKind] = useState<ConnectorConfig['kind']>(connector?.kind ?? 'mcp');
  const presetInfo = directoryConnector(connector?.preset ?? preset);
  const firstAuthentication = presetInfo?.authentication[0];
  const [label, setLabel] = useState(connector?.label ?? presetInfo?.name ?? '');
  const [url, setUrl] = useState(connector?.url ?? presetInfo?.url ?? '');
  const [repository, setRepository] = useState(connector?.repository ?? '');
  const [keyMode, setKeyMode] = useState<ConnectorConfig['keyMode']>(connector?.keyMode ?? 'none');
  const [keyEnv, setKeyEnv] = useState(connector?.keyEnv ?? 'ISSUE_TRACKER_TOKEN');
  const [apiKey, setApiKey] = useState('');
  const [authMode, setAuthMode] = useState<'token' | 'oauth' | 'none'>(connector?.authMode ?? (firstAuthentication === 'token' ? 'token' : firstAuthentication ? 'oauth' : 'none'));
  const [registration, setRegistration] = useState<'registered' | 'dynamic'>(connector?.oauth?.registration ?? (connector ? 'registered' : presetInfo?.authentication.find((mode) => mode !== 'token') ?? 'dynamic'));
  const [clientId, setClientId] = useState(connector?.oauth?.clientId ?? '');
  const [clientSecret, setClientSecret] = useState('');
  const [issuer, setIssuer] = useState(connector?.oauth?.issuer ?? presetInfo?.issuer ?? '');
  const [scopes, setScopes] = useState(connector?.oauth?.scopes.join(' ') ?? presetInfo?.scopes?.join(' ') ?? '');
  const signInDefaults = connector ? connector.oauth : presetInfo?.oauth;
  const [clientAuthentication, setClientAuthentication] = useState(signInDefaults?.clientAuthentication ?? 'auto');
  const [signInParameters, setSignInParameters] = useState(lines(signInDefaults?.authorizationParameters, '='));
  const [resourceIndicator, setResourceIndicator] = useState(signInDefaults?.resourceIndicator !== false);
  const [tokenHeaderName, setTokenHeaderName] = useState(connector?.auth?.tokenHeader ?? defaultTokenHeader);
  const [tokenScheme, setTokenScheme] = useState(connector?.auth?.tokenScheme ?? (connector?.auth?.tokenHeader ? '' : defaultTokenScheme));
  const [extraHeaders, setExtraHeaders] = useState(lines(connector?.auth?.headers, ': '));
  const [secretHeaders, setSecretHeaders] = useState((connector?.auth?.secretHeaders ?? []).join('\n'));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event: FormEvent) {
    event.preventDefault();
    const header = tokenHeaderName.trim() || defaultTokenHeader;
    const customToken = authMode === 'token' && (header !== defaultTokenHeader || tokenScheme.trim() !== defaultTokenScheme);
    const secretLines = pairs(secretHeaders, ':'), secretNames = secretLines.map(([name]) => name), secretValues = Object.fromEntries(secretLines.filter(([, value]) => value));
    const parsed = connectorConfigSchema.safeParse({
      id: connector?.id ?? crypto.randomUUID(), label, kind, url, repository: kind === 'issues' ? repository : undefined,
      keyMode: authMode === 'oauth' || authMode === 'none' ? 'none' : keyMode === 'none' ? 'stored' : keyMode,
      keyEnv: keyMode === 'environment' ? keyEnv : undefined,
      enabled: connector?.enabled ?? false, allowedTools: connector?.allowedTools ?? [],
      preset: connector?.preset ?? preset,
      authMode,
      oauth: authMode === 'oauth' ? {
        registration, ...(registration === 'registered' ? { clientId, issuer: issuer || undefined } : {}), scopes: scopes.split(/\s+/).filter(Boolean),
        ...(clientAuthentication !== 'auto' ? { clientAuthentication } : {}),
        ...(signInParameters.trim() ? { authorizationParameters: Object.fromEntries(pairs(signInParameters, '=')) } : {}),
        ...(resourceIndicator ? {} : { resourceIndicator: false }),
      } : undefined,
      auth: kind === 'mcp' && (customToken || extraHeaders.trim() || secretNames.length) ? {
        ...(customToken ? { ...(header !== defaultTokenHeader ? { tokenHeader: header } : {}), tokenScheme: tokenScheme.trim() } : {}),
        ...(extraHeaders.trim() ? { headers: Object.fromEntries(pairs(extraHeaders, ':')) } : {}),
        ...(secretNames.length ? { secretHeaders: secretNames } : {}),
      } : undefined,
    });
    if (!parsed.success) { setError(parsed.error.issues.map((issue) => issue.message).join(' ')); return; }
    setBusy(true);
    setError('');
    const key = apiKey.trim();
    setApiKey('');
    const secret = clientSecret;
    setClientSecret('');
    setSecretHeaders(secretNames.join('\n'));
    const result = await onSave({ config: parsed.data, apiKey: authMode === 'token' && key ? key : undefined, clientSecret: authMode === 'oauth' && registration === 'registered' && secret ? secret : undefined, ...(Object.keys(secretValues).length ? { secretHeaders: secretValues } : {}) });
    setBusy(false);
    if (result.ok) onClose();
    else setError(result.error.message);
  }
  const variants = kind === 'mcp' ? presetInfo?.variants : undefined;
  return <Modal title={connector ? 'Edit connector' : presetInfo ? `Connect ${presetInfo.name}` : 'Add connector'} onClose={onClose} busy={busy}>
    <form className="form-stack" onSubmit={(event) => { void submit(event); }}>
      {error && <p role="alert" className="form-error">{error}</p>}
      {presetInfo && <p className="help">{presetInfo.setup} Supported here: {presetInfo.authentication.map((mode) => authenticationLabels[mode]).join('; ')}.{presetInfo.docsUrl && <> <a href={presetInfo.docsUrl} target="_blank" rel="noreferrer">{presetInfo.name} setup guide</a></>}</p>}
      <label>Connector type<select value={kind} onChange={(event) => {
        const next = connectorConfigSchema.shape.kind.parse(event.target.value);
        setKind(next); setUrl(next === 'issues' ? 'https://api.github.com' : '');
      }} disabled={busy}><option value="mcp">MCP (Streamable HTTP)</option><option value="issues">GitHub Issues (one repository)</option></select></label>
      <label>Display name<input required maxLength={200} value={label} onChange={(event) => setLabel(event.target.value)} disabled={busy} /></label>
      {variants && <label>Region or environment<select value={variants.some((variant) => variant.url === url) ? url : ''} disabled={busy} onChange={(event) => {
        const variant = variants.find((item) => item.url === event.target.value);
        if (variant) { setUrl(variant.url); setIssuer(variant.issuer ?? presetInfo?.issuer ?? ''); }
      }}>{!variants.some((variant) => variant.url === url) && <option value="">Custom endpoint</option>}{variants.map((variant) => <option key={variant.url} value={variant.url}>{variant.label}</option>)}</select></label>}
      <label>{kind === 'mcp' ? 'MCP endpoint URL' : 'Issue API base URL'}<input required type="url" placeholder="https://your-server.example/mcp" value={url} onChange={(event) => setUrl(event.target.value)} disabled={busy} /></label>
      {kind === 'issues' && <label>Repository<input required placeholder="your-org/your-repo" value={repository} onChange={(event) => setRepository(event.target.value)} disabled={busy} /><span className="help">Reads issue-list entries from this repository only. Pull requests and writes are excluded.</span></label>}
      <label>Authentication<select value={authMode} disabled={busy} onChange={(event) => {
        const mode = z.enum(['token','oauth','none']).parse(event.target.value); setAuthMode(mode); setKeyMode(mode === 'token' ? 'stored' : 'none');
      }}><option value="none">No authentication</option><option value="token">Token or API key</option><option value="oauth">OAuth / SSO to this MCP server</option></select></label>
      {authMode === 'token' && <CredentialFields mode={keyMode === 'none' ? 'stored' : keyMode} setMode={setKeyMode} environment={keyEnv} setEnvironment={setKeyEnv} apiKey={apiKey} setApiKey={setApiKey} stored={connector?.keyMode === 'stored' && connector.hasKey} secure={secure} busy={busy} allowNone={false} />}
      {authMode === 'oauth' && <>
        <label>OAuth client<select value={registration} disabled={busy} onChange={(event) => setRegistration(z.enum(['registered','dynamic']).parse(event.target.value))}><option value="dynamic">Register automatically with the server</option><option value="registered">Use my registered OAuth client</option></select></label>
        {registration === 'registered' ? <>
          <label>Registered OAuth client ID<input value={clientId} onChange={(event) => setClientId(event.target.value)} required disabled={busy} /></label>
          <label>Client secret (leave blank to preserve an existing secret)<input value={clientSecret} type="password" autoComplete="new-password" onChange={(event) => setClientSecret(event.target.value)} disabled={busy} /></label>
          <label>Authorization server issuer<input value={issuer} type="url" onChange={(event) => setIssuer(event.target.value)} required disabled={busy} placeholder="https://your-authorization-server.example" /></label>
          <p className="help">Register this callback URL with the vendor: <code>{location.origin}/api/v1/mcp/oauth/callback</code></p>
        </> : <p className="help">Sign-in discovers the server's authorization server and registers this app as a client. The registration is stored encrypted with your connection. Servers without automatic registration fail explicitly; nothing falls back to another method.</p>}
        <label>Requested scopes<input value={scopes} onChange={(event) => setScopes(event.target.value)} disabled={busy} /><span className="help">Space separated. Leave blank to request the scopes the server advertises. Offline access is added when the server offers it, so you sign in once and the connection renews itself.</span></label>
      </>}
      {kind === 'mcp' && <details className="advanced-fields" open={Boolean(connector?.auth || signInDefaults?.clientAuthentication || signInDefaults?.authorizationParameters || signInDefaults?.resourceIndicator === false)}>
        <summary>Advanced authentication</summary>
        <div className="form-stack">
          {authMode === 'token' && <div className="form-row">
            <label>Token header<input value={tokenHeaderName} onChange={(event) => setTokenHeaderName(event.target.value)} disabled={busy} placeholder={defaultTokenHeader} /></label>
            <label>Token scheme<input value={tokenScheme} onChange={(event) => setTokenScheme(event.target.value)} disabled={busy} placeholder="None: send the bare token" /><span className="help">Bearer by default. Clear it for servers that expect the bare key, for example in X-API-Key.</span></label>
          </div>}
          {authMode === 'oauth' && <>
            <label>Client authentication<select value={clientAuthentication} disabled={busy} onChange={(event) => setClientAuthentication(z.enum(oauthClientAuthentications).parse(event.target.value))}>{oauthClientAuthentications.map((method) => <option key={method} value={method}>{clientAuthenticationLabels[method]}</option>)}</select></label>
            <label>Additional sign-in parameters<textarea rows={2} value={signInParameters} onChange={(event) => setSignInParameters(event.target.value)} disabled={busy} placeholder="access_type=offline" /><span className="help">One name=value per line, added to the authorization request. Some services need one to issue a renewable sign-in.</span></label>
            <label className="check-label"><input type="checkbox" checked={resourceIndicator} onChange={(event) => setResourceIndicator(event.target.checked)} disabled={busy} />Send the resource indicator</label>
            <p className="help">Turn it off only for authorization servers that reject the resource parameter.</p>
          </>}
          <label>Additional headers<textarea rows={2} value={extraHeaders} onChange={(event) => setExtraHeaders(event.target.value)} disabled={busy} placeholder="X-Workspace-Id: your-workspace" /><span className="help">One Name: value per line, sent with every request to this server. Not for secrets.</span></label>
          <label>Secret headers<textarea rows={2} value={secretHeaders} onChange={(event) => setSecretHeaders(event.target.value)} disabled={busy} placeholder="X-Second-Key: value" autoComplete="off" spellCheck={false} /><span className="help">One Name: value per line, encrypted by the server and never shown again. {connector?.storedSecretHeaders?.length ? `Stored: ${connector.storedSecretHeaders.join(', ')}. Keep a name without a value to preserve it.` : 'For servers that need more than one key.'}</span></label>
          <p className="help">Changing how a connection authenticates clears its sign-in and reviewed tools, so discover and allow its tools again.</p>
        </div>
      </details>}
      <p className="help">New connectors start disabled. For MCP, discover and select allowed tools, then enable the connector. Every external call requires approval. Only trusted servers should be connected.</p>
      <footer className="modal-footer"><button type="button" className="button secondary" onClick={onClose} disabled={busy}>Cancel</button><button type="submit" className="button" disabled={busy}>{busy ? 'Saving...' : 'Save connector'}</button></footer>
    </form>
  </Modal>;
}

function ToolSelection({ connector, tools, onSave, onClose }: {
  connector: ConnectorSummary; tools: DiscoveredTool[];
  onSave(input: ConnectorSave): Promise<Result<AppState>>; onClose(): void;
}) {
  const obsolete = connector.allowedTools.filter((name) => !tools.some((tool) => tool.name === name && !tool.unsupportedReason));
  const [selected, setSelected] = useState(connector.allowedTools.filter((name) => !obsolete.includes(name)));
  const [search,setSearch]=useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save() {
    setBusy(true);
    const result = await onSave({ config: { ...connector, allowedTools: selected } });
    setBusy(false);
    if (result.ok) onClose();
    else setError(result.error.message);
  }
  return <Modal title={`Allowed tools: ${connector.label}`} onClose={onClose} busy={busy} wide>
    <div className="form-stack">
      <p className="help">Selection limits what the model can request. Server annotations are hints, not security guarantees. Approve the exact arguments before every external call.</p>
      {obsolete.length > 0 && <p className="help warning-text">Previously allowed tools are unavailable or unsupported and will be removed if you save: {obsolete.join(', ')}.</p>}
      {error && <p role="alert" className="form-error">{error}</p>}
      <label>Filter discovered tools<input type="search" value={search} onChange={(event)=>setSearch(event.target.value)} disabled={busy}/></label>
      <div className="inline"><button className="button secondary small" type="button" disabled={busy} onClick={()=>setSelected(tools.filter((tool)=>!tool.unsupportedReason).map((tool)=>tool.name))}>Allow all supported tools</button><button className="text-button" type="button" disabled={busy} onClick={()=>setSelected([])}>Clear selection</button><span className="tag">{selected.length} selected</span></div>
      <div className="tool-selection">{tools.filter((tool)=>`${tool.name} ${tool.description}`.toLowerCase().includes(search.toLowerCase())).map((tool) => <label className="tool-option" key={tool.name}><input type="checkbox" checked={selected.includes(tool.name)} disabled={busy || Boolean(tool.unsupportedReason)}
        onChange={(event) => setSelected((current) => event.target.checked ? [...current, tool.name] : current.filter((name) => name !== tool.name))} />
        <span>{tool.name}<small>{tool.description || 'No description supplied.'}</small><em>{tool.unsupportedReason ?? (tool.readOnlyHint ? 'Server claims read-only' : 'May write or change external state')}</em></span>
      </label>)}</div>
      {!tools.length && <p>No tools were exposed by this server.</p>}
      <footer className="modal-footer"><button className="button secondary" type="button" onClick={onClose} disabled={busy}>Cancel</button><button className="button" type="button" onClick={() => { void save(); }} disabled={busy}>{busy ? 'Saving...' : 'Save allowed tools'}</button></footer>
    </div>
  </Modal>;
}

export function Settings({ state, actions }: { state: AppState; actions: SettingsActions }) {
  const [query,setQuery]=useState('');
  useEffect(()=>{
    if(!location.hash.startsWith('#settings-'))return;
    const frame=window.requestAnimationFrame(()=>{
      const target=document.getElementById(location.hash.slice(1));
      target?.focus({preventScroll:true});target?.scrollIntoView({block:'start'});
    });
    return()=>window.cancelAnimationFrame(frame);
  },[]);
  const sections=[
    {id:'settings-demo',label:'Demo workspace',terms:'fictional mock sample data create open reset sandbox'},
    {id:'settings-appearance',label:'Appearance',terms:'theme dark light system'},
    {id:'settings-personal',label:'Role, features, navigation, shortcuts and setup',terms:'role persona job customer success support software field engineer labels vocabulary features graduated experimental stable latest keyboard hotkey groups rename hide order notification countdown onboarding tour'},
    {id:'settings-company',label:'Company context, topics and offerings',terms:'company business product service plan tier pricing license seat metered consumption hybrid allowance overage add-on'},
    {id:'settings-catalog',label:'Customer catalogs and fiscal periods',terms:'fiscal year quarter half status executive territory competitor partner'},
    {id:'settings-ai',label:'AI customization and memory',terms:'model tier prompts budget retention memory'},
    {id:'settings-operations',label:'Operations and data export',terms:'diagnostics logs server backup connection export'},
    ...(nativeDesktop()?[{id:'settings-native',label:'Native protection and startup',terms:'passphrase hint recovery kit encrypted offline snapshot lock suspend tray close login startup signed update installer TUF publisher'}]:[]),
    {id:'settings-account',label:'Account and membership',terms:'user profile SSO invitation role'},
    {id:'settings-mcp',label:'Connector directory',terms:`MCP OAuth tools ${connectorDirectory.map(entry=>entry.name).join(' ')}`},
    {id:'settings-api',label:'API integrations',terms:'REST Slack GitHub Zendesk API-first routing pairing'},
    {id:'settings-providers',label:'Model providers',terms:'OpenAI Anthropic Gemini compatible reasoning output tokens model key'},
    {id:'settings-connectors',label:'External connectors',terms:'permissions allowed tools credentials endpoint API MCP OAuth'},
  ];
  const [providerEditor, setProviderEditor] = useState<{ provider?: ProviderSummary }>();
  const [connectorEditor, setConnectorEditor] = useState<{ connector?: ConnectorSummary; preset?: ConnectorDirectoryId }>();
  const [apiEditor,setApiEditor]=useState<{connector?:ConnectorSummary;service?:NonNullable<ConnectorConfig['api']>['service']}>();
  const [routing,setRouting]=useState<ConnectorSummary>();
  const [tools, setTools] = useState<{ connector: ConnectorSummary; tools: DiscoveredTool[] }>();
  const [models, setModels] = useState<{ provider: ProviderSummary; ids: string[] }>();
  const [pending, setPending] = useState('');
  const [pendingToggle, setPendingToggle] = useState<{ id: string; enabled: boolean }>();
  const [invitationEmail, setInvitationEmail] = useState('');
  const [invitationRole, setInvitationRole] = useState('member');
  const [invitationUrl, setInvitationUrl] = useState('');
  const [error, setError] = useState('');
  async function modelList(provider: ProviderSummary) {
    setPending(provider.id); setError('');
    const result = await actions.listModels(provider.id);
    setPending('');
    if (result.ok) setModels({ provider, ids: result.value });
    else setError(result.error.message);
  }
  async function toolList(connector: ConnectorSummary) {
    setPending(connector.id); setError('');
    const result = await actions.discoverTools(connector.id);
    setPending('');
    if (result.ok) setTools({ connector, tools: result.value });
    else setError(result.error.message);
  }
  async function toggleConnector(connector: ConnectorSummary) {
    setPending(connector.id); setError('');
    setPendingToggle({ id: connector.id, enabled: !connector.enabled });
    const result = await actions.saveConnector({ config: { ...connector, enabled: !connector.enabled } });
    setPendingToggle(undefined);
    setPending('');
    if (!result.ok) setError(result.error.message);
  }
  async function chooseModel(provider: ProviderSummary, model: string) {
    setPending(provider.id); setError('');
    const result = await actions.saveProvider({ config: { ...provider, model } });
    setPending('');
    if (result.ok) setModels(undefined);
    else setError(result.error.message);
  }
  async function createInvitation(event: FormEvent) {
    event.preventDefault();
    setPending('invitation'); setError(''); setInvitationUrl('');
    const result = await actions.invite(invitationEmail, invitationRole);
    setPending('');
    if (result.ok) setInvitationUrl(result.value.url); else setError(result.error.message);
  }
  return <div className="settings-stack">
    <nav aria-label="Searchable settings sections" className="panel panel-padding"><label>Search settings<input type="search" value={query} onChange={event=>setQuery(event.target.value)} placeholder="Search sections and controls"/></label><div className="row-actions">{sections.filter(section=>`${section.label} ${section.terms}`.toLowerCase().includes(query.toLowerCase())).map(section=><a key={section.id} href={`#${section.id}`} onClick={()=>document.getElementById(section.id)?.focus()}>{section.label}</a>)}</div></nav>
    <div id="settings-appearance" tabIndex={-1}><AppearanceSettings/></div>
    {actions.updateExperience&&<PersonalPreferences experience={actions.experience??uiExperienceSchema.parse({settings:{},version:0})} onChange={actions.updateExperience} onSetup={()=>actions.openSetup?.()} onTour={()=>actions.openTour?.()}/>}
    <section className="privacy-strip"><ShieldCheck size={25} aria-hidden="true" /><div><strong>Shared workspace. Private integration credentials.</strong><p>PostgreSQL and encrypted credentials live on your server, not this client. Each user's provider and MCP credentials are isolated. Only selected evidence is sent to a model or an explicitly approved tool.</p></div></section>
    <div id="settings-company" tabIndex={-1}><Suspense fallback={<p role="status">Loading company configuration...</p>}><CompanySettings key={`${state.workspaceId}:${state.user.id}`} state={state} onChange={actions.applyState}/></Suspense></div>
    <div id="settings-catalog" tabIndex={-1}><Catalog state={state} onChange={actions.applyState}/></div>
    <div id="settings-ai" tabIndex={-1}><Suspense fallback={<p role="status">Loading AI customization...</p>}><AiCustomization state={state}/></Suspense></div>
    <div id="settings-operations" tabIndex={-1}><Suspense fallback={<p role="status">Loading server operations...</p>}><Operations state={state}/></Suspense></div>
    {nativeDesktop()&&<div id="settings-native" tabIndex={-1} className="settings-stack"><Suspense fallback={<p role="status">Loading native profile protection...</p>}><NativeProtection key={`${state.user.id}:${state.workspaceId}`} state={state}/></Suspense>
    <Suspense fallback={<p role="status">Loading native tray preferences...</p>}><NativePreferences key={`${state.user.id}:${state.workspaceId}`} state={state}/></Suspense><Suspense fallback={<p role="status">Loading signed native updates...</p>}><NativeUpdates/></Suspense></div>}
    {error && <p role="alert" className="form-error">{error}</p>}
    {state.demo&&<p id="demo-live-policy" className="help">These are disconnected fictional examples. Live credentials, integrations and account linking are disabled in the demo workspace.</p>}
    <fieldset className="settings-live-services" disabled={Boolean(state.demo)} aria-describedby={state.demo?'demo-live-policy':undefined}>
    <legend className="sr-only">Live integrations and account linking</legend>
    <section className="panel" id="settings-account" tabIndex={-1}><div className="panel-heading"><h3>Your account</h3></div><div className="settings-content backup-row">
      <div><h4>{state.user.displayName}</h4><p>{state.user.email} / {state.workspaceName} / {state.role}. Career information and integration credentials are private to your user.</p></div>
      <button className="button secondary" type="button" onClick={actions.linkSso}>Link SSO identity</button>
    </div></section>
    {!state.demo&&(state.role === 'owner' || state.role === 'admin') && <section className="panel"><div className="panel-heading"><h3>Invite a workspace member</h3></div>
      <form className="form-stack" onSubmit={(event) => { void createInvitation(event); }}>
        <div className="form-row"><label>Invite email<input type="email" required value={invitationEmail} onChange={(event) => setInvitationEmail(event.target.value)} disabled={Boolean(pending)} /></label>
          <label>Workspace role<select value={invitationRole} onChange={(event) => setInvitationRole(event.target.value)} disabled={Boolean(pending)}><option value="member">Member</option><option value="viewer">Viewer</option><option value="admin">Administrator</option></select></label></div>
        <button className="button" type="submit" disabled={Boolean(pending)}>Create invitation</button>
        {invitationUrl && <label>Single-use invitation link<input readOnly value={invitationUrl} onFocus={(event) => event.target.select()} /><span className="help">Share this link privately. It expires in 72 hours and is bound to the invited email address.</span></label>}
      </form>
    </section>}
    <section className="panel" id="settings-mcp" tabIndex={-1}><div className="panel-heading"><div><span className="eyebrow">Vendor-hosted MCP servers</span><h3>Connector directory</h3></div></div><div className="settings-content">
      <ConnectorDirectory connectors={state.connectors} disabled={Boolean(pending)} onConnect={(preset) => setConnectorEditor({ preset })} />
    </div></section>
    <section className="panel" id="settings-api" tabIndex={-1}><div className="panel-heading"><h3>API integrations / API-first routing</h3></div><div className="settings-content preset-grid">
      {(['slack','github','zendesk','salesforce','generic']as const).map(service=><article className="preset-card" key={service}><h4>{service==='generic'?'Custom JSON REST':`${service[0]!.toUpperCase()}${service.slice(1)} API`}</h4><p>{service==='generic'?'Declare reviewed REST operations for another service without an MCP server.':'Native operations with server-encrypted credentials and exact request approvals.'}</p><button className="button secondary" type="button" disabled={Boolean(pending)} onClick={()=>setApiEditor({service})}>{service==='generic'?'Add REST API':`Connect ${service==='github'?'GitHub':service==='zendesk'?'Zendesk':service==='salesforce'?'Salesforce':'Slack'} API`}</button></article>)}
      <p className="help">Keep both connections. Use API-first pairings on an MCP connection for equivalent operations. Unsupported API variants remain MCP-only; API failures never trigger a second transport. Google/Outlook APIs remain in Work Week; release feeds already use HTTP directly.</p>
    </div></section>
    <section className="panel" id="settings-providers" tabIndex={-1}><div className="panel-heading"><div><span className="eyebrow">Bring your own model</span><h3>Model providers</h3></div><button className="button" type="button" disabled={Boolean(pending)} onClick={() => setProviderEditor({})}><Plus size={16} aria-hidden="true" />Add provider</button></div>
      <div className="settings-content">{state.providers.length ? state.providers.map((provider) => <article className="configuration-card" key={provider.id}>
        <span className="configuration-icon"><KeyRound size={21} aria-hidden="true" /></span><div className="configuration-body"><h4>{provider.label}<span className="tag">{presets[provider.kind].label}</span></h4><p>{provider.model}</p><code>{provider.baseUrl}</code><small>{keyDescription(provider)} / {provider.toolsEnabled === false ? 'Context-only mode' : 'Function calling enabled'}</small></div>
        <div className="configuration-actions"><button className="button secondary small" type="button" disabled={Boolean(pending)} onClick={() => { void modelList(provider); }}>{pending === provider.id ? 'Checking...' : 'Test and list models'}</button><button className="icon-button" type="button" disabled={Boolean(pending)} aria-label={`Edit ${provider.label}`} onClick={() => setProviderEditor({ provider })}><Pencil size={16} aria-hidden="true" /></button><button className="icon-button" type="button" disabled={Boolean(pending)} aria-label={`Delete ${provider.label}`} onClick={() => actions.removeProvider(provider.id)}><Trash2 size={16} aria-hidden="true" /></button></div>
      </article>) : <p className="settings-empty">Add OpenAI, Anthropic, Gemini, or an OpenAI-compatible endpoint. Local Ollama and LM Studio endpoints can run without a key.</p>}</div>
    </section>
    <section className="panel" id="settings-connectors" tabIndex={-1}><div className="panel-heading"><div><span className="eyebrow">Optional and explicitly scoped</span><h3>External connectors</h3></div><button className="button secondary" type="button" disabled={Boolean(pending)} onClick={() => setConnectorEditor({})}><Plus size={16} aria-hidden="true" />Add connector</button></div>
      <div className="settings-content">{state.connectors.filter((row)=>row.kind==='mcp'||row.kind==='api'||row.kind==='issues').length ? state.connectors.filter((row)=>row.kind==='mcp'||row.kind==='api'||row.kind==='issues').map((connector) => <article className="configuration-card" key={connector.id}>
        <span className="configuration-icon"><Plug size={21} aria-hidden="true" /></span><div className="configuration-body"><h4>{connector.label}<span className="tag">{connector.kind === 'mcp' ? 'MCP' : 'API'}</span></h4><code>{connector.url}</code><small>{keyDescription(connector)}{connector.repository ? ` / ${connector.repository}` : ` / ${connector.allowedTools.length} allowed tools`}{connector.kind==='mcp'?` / ${Object.keys(connector.apiAlternatives??{}).length} API-first pairings`:''}</small>
          <label className="check-label"><input type="checkbox" checked={pendingToggle?.id === connector.id ? pendingToggle.enabled : connector.enabled} disabled={Boolean(pending) || ((connector.kind === 'mcp'||connector.kind==='api') && !connector.allowedTools.length)} onChange={() => { void toggleConnector(connector); }} />Enable for assistant selection</label>{pendingToggle?.id === connector.id && <small role="status">Saving connector selection...</small>}</div>
        <div className="configuration-actions">
          {connector.authMode === 'oauth' && <><button className="button secondary small" type="button" onClick={() => actions.authorizeConnector(connector.id)}>Sign in</button><button className="text-button" type="button" onClick={() => actions.disconnectConnector(connector.id)}>Disconnect</button></>}
          {(connector.kind === 'mcp'||connector.kind==='api') && <button className="button secondary small" type="button" disabled={Boolean(pending)} onClick={() => { void toolList(connector); }}>{pendingToggle?.id === connector.id ? 'Saving...' : pending === connector.id ? 'Checking...' : connector.kind==='api'?'Review API operations':'Discover and allow tools'}</button>}{connector.kind==='mcp'&&connector.allowedTools.length>0&&<button className="button secondary small" type="button" disabled={Boolean(pending)} onClick={()=>setRouting(connector)}>API-first pairings</button>}<button className="icon-button" type="button" disabled={Boolean(pending)} aria-label={`Edit ${connector.label}`} onClick={() => connector.kind==='api'?setApiEditor({connector}):setConnectorEditor({ connector })}><Pencil size={16} aria-hidden="true" /></button><button className="icon-button" type="button" disabled={Boolean(pending)} aria-label={`Delete ${connector.label}`} onClick={() => actions.removeConnector(connector.id)}><Trash2 size={16} aria-hidden="true" /></button></div>
      </article>) : <p className="settings-empty">No external systems are connected. Add a trusted Streamable HTTP MCP server or one issue repository. No internal organization or repository is preconfigured.</p>}</div>
    </section>
    </fieldset>
    <section className="panel"><div className="panel-heading"><h3>Core workspace export</h3><span className="tag">Version {state.version}</span></div><div className="settings-content backup-row"><div><h4>Export core business records</h4><p>Includes accounts, notes, opportunities, next steps, your conversations and shared drafts. This is not a full server backup: dedicated Career, RFI, calendar, Vault and other workflow tables are excluded. Credentials and provider configuration are excluded. Use a protected PostgreSQL backup plus the Vault and master key for complete recovery.</p></div><button className="button secondary" type="button" onClick={actions.exportWorkspace}>Export core workspace</button></div></section>
    {providerEditor && <ProviderEditor provider={providerEditor.provider} secure={state.secureStorage} onSave={actions.saveProvider} onClose={() => setProviderEditor(undefined)} />}
    {connectorEditor && <ConnectorEditor connector={connectorEditor.connector} preset={connectorEditor.preset} secure={state.secureStorage} onSave={actions.saveConnector} onClose={() => setConnectorEditor(undefined)} />}
    {apiEditor&&<Suspense fallback={<p role="status">Loading API editor...</p>}><ApiIntegrationEditor connector={apiEditor.connector} service={apiEditor.service} secure={state.secureStorage} onSave={actions.saveConnector} onClose={()=>setApiEditor(undefined)}/></Suspense>}
    {routing&&<Suspense fallback={<p role="status">Loading API routing...</p>}><ApiRoutingEditor connector={routing} connectors={state.connectors} onSave={actions.saveConnector} onClose={()=>setRouting(undefined)}/></Suspense>}
    {tools && <ToolSelection connector={tools.connector} tools={tools.tools} onSave={actions.saveConnector} onClose={() => setTools(undefined)} />}
    {models && <Modal title={`Available models: ${models.provider.label}`} onClose={() => setModels(undefined)} busy={Boolean(pending)}>
      <div className="form-stack"><p className="help">Models returned by this endpoint. Some providers paginate model lists; you can also enter a model ID manually.</p>{error && <p role="alert" className="form-error">{error}</p>}<div className="model-list">{models.ids.map((id) => <button className="model-choice" type="button" key={id} disabled={Boolean(pending)} onClick={() => { void chooseModel(models.provider, id); }}><code>{id}</code>{id === models.provider.model ? <Check size={17} aria-label="Selected model" /> : <span>Use model</span>}</button>)}</div>{!models.ids.length && <p>No models were returned. Enter a model ID manually if your endpoint does not list it.</p>}</div>
    </Modal>}
  </div>;
}
