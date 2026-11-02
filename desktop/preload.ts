import { contextBridge, ipcRenderer } from 'electron';
import type { DesktopBridge, RunEvent } from '../src/shared/contracts';

const bridge: DesktopBridge = {
  load: () => ipcRenderer.invoke('ofe:load'),
  mutate: (mutation) => ipcRenderer.invoke('ofe:mutate', mutation),
  saveProvider: (input) => ipcRenderer.invoke('ofe:provider-save', input),
  removeProvider: (id) => ipcRenderer.invoke('ofe:provider-remove', id),
  listModels: (id) => ipcRenderer.invoke('ofe:models', id),
  saveConnector: (input) => ipcRenderer.invoke('ofe:connector-save', input),
  removeConnector: (id) => ipcRenderer.invoke('ofe:connector-remove', id),
  discoverTools: (id) => ipcRenderer.invoke('ofe:discover-tools', id),
  run: (request) => ipcRenderer.invoke('ofe:run', request),
  cancelRun: (runId) => ipcRenderer.invoke('ofe:cancel-run', runId),
  decideTool: (runId, callId, approved) => ipcRenderer.invoke('ofe:decide-tool', { runId, callId, approved }),
  exportWorkspace: () => ipcRenderer.invoke('ofe:export-workspace'),
  exportArtifact: (id) => ipcRenderer.invoke('ofe:export-artifact', id),
  copyText: (text) => ipcRenderer.invoke('ofe:copy', text),
  openLink: (url) => ipcRenderer.invoke('ofe:open-link', url),
  onRunEvent: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, event: RunEvent) => callback(event);
    ipcRenderer.on('ofe:run-event', listener);
    return () => { ipcRenderer.removeListener('ofe:run-event', listener); };
  },
};

contextBridge.exposeInMainWorld('fieldEngineer', bridge);
