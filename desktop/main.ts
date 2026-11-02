import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, safeStorage, session, shell } from 'electron';
import { join, isAbsolute } from 'node:path';
import { writeFile, rename, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  connectorSaveSchema, idSchema, mutationSchema, providerSaveSchema, runRequestSchema,
  type AppState, type Result,
} from '../src/shared/contracts';
import { CredentialResolver } from './credentials';
import { discoverTools } from './connectors';
import { appError, logFailure, OperationError } from './errors';
import { FieldHarness } from './harness';
import { listModels } from './providers';
import { WorkspaceStore } from './store';

app.setName('Open Field Engineer');
if (process.env.OFE_PROFILE_DIR) {
  if (!isAbsolute(process.env.OFE_PROFILE_DIR)) throw new Error('OFE_PROFILE_DIR must be an absolute path.');
  app.setPath('userData', process.env.OFE_PROFILE_DIR);
}
if (!app.requestSingleInstanceLock()) app.quit();

let window: BrowserWindow | undefined;
let store: WorkspaceStore | undefined;
let harness: FieldHarness | undefined;

const rendererUrl = process.env.OFE_RENDERER_URL;
if (rendererUrl && rendererUrl !== 'http://127.0.0.1:5173') {
  throw new Error('OFE_RENDERER_URL must be the local development server.');
}

function requireWindow(): BrowserWindow {
  if (!window || window.isDestroyed()) throw new OperationError('OFE_WINDOW', 'The desktop window is closed.');
  return window;
}

async function writeExport(filename: string, content: string): Promise<void> {
  const temporary = `${filename}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, content, { mode: 0o600, flag: 'wx' });
    await rename(temporary, filename);
  } finally {
    await rm(temporary, { force: true });
  }
}

async function createWindow(): Promise<void> {
  window = new BrowserWindow({
    width: 1440, height: 960, minWidth: 920, minHeight: 640,
    title: 'Open Field Engineer',
    backgroundColor: '#f3f6f8', show: false,
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true,
    },
  });
  const current = window;
  current.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  current.webContents.on('will-navigate', (event) => { event.preventDefault(); });
  current.webContents.on('will-attach-webview', (event) => { event.preventDefault(); });
  current.webContents.on('did-start-navigation', (_event, _url, isInPlace, isMainFrame) => {
    if (isMainFrame && !isInPlace) harness?.cancelAll();
  });
  current.on('closed', () => {
    harness?.cancelAll();
    if (window === current) window = undefined;
  });
  if (rendererUrl && !app.isPackaged) await current.loadURL(rendererUrl);
  else await current.loadFile(join(__dirname, '../renderer/index.html'));
  current.show();
}

async function initialize(): Promise<void> {
  store = new WorkspaceStore(join(app.getPath('userData'), 'workspace.sqlite'));
  const database = store;
  const credentials = new CredentialResolver(database, {
    isEncryptionAvailable: () => safeStorage.isEncryptionAvailable(),
    getSelectedStorageBackend: () => process.platform === 'linux' ? safeStorage.getSelectedStorageBackend() : undefined,
    encryptString: (text) => safeStorage.encryptString(text),
    decryptString: (bytes) => safeStorage.decryptString(bytes),
  }, process.env);
  harness = new FieldHarness(database, credentials, (event) => {
    if (window && !window.isDestroyed()) window.webContents.send('ofe:run-event', event);
  });
  const runner = harness;
  const state = (): AppState => ({
    workspace: database.snapshot(),
    providers: database.providers().map((config) => ({ ...config, hasKey: credentials.hasKey(config) })),
    connectors: database.connectors().map((config) => ({ ...config, hasKey: credentials.hasKey(config) })),
    secureStorage: credentials.secureStorage,
    version: app.getVersion(),
  });
  function handle<T>(channel: string, action: (input: unknown) => T | Promise<T>): void {
    ipcMain.handle(channel, async (event, input: unknown): Promise<Result<T>> => {
      try {
        const current = requireWindow();
        if (event.sender !== current.webContents || event.senderFrame !== current.webContents.mainFrame) {
          throw new OperationError('OFE_IPC_SENDER', 'This operation is only available to the main desktop window.');
        }
        return { ok: true, value: await action(input) };
      } catch (error) {
        logFailure(channel, error);
        return { ok: false, error: appError(error) };
      }
    });
  }
  handle('ofe:load', () => state());
  handle('ofe:mutate', (input) => {
    const mutation = mutationSchema.parse(input);
    if (mutation.type === 'delete') runner.invalidateRecord(mutation.id);
    database.mutate(mutation);
    return state();
  });
  handle('ofe:provider-save', (input) => {
    const parsed = providerSaveSchema.parse(input);
    runner.invalidateProvider(parsed.config.id);
    credentials.saveProvider(parsed);
    return state();
  });
  handle('ofe:provider-remove', (input) => {
    const id = idSchema.parse(input);
    runner.invalidateProvider(id);
    database.removeProvider(id);
    return state();
  });
  handle('ofe:models', async (input) => {
    const config = database.getProvider(idSchema.parse(input));
    if (!config) throw new OperationError('OFE_NOT_FOUND', 'The selected provider was not found.');
    return listModels(config, credentials.providerKey(config), AbortSignal.timeout(30_000));
  });
  handle('ofe:connector-save', (input) => {
    const parsed = connectorSaveSchema.parse(input);
    runner.invalidateConnector(parsed.config.id);
    credentials.saveConnector(parsed);
    return state();
  });
  handle('ofe:connector-remove', (input) => {
    const id = idSchema.parse(input);
    runner.invalidateConnector(id);
    database.removeConnector(id);
    return state();
  });
  handle('ofe:discover-tools', async (input) => {
    const config = database.getConnector(idSchema.parse(input));
    if (!config) throw new OperationError('OFE_NOT_FOUND', 'The selected connector was not found.');
    return discoverTools(config, credentials, AbortSignal.timeout(30_000));
  });
  handle('ofe:run', async (input) => { await runner.run(runRequestSchema.parse(input)); return state(); });
  handle('ofe:cancel-run', (input) => { runner.cancel(idSchema.parse(input)); });
  handle('ofe:decide-tool', (input) => {
    const decision = z.object({ runId: idSchema, callId: idSchema, approved: z.boolean() }).strict().parse(input);
    runner.decide(decision.runId, decision.callId, decision.approved);
  });
  handle('ofe:copy', (input) => { clipboard.writeText(z.string().max(100_000).parse(input)); });
  handle('ofe:open-link', async (input) => {
    const url = new URL(z.url().parse(input));
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
      throw new OperationError('OFE_LINK', 'Only HTTP or HTTPS links without embedded credentials can be opened.');
    }
    await shell.openExternal(url.toString());
  });
  handle('ofe:export-workspace', async () => {
    const selected = await dialog.showSaveDialog(requireWindow(), {
      title: 'Export workspace (contains account data, not API keys)',
      defaultPath: `open-field-engineer-${new Date().toISOString().slice(0, 10)}.json`,
      filters: [{ name: 'Workspace JSON', extensions: ['json'] }],
    });
    if (selected.canceled || !selected.filePath) return false;
    await writeExport(selected.filePath, JSON.stringify({
      format: 'open-field-engineer-workspace', schemaVersion: 1, exportedAt: new Date().toISOString(),
      workspace: database.snapshot(),
    }, null, 2));
    return true;
  });
  handle('ofe:export-artifact', async (input) => {
    const id = idSchema.parse(input);
    const artifact = database.snapshot().artifacts.find((item) => item.id === id);
    if (!artifact) throw new OperationError('OFE_NOT_FOUND', 'The draft was not found.');
    const selected = await dialog.showSaveDialog(requireWindow(), {
      title: 'Export draft',
      defaultPath: `${artifact.title.replace(/[^A-Za-z0-9 _-]/g, '').slice(0, 80) || 'draft'}.md`,
      filters: [{ name: 'Markdown', extensions: ['md'] }],
    });
    if (selected.canceled || !selected.filePath) return false;
    await writeExport(selected.filePath, artifact.content);
    return true;
  });
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => { callback(false); });
  session.defaultSession.setPermissionCheckHandler(() => false);
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(process.platform === 'darwin' ? [{ label: app.name, submenu: [{ role: 'about' as const }, { role: 'quit' as const }] }] : []),
    { label: 'File', submenu: [{ role: 'close' }] },
    { label: 'Edit', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
    { label: 'View', submenu: [{ role: 'reload' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'togglefullscreen' }] },
  ]));
  await createWindow();
  console.info(`Open Field Engineer ${app.getVersion()} ready.`);
}

app.on('second-instance', () => { if (window) { if (window.isMinimized()) window.restore(); window.focus(); } });
app.on('activate', () => {
  if (!window && store) void createWindow().catch((error: unknown) => {
    logFailure('Opening desktop window', error);
    dialog.showErrorBox('Open Field Engineer could not open', appError(error).message);
  });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin' || !app.isPackaged) app.quit(); });
app.on('before-quit', () => { harness?.cancelAll(); store?.close(); });
void app.whenReady().then(initialize).catch((error: unknown) => {
  logFailure('Desktop startup', error);
  dialog.showErrorBox('Open Field Engineer could not start', appError(error).message);
  store?.close();
  app.exit(1);
});
