import { app, BrowserWindow, Menu,shell,dialog,ipcMain } from 'electron';
import {join} from 'node:path';
import {desktopRequestSchema} from '@ofe/contracts/domain';
import {NativeFiles,NativeError} from './native-files.js';
import {NativeSessionGate,assertNativeSender} from './native-session.js';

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
const nativeFiles=new NativeFiles({
  chooseFolder:async()=>{if(!window)throw new NativeError('OFE_NATIVE_WINDOW','The application window is unavailable.');const result=await dialog.showOpenDialog(window,{title:'Choose a dedicated local Markdown folder',properties:['openDirectory']});return result.canceled?undefined:result.filePaths[0];},
  chooseFile:async purpose=>{if(!window)throw new NativeError('OFE_NATIVE_WINDOW','The application window is unavailable.');const result=await dialog.showOpenDialog(window,{title:purpose==='markdown'?'Choose a local Markdown file':'Choose a local transcript attachment',properties:['openFile'],filters:[{name:purpose==='markdown'?'Markdown':'UTF-8 transcript',extensions:purpose==='markdown'?['md']:['txt','md','vtt','srt']}]});return result.canceled?undefined:result.filePaths[0];},
  openPath:path=>shell.openPath(path),
  openExternal:url=>shell.openExternal(url),
});
let nativeGate:NativeSessionGate|undefined;
ipcMain.handle('ofe:desktop',async(event,input:unknown)=>{
  try{
    if(!window||!nativeGate)throw new NativeError('OFE_NATIVE_WINDOW','The configured application window is unavailable.');
    assertNativeSender(target.origin,window.webContents.id,{contentsId:event.sender.id,frameUrl:event.senderFrame?.url??'',mainFrame:event.senderFrame===event.sender.mainFrame});
    const parsed=desktopRequestSchema.safeParse(input);if(!parsed.success)throw new NativeError('OFE_NATIVE_INPUT','The native request did not match an allowed scoped file operation.');
    const request=parsed.data;
    if(request.action==='session-forget'){nativeGate.forget();return{ok:true,value:null};}
    const authority=await nativeGate.authority(request.scope);let value:unknown;
    switch(request.action){
      case 'folder-current':value=await nativeFiles.currentFolder(authority);break;
      case 'folder-select':value=await nativeFiles.selectFolder(authority);break;
      case 'folder-list':value=await nativeFiles.listFiles(authority,request.folderId);break;
      case 'file-select':value=await nativeFiles.selectFile(authority,request.purpose);break;
      case 'file-read':value=await nativeFiles.readFile(authority,request.fileId);break;
      case 'file-open':value=await nativeFiles.openFile(authority,request.fileId,request.expectedHash,request.editor);break;
      case 'resource-bind':value=await nativeFiles.bindResource(authority,request.fileId,request.resource);break;
      case 'resource-file':value=await nativeFiles.resourceFile(authority,request.resource);break;
      case 'document-export':value=await nativeFiles.exportDocument(authority,request.folderId,request.documentId,request.expectedVersion,request.keepBoth);break;
    }
    return{ok:true,value};
  }catch(error){
    const failure=error instanceof NativeError?{code:error.code,message:error.message}:{code:'OFE_NATIVE_STORAGE',message:'The selected native file operation failed. Check local file permissions, supported storage and the source-safe desktop log; no existing local file was overwritten.'};
    console.error(`[${failure.code}] Native file operation failed.`);return{ok:false,error:failure};
  }
});
async function openWindow() {
  const icon=join(app.getAppPath(),'assets','sunflower.png');
  if(process.platform==='darwin')app.dock?.setIcon(icon);
  window = new BrowserWindow({
    show:!automation,focusable:!automation,
    width: 1440, height: 960, minWidth: 920, minHeight: 640,
    title: 'Open Field Engineer', backgroundColor: '#f3f6f8',
    icon,
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true,backgroundThrottling:!automation,preload:join(app.getAppPath(),'dist','preload.cjs'),additionalArguments:[`--ofe-server-origin=${target.origin}`] },
  });
  nativeGate=new NativeSessionGate(target.origin,(input,init)=>{if(!window)throw new NativeError('OFE_NATIVE_WINDOW','The native window was closed.');return window.webContents.session.fetch(input instanceof URL?input.toString():input,init);},()=>nativeFiles.clear());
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
  window.on('closed', () => { nativeGate?.forget();nativeGate=undefined;window = undefined; });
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
