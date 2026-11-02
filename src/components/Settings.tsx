import { useState, type FormEvent } from 'react';
import { Check, KeyRound, Pencil, Plug, Plus, ShieldCheck, Trash2 } from 'lucide-react';
import { z } from 'zod';
import {
  connectorConfigSchema, providerConfigSchema,
  type AppState, type ConnectorConfig, type ConnectorSave, type ConnectorSummary,
  type DiscoveredTool, type ProviderConfig, type ProviderSave, type ProviderSummary, type Result,
} from '../shared/contracts';
import { Modal } from './Modal';

export interface SettingsActions {
  saveProvider(input: ProviderSave): Promise<Result<AppState>>;
  removeProvider(id: string): void;
  listModels(id: string): Promise<Result<string[]>>;
  saveConnector(input: ConnectorSave): Promise<Result<AppState>>;
  removeConnector(id: string): void;
  discoverTools(id: string): Promise<Result<DiscoveredTool[]>>;
  exportWorkspace(): void;
}

const presets = {
  openai: { label: 'OpenAI', url: 'https://api.openai.com/v1', env: 'OPENAI_API_KEY' },
  compatible: { label: 'OpenAI-compatible', url: 'http://127.0.0.1:11434/v1', env: 'OPENAI_COMPATIBLE_API_KEY' },
  anthropic: { label: 'Anthropic', url: 'https://api.anthropic.com/v1', env: 'ANTHROPIC_API_KEY' },
  gemini: { label: 'Google Gemini', url: 'https://generativelanguage.googleapis.com/v1beta', env: 'GEMINI_API_KEY' },
};

function keyDescription(config: ProviderSummary | ConnectorSummary): string {
  if (config.keyMode === 'none') return 'Keyless endpoint';
  if (!config.hasKey) return 'Key not available';
  return config.keyMode === 'stored' ? 'OS-encrypted key' : `Environment: ${config.keyEnv}`;
}

function CredentialFields({ mode, setMode, environment, setEnvironment, apiKey, setApiKey, stored, secure, busy, allowNone }: {
  mode: ProviderConfig['keyMode']; setMode(mode: ProviderConfig['keyMode']): void;
  environment: string; setEnvironment(value: string): void; apiKey: string; setApiKey(value: string): void;
  stored: boolean; secure: boolean; busy: boolean; allowNone: boolean;
}) {
  return <>
    <label>Credential source<select value={mode} disabled={busy} onChange={(event) => setMode(z.enum(['stored', 'environment', 'none']).parse(event.target.value))}>
      <option value="stored" disabled={!secure}>Local key (OS encrypted)</option><option value="environment">Environment variable</option>{allowNone && <option value="none">No key</option>}
    </select></label>
    {mode === 'stored' && <label>{stored ? 'Replace API key (leave blank to keep saved key)' : 'API key'}
      <input type="password" autoComplete="new-password" spellCheck={false} value={apiKey} onChange={(event) => setApiKey(event.target.value)} required={!stored} disabled={busy} maxLength={4096} />
    </label>}
    {mode === 'environment' && <label>Environment variable name<input value={environment} onChange={(event) => setEnvironment(event.target.value)} pattern="[A-Z][A-Z0-9_]*" required maxLength={100} disabled={busy} /><span className="help">Set the variable before starting the app. Its value is never returned to the UI.</span></label>}
    {!secure && <p className="help warning-text">OS credential encryption is unavailable. Stored keys are disabled; environment-variable credentials still work.</p>}
  </>;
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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  function changeKind(value: string) {
    const next = providerConfigSchema.shape.kind.parse(value);
    setKind(next);
    setBaseUrl(presets[next].url);
    setKeyEnv(presets[next].env);
    setKeyMode(next === 'compatible' ? 'none' : secure ? 'stored' : 'environment');
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    const parsed = providerConfigSchema.safeParse({
      id: provider?.id ?? crypto.randomUUID(), label, kind, baseUrl, model, toolsEnabled,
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
      <footer className="modal-footer"><button type="button" className="button secondary" onClick={onClose} disabled={busy}>Cancel</button><button type="submit" className="button" disabled={busy}>{busy ? 'Saving...' : 'Save provider'}</button></footer>
    </form>
  </Modal>;
}

function ConnectorEditor({ connector, secure, onSave, onClose }: {
  connector?: ConnectorSummary; secure: boolean;
  onSave(input: ConnectorSave): Promise<Result<AppState>>; onClose(): void;
}) {
  const [kind, setKind] = useState<ConnectorConfig['kind']>(connector?.kind ?? 'mcp');
  const [label, setLabel] = useState(connector?.label ?? '');
  const [url, setUrl] = useState(connector?.url ?? '');
  const [repository, setRepository] = useState(connector?.repository ?? '');
  const [keyMode, setKeyMode] = useState<ConnectorConfig['keyMode']>(connector?.keyMode ?? 'none');
  const [keyEnv, setKeyEnv] = useState(connector?.keyEnv ?? 'ISSUE_TRACKER_TOKEN');
  const [apiKey, setApiKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event: FormEvent) {
    event.preventDefault();
    const parsed = connectorConfigSchema.safeParse({
      id: connector?.id ?? crypto.randomUUID(), label, kind, url, repository: kind === 'issues' ? repository : undefined,
      keyMode, keyEnv: keyMode === 'environment' ? keyEnv : undefined,
      enabled: connector?.enabled ?? false, allowedTools: connector?.allowedTools ?? [],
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
  return <Modal title={connector ? 'Edit connector' : 'Add connector'} onClose={onClose} busy={busy}>
    <form className="form-stack" onSubmit={(event) => { void submit(event); }}>
      {error && <p role="alert" className="form-error">{error}</p>}
      <label>Connector type<select value={kind} onChange={(event) => {
        const next = connectorConfigSchema.shape.kind.parse(event.target.value);
        setKind(next); setUrl(next === 'issues' ? 'https://api.github.com' : '');
      }} disabled={busy}><option value="mcp">MCP (Streamable HTTP)</option><option value="issues">GitHub Issues (one repository)</option></select></label>
      <label>Display name<input required maxLength={200} value={label} onChange={(event) => setLabel(event.target.value)} disabled={busy} /></label>
      <label>{kind === 'mcp' ? 'MCP endpoint URL' : 'Issue API base URL'}<input required type="url" placeholder="https://your-server.example/mcp" value={url} onChange={(event) => setUrl(event.target.value)} disabled={busy} /></label>
      {kind === 'issues' && <label>Repository<input required placeholder="your-org/your-repo" value={repository} onChange={(event) => setRepository(event.target.value)} disabled={busy} /><span className="help">Reads issue-list entries from this repository only. Pull requests and writes are excluded.</span></label>}
      <CredentialFields mode={keyMode} setMode={setKeyMode} environment={keyEnv} setEnvironment={setKeyEnv} apiKey={apiKey} setApiKey={setApiKey} stored={connector?.keyMode === 'stored' && connector.hasKey} secure={secure} busy={busy} allowNone />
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
      <div className="tool-selection">{tools.map((tool) => <label className="tool-option" key={tool.name}><input type="checkbox" checked={selected.includes(tool.name)} disabled={busy || Boolean(tool.unsupportedReason) || (selected.length >= 20 && !selected.includes(tool.name))}
        onChange={(event) => setSelected((current) => event.target.checked ? [...current, tool.name] : current.filter((name) => name !== tool.name))} />
        <span>{tool.name}<small>{tool.description || 'No description supplied.'}</small><em>{tool.unsupportedReason ?? (tool.readOnlyHint ? 'Server claims read-only' : 'May write or change external state')}</em></span>
      </label>)}</div>
      {!tools.length && <p>No tools were exposed by this server.</p>}
      <footer className="modal-footer"><button className="button secondary" type="button" onClick={onClose} disabled={busy}>Cancel</button><button className="button" type="button" onClick={() => { void save(); }} disabled={busy}>{busy ? 'Saving...' : 'Save allowed tools'}</button></footer>
    </div>
  </Modal>;
}

export function Settings({ state, actions }: { state: AppState; actions: SettingsActions }) {
  const [providerEditor, setProviderEditor] = useState<{ provider?: ProviderSummary }>();
  const [connectorEditor, setConnectorEditor] = useState<{ connector?: ConnectorSummary }>();
  const [tools, setTools] = useState<{ connector: ConnectorSummary; tools: DiscoveredTool[] }>();
  const [models, setModels] = useState<{ provider: ProviderSummary; ids: string[] }>();
  const [pending, setPending] = useState('');
  const [pendingToggle, setPendingToggle] = useState<{ id: string; enabled: boolean }>();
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
  return <div className="settings-stack">
    <section className="privacy-strip"><ShieldCheck size={25} aria-hidden="true" /><div><strong>Your workspace stays on this device.</strong><p>Account records are local SQLite data, not encrypted by the app. API keys use OS encryption or environment variables. Selected context leaves the device only when you run a remote model or approve a connector call.</p></div></section>
    {error && <p role="alert" className="form-error">{error}</p>}
    <section className="panel"><div className="panel-heading"><div><span className="eyebrow">Bring your own model</span><h3>Model providers</h3></div><button className="button" type="button" disabled={Boolean(pending)} onClick={() => setProviderEditor({})}><Plus size={16} aria-hidden="true" />Add provider</button></div>
      <div className="settings-content">{state.providers.length ? state.providers.map((provider) => <article className="configuration-card" key={provider.id}>
        <span className="configuration-icon"><KeyRound size={21} aria-hidden="true" /></span><div className="configuration-body"><h4>{provider.label}<span className="tag">{presets[provider.kind].label}</span></h4><p>{provider.model}</p><code>{provider.baseUrl}</code><small>{keyDescription(provider)} / {provider.toolsEnabled === false ? 'Context-only mode' : 'Function calling enabled'}</small></div>
        <div className="configuration-actions"><button className="button secondary small" type="button" disabled={Boolean(pending)} onClick={() => { void modelList(provider); }}>{pending === provider.id ? 'Checking...' : 'Test and list models'}</button><button className="icon-button" type="button" disabled={Boolean(pending)} aria-label={`Edit ${provider.label}`} onClick={() => setProviderEditor({ provider })}><Pencil size={16} aria-hidden="true" /></button><button className="icon-button" type="button" disabled={Boolean(pending)} aria-label={`Delete ${provider.label}`} onClick={() => actions.removeProvider(provider.id)}><Trash2 size={16} aria-hidden="true" /></button></div>
      </article>) : <p className="settings-empty">Add OpenAI, Anthropic, Gemini, or an OpenAI-compatible endpoint. Local Ollama and LM Studio endpoints can run without a key.</p>}</div>
    </section>
    <section className="panel"><div className="panel-heading"><div><span className="eyebrow">Optional and explicitly scoped</span><h3>External connectors</h3></div><button className="button secondary" type="button" disabled={Boolean(pending)} onClick={() => setConnectorEditor({})}><Plus size={16} aria-hidden="true" />Add connector</button></div>
      <div className="settings-content">{state.connectors.length ? state.connectors.map((connector) => <article className="configuration-card" key={connector.id}>
        <span className="configuration-icon"><Plug size={21} aria-hidden="true" /></span><div className="configuration-body"><h4>{connector.label}<span className="tag">{connector.kind === 'mcp' ? 'MCP' : 'Issues'}</span></h4><code>{connector.url}</code><small>{keyDescription(connector)}{connector.repository ? ` / ${connector.repository}` : ` / ${connector.allowedTools.length} allowed tools`}</small>
          <label className="check-label"><input type="checkbox" checked={pendingToggle?.id === connector.id ? pendingToggle.enabled : connector.enabled} disabled={Boolean(pending) || (connector.kind === 'mcp' && !connector.allowedTools.length)} onChange={() => { void toggleConnector(connector); }} />Enable for assistant selection</label>{pendingToggle?.id === connector.id && <small role="status">Saving connector selection...</small>}</div>
        <div className="configuration-actions">{connector.kind === 'mcp' && <button className="button secondary small" type="button" disabled={Boolean(pending)} onClick={() => { void toolList(connector); }}>{pendingToggle?.id === connector.id ? 'Saving...' : pending === connector.id ? 'Discovering...' : 'Discover and allow tools'}</button>}<button className="icon-button" type="button" disabled={Boolean(pending)} aria-label={`Edit ${connector.label}`} onClick={() => setConnectorEditor({ connector })}><Pencil size={16} aria-hidden="true" /></button><button className="icon-button" type="button" disabled={Boolean(pending)} aria-label={`Delete ${connector.label}`} onClick={() => actions.removeConnector(connector.id)}><Trash2 size={16} aria-hidden="true" /></button></div>
      </article>) : <p className="settings-empty">No external systems are connected. Add a trusted Streamable HTTP MCP server or one issue repository. No internal organization or repository is preconfigured.</p>}</div>
    </section>
    <section className="panel"><div className="panel-heading"><h3>Local data</h3><span className="tag">Version {state.version}</span></div><div className="settings-content backup-row"><div><h4>Export your workspace</h4><p>Includes accounts, notes, opportunities, tasks, conversations and drafts. Excludes credentials and provider configuration. Treat the exported file as sensitive account data.</p></div><button className="button secondary" type="button" onClick={actions.exportWorkspace}>Export workspace</button></div></section>
    {providerEditor && <ProviderEditor provider={providerEditor.provider} secure={state.secureStorage} onSave={actions.saveProvider} onClose={() => setProviderEditor(undefined)} />}
    {connectorEditor && <ConnectorEditor connector={connectorEditor.connector} secure={state.secureStorage} onSave={actions.saveConnector} onClose={() => setConnectorEditor(undefined)} />}
    {tools && <ToolSelection connector={tools.connector} tools={tools.tools} onSave={actions.saveConnector} onClose={() => setTools(undefined)} />}
    {models && <Modal title={`Available models: ${models.provider.label}`} onClose={() => setModels(undefined)} busy={Boolean(pending)}>
      <div className="form-stack"><p className="help">Models returned by this endpoint. Some providers paginate model lists; you can also enter a model ID manually.</p>{error && <p role="alert" className="form-error">{error}</p>}<div className="model-list">{models.ids.map((id) => <button className="model-choice" type="button" key={id} disabled={Boolean(pending)} onClick={() => { void chooseModel(models.provider, id); }}><code>{id}</code>{id === models.provider.model ? <Check size={17} aria-label="Selected model" /> : <span>Use model</span>}</button>)}</div>{!models.ids.length && <p>No models were returned. Enter a model ID manually if your endpoint does not list it.</p>}</div>
    </Modal>}
  </div>;
}
