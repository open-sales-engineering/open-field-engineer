import { app, BrowserWindow, Menu,shell,dialog } from 'electron';
import {join} from 'node:path';

app.setName('Open Field Engineer');
if (process.env.OFE_CLIENT_PROFILE_DIR) app.setPath('userData', process.env.OFE_CLIENT_PROFILE_DIR);
const automation=process.env.OFE_CLIENT_AUTOMATION==='1';
if(automation&&!process.env.OFE_CLIENT_PROFILE_DIR)throw new Error('Automated clients require an explicit isolated OFE_CLIENT_PROFILE_DIR.');
const target = new URL(process.env.OFE_SERVER_URL ?? 'http://127.0.0.1:4310');
if (target.username || target.password || (target.protocol !== 'https:' &&
  !(target.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(target.hostname)))) {
  throw new Error('OFE_SERVER_URL must use HTTPS or HTTP on loopback, without embedded credentials.');
}
let window: BrowserWindow | undefined;
async function openWindow() {
  const icon=join(app.getAppPath(),'assets','sunflower.png');
  if(process.platform==='darwin')app.dock?.setIcon(icon);
  window = new BrowserWindow({
    show:!automation,focusable:!automation,
    width: 1440, height: 960, minWidth: 920, minHeight: 640,
    title: 'Open Field Engineer', backgroundColor: '#f3f6f8',
    icon,
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true,backgroundThrottling:!automation },
  });
  window.webContents.setWindowOpenHandler(({url})=>{
    let destination:URL;try{destination=new URL(url);}catch{return{action:'deny'};}
    if(!['http:','https:'].includes(destination.protocol)||destination.username||destination.password)return{action:'deny'};
    void shell.openExternal(destination.toString()).catch(()=>{
      console.error('[OFE_CLIENT_LINK] The system browser could not open this HTTP(S) link.');
      if(window)void dialog.showMessageBox(window,{type:'error',title:'Could not open link',message:'The system browser could not open this link. Copy its address and open it manually.'});
    });
    return{action:'deny'};
  });
  window.webContents.on('will-attach-webview', (event) => event.preventDefault());
  window.webContents.on('will-navigate', (event, url) => {
    const destination = new URL(url);
    if (destination.username||destination.password||(destination.protocol !== 'https:' && !(destination.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(destination.hostname)))) event.preventDefault();
  });
  window.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  window.on('closed', () => { window = undefined; });
  try{await window.loadURL(target.toString());}
  catch{
    console.error('[OFE_CLIENT_CONNECTION] The configured server could not be reached.');
    const escaped=target.toString().replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;');
    await window.loadURL(`data:text/html,${encodeURIComponent(`<!doctype html><html lang="en"><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'"><title>Open Field Engineer</title><h1>Server unavailable</h1><p>Your workspace and tasks remain on the configured server. Check its address and network connection.</p><a href="${escaped}">Retry server connection</a></html>`)}`);
  }
}
Menu.setApplicationMenu(Menu.buildFromTemplate([
  ...(process.platform === 'darwin' ? [{ role: 'appMenu' as const }] : []),
  { role: 'editMenu' }, { role: 'viewMenu' }, { role: 'windowMenu' },
]));
void app.whenReady().then(openWindow).catch(() => { console.error('[OFE_CLIENT] Could not reach the configured server.'); app.exit(1); });
app.on('activate', () => { if (!window) void openWindow().catch(() => console.error('[OFE_CLIENT] Could not reopen the server client.')); });
app.on('window-all-closed', () => app.quit());
