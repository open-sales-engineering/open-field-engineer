import { app, BrowserWindow, Menu,shell,dialog,ipcMain,protocol,powerMonitor,Tray } from 'electron';
import {join} from 'node:path';
import {desktopRequestSchema,custodyRequestSchema,recoveryRequestSchema,updateRequestSchema,type OperationalScope,type DesktopPreferences} from '@ofe/contracts/domain';
import {OperationalLog,OperationalLogError} from '../../../packages/platform/src/operational-log.js';
import {randomUUID} from 'node:crypto';
import {NativeFiles,NativeError} from './native-files.js';
import {NativeSessionGate,assertNativeSender} from './native-session.js';
import {DeviceCustody} from './custody.js';
import {NativePreferences,nativeLogConfiguration} from './preferences.js';
import {readFile} from 'node:fs/promises';
import {NativeUpdates} from './updates.js';
import {PlatformUpdateVerifier} from './update-platform.js';

app.setName('Open Field Engineer');
protocol.registerSchemesAsPrivileged([{scheme:'ofe-client',privileges:{standard:true,secure:true,supportFetchAPI:false,allowServiceWorkers:false}}]);
const argument=(name:string)=>process.argv.find(value=>value.startsWith(`${name}=`))?.slice(name.length+1);
const configuredProfile=process.env.OFE_CLIENT_PROFILE_DIR??argument('--ofe-profile-dir');
if(configuredProfile)app.setPath('userData',configuredProfile);
if(!app.requestSingleInstanceLock())app.exit(0);
const automation=process.env.OFE_CLIENT_AUTOMATION==='1';
if(automation&&!process.env.OFE_CLIENT_PROFILE_DIR)throw new Error('Automated clients require an explicit isolated OFE_CLIENT_PROFILE_DIR.');
const target = new URL(process.env.OFE_SERVER_URL ?? argument('--ofe-server-url')??'http://127.0.0.1:4310');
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
let nativeLogs:OperationalLog|undefined;
let deviceCustody:DeviceCustody|undefined;
let nativePreferences:NativePreferences|undefined;
let nativeUpdates:NativeUpdates|undefined;
let preferences:DesktopPreferences={tray:false,closeToTray:false,launchAtLogin:false};
let tray:Tray|undefined;
let protectedScreen=false;
const recoveryUrl='ofe-client://recovery/';
async function nativeFailure(error:unknown,scope?:OperationalScope){
  const requestId=randomUUID(),failure=error instanceof NativeError||error instanceof OperationalLogError?{code:error.code,message:error.message}:{code:'OFE_NATIVE_STORAGE',message:'The native operation could not complete. Check source-safe diagnostics and preserve encrypted/source files for recovery.'};
  console.error(`[${failure.code}] Native operation failed.`);
  if(nativeLogs)await nativeLogs.record({event:'native.failed',level:'error',category:error instanceof NativeError?'NativeError':'Error',code:failure.code,scope,requestId}).catch(()=>console.error('[OFE_LOG_STORAGE] Native error metadata could not be persisted.'));
  return{ok:false,error:{...failure,requestId}};
}
async function clearAppCookies(){
  if(!window)return;
  for(const name of['ofe_session','__Host-ofe_session'])await window.webContents.session.cookies.remove(`${target.origin}/`,name);
}
async function lockDevice(){
  deviceCustody?.lock();nativeGate?.forget();protectedScreen=true;
  if(!window)return;const visible=window.isVisible();window.hide();window.webContents.stop();
  let failure:unknown;try{await clearAppCookies();}catch(error){failure=error;}
  await window.loadURL(recoveryUrl);if(visible&&!automation)window.showInactive();if(failure)throw new NativeError('OFE_CUSTODY_SESSION','The device key and display were locked, but local session-cookie cleanup failed. Reconnect only after inspecting native diagnostics.');
}
function assertRecoverySender(event:Electron.IpcMainInvokeEvent){
  if(!window)throw new NativeError('OFE_NATIVE_WINDOW','The native recovery window is unavailable.');
  const url=new URL(event.senderFrame?.url??'about:blank');
  if(event.sender.id!==window.webContents.id||event.senderFrame!==event.sender.mainFrame||url.protocol!=='ofe-client:'||url.hostname!=='recovery'||url.pathname!=='/'||url.username||url.password||url.search)throw new NativeError('OFE_CUSTODY_ORIGIN','Recovery is available only in the bundled protected native main frame.');
}
function restoreWindow(){
  if(automation)return;
  if(window){window.show();window.focus();}else void openWindow(true).catch(error=>{void nativeFailure(error);});
}
function setTray(enabled:boolean){
  if(!enabled){tray?.destroy();tray=undefined;return;}if(tray)return;
  const created=new Tray(join(app.getAppPath(),'assets','sunflower.png'));
  try{
    created.setToolTip('Open Field Engineer');created.setContextMenu(Menu.buildFromTemplate([{label:'Show Open Field Engineer',click:restoreWindow},{label:'Lock local profile',click:()=>{void lockDevice().catch(error=>{void nativeFailure(error);});}},{type:'separator'},{label:'Quit',click:()=>app.quit()}]));created.on('double-click',restoreWindow);tray=created;
  }catch(error){created.destroy();throw error;}
}
ipcMain.handle('ofe:desktop',async(event,input:unknown)=>{
  const requestId=randomUUID();let scope:OperationalScope|undefined;
  try{
    if(!window||!nativeGate)throw new NativeError('OFE_NATIVE_WINDOW','The configured application window is unavailable.');
    assertNativeSender(target.origin,window.webContents.id,{contentsId:event.sender.id,frameUrl:event.senderFrame?.url??'',mainFrame:event.senderFrame===event.sender.mainFrame});
    const parsed=desktopRequestSchema.safeParse(input);if(!parsed.success)throw new NativeError('OFE_NATIVE_INPUT','The native request did not match an allowed scoped file operation.');
    const request=parsed.data;
    if(request.action==='session-forget'){nativeGate.forget();if(request.lockProfile)deviceCustody?.lock();else if(request.scope)deviceCustody?.bindScope({...request.scope,origin:target.origin});return{ok:true,value:null};}
    const authority=await nativeGate.authority(request.scope);let value:unknown;
    deviceCustody?.bindScope({...authority.scope,origin:target.origin});
    scope=authority.scope;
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
      case 'diagnostics':if(!nativeLogs)throw new NativeError('OFE_LOG_UNAVAILABLE','Native operational logging has not initialized.');value={application:'Open Field Engineer',version:app.getVersion(),electron:process.versions.electron,chromium:process.versions.chrome,runtime:nativeLogs.runtime(),logs:await nativeLogs.read(authority.scope)};await authority.verify();break;
      case 'preferences-get':if(!nativePreferences)throw new NativeError('OFE_NATIVE_PREFS_UNAVAILABLE','Native preferences are not ready.');value=await nativePreferences.get();break;
      case 'preferences-save':if(!nativePreferences)throw new NativeError('OFE_NATIVE_PREFS_UNAVAILABLE','Native preferences are not ready.');{const saved=await nativePreferences.save(request.input);preferences=saved.settings;value=saved;await authority.verify();}break;
    }
    return{ok:true,value};
  }catch(error){
    const failure=error instanceof NativeError||error instanceof OperationalLogError?{code:error.code,message:error.message}:{code:'OFE_NATIVE_STORAGE',message:'The selected native operation failed. Check local permissions, supported storage and source-safe diagnostics; existing local files were not overwritten.'};
    console.error(`[${failure.code}] Native operation failed.`);
    if(nativeLogs)await nativeLogs.record({event:'native.failed',level:'error',category:error instanceof NativeError?'NativeError':'Error',code:failure.code,scope,requestId}).catch(()=>console.error('[OFE_LOG_STORAGE] Native error metadata could not be persisted.'));
    return{ok:false,error:{...failure,requestId}};
  }
});
ipcMain.handle('ofe:custody',async(event,input:unknown)=>{
  let scope:OperationalScope|undefined;
  try{
    if(!window||!nativeGate||!deviceCustody)throw new NativeError('OFE_CUSTODY_UNAVAILABLE','Native encrypted-profile custody is not ready.');
    assertNativeSender(target.origin,window.webContents.id,{contentsId:event.sender.id,frameUrl:event.senderFrame?.url??'',mainFrame:event.senderFrame===event.sender.mainFrame});
    const parsed=custodyRequestSchema.safeParse(input);if(!parsed.success)throw new NativeError('OFE_CUSTODY_INPUT','The protected profile request is invalid. No secret values were logged.');
    const request=parsed.data;if(request.action==='lock'){await lockDevice();return{ok:true,value:null};}
    const authority=await nativeGate.authority(request.scope);scope=authority.scope;const binding={...scope,origin:target.origin};deviceCustody.bindScope(binding);let value:unknown;
    switch(request.action){
      case 'status':value=await deviceCustody.status(binding);break;
      case 'setup':value=await deviceCustody.setup(binding,request.passphrase,request.hint);break;
      case 'unlock':value=await deviceCustody.unlock(request.profileId,request.passphrase,binding);break;
      case 'change':value=await deviceCustody.change(request.profileId,request.expectedVersion,request.currentPassphrase,request.passphrase,request.hint,binding);break;
      case 'capture':{const snapshot=await nativeGate.offline(scope,request.selection);await authority.verify();value=await deviceCustody.capture(request.profileId,request.expectedVersion,snapshot,binding);break;}
    }
    await authority.verify();return{ok:true,value};
  }catch(error){deviceCustody?.lock();return nativeFailure(error,scope);}
});
ipcMain.handle('ofe:recovery',async(event,input:unknown)=>{
  try{
    assertRecoverySender(event);if(!window||!deviceCustody)throw new NativeError('OFE_CUSTODY_UNAVAILABLE','The protected native profile is unavailable.');
    const parsed=recoveryRequestSchema.safeParse(input);if(!parsed.success)throw new NativeError('OFE_CUSTODY_INPUT','The native recovery request is invalid.');
    const request=parsed.data;let value:unknown;
    switch(request.action){
      case 'profiles':value=await deviceCustody.profiles();break;
      case 'unlock':value=await deviceCustody.unlock(request.profileId,request.passphrase);break;
      case 'recover':value=await deviceCustody.recover(request.profileId,request.expectedVersion,request.recoveryKit,request.passphrase,request.hint);break;
      case 'snapshot':value=await deviceCustody.snapshot(request.profileId);break;
      case 'lock':await lockDevice();value=null;break;
      case 'connect':{
        if(request.profileId){const profile=(await deviceCustody.profiles()).find(profile=>profile.id===request.profileId);if(!profile||profile.locked||profile.scope.origin!==target.origin)throw new NativeError('OFE_CUSTODY_SCOPE','Unlock the original profile and configure its exact server origin before reconnecting.');}
        else{deviceCustody.lock();await clearAppCookies();}
        protectedScreen=false;
        try{await window.loadURL(target.toString());}catch{deviceCustody.lock();protectedScreen=true;await window.loadURL(recoveryUrl);throw new NativeError('OFE_NATIVE_NETWORK','The original server is unavailable. The encrypted offline copy was preserved; unlock it to inspect saved work.');}
        value=null;break;
      }
    }return{ok:true,value};
  }catch(error){return nativeFailure(error);}
});
ipcMain.handle('ofe:updates',async(event,input:unknown)=>{
  try{
    if(!window||!nativeUpdates)throw new NativeError('OFE_UPDATE_UNAVAILABLE','The native update trust service is unavailable. Preserve existing trusted state and inspect the installed publisher policy.');
    const url=new URL(event.senderFrame?.url??'about:blank');
    if(url.protocol==='ofe-client:')assertRecoverySender(event);else assertNativeSender(target.origin,window.webContents.id,{contentsId:event.sender.id,frameUrl:url.toString(),mainFrame:event.senderFrame===event.sender.mainFrame});
    const parsed=updateRequestSchema.safeParse(input);if(!parsed.success)throw new NativeError('OFE_UPDATE_INPUT','The native update request is not an allowed exact action.');
    const request=parsed.data;let value;
    switch(request.action){
      case 'status':value=nativeUpdates.status();break;
      case 'check':value=await nativeUpdates.check();break;
      case 'download':value=await nativeUpdates.download(request.id);break;
      case 'install':value=await nativeUpdates.install(request.id,request.sha256);break;
      case 'cancel':nativeUpdates.cancel();value=nativeUpdates.status();break;
    }return{ok:true,value};
  }catch(error){return nativeFailure(error);}
});
async function openWindow(recovery=false) {
  protectedScreen=recovery;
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
      if(nativeLogs)void nativeLogs.record({event:'runtime.failed',level:'error',category:'Runtime',code:'OFE_CLIENT_LINK'}).catch(()=>console.error('[OFE_LOG_STORAGE] Native link failure metadata could not be persisted.'));
      if(window)void dialog.showMessageBox(window,{type:'error',title:'Could not open link',message:'The system browser could not open this link. Copy its address and open it manually.'});
    });
    return{action:'deny'};
  });
  window.webContents.on('will-attach-webview', (event) => event.preventDefault());
  window.webContents.on('will-navigate', (event, url) => {
    const destination = new URL(url);
    if (destination.username||destination.password||protectedScreen&&destination.origin===target.origin||(destination.protocol !== 'https:' && !(destination.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(destination.hostname)))) event.preventDefault();
  });
  window.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  window.on('closed', () => { deviceCustody?.lock();nativeGate?.forget();nativeGate=undefined;window = undefined; });
  window.on('close',event=>{if(nativePreferences?.canCloseToTray(preferences,Boolean(tray),quitting)){event.preventDefault();window?.hide();}});
  try{await window.loadURL(recovery?recoveryUrl:target.toString());}
  catch{
    console.error('[OFE_CLIENT_CONNECTION] The configured server could not be reached.');
    if(nativeLogs)await nativeLogs.record({event:'runtime.failed',level:'error',category:'Runtime',code:'OFE_CLIENT_CONNECTION'}).catch(()=>console.error('[OFE_LOG_STORAGE] Native startup failure metadata could not be persisted.'));
    deviceCustody?.lock();protectedScreen=true;await window.loadURL(recoveryUrl);
  }
}
Menu.setApplicationMenu(Menu.buildFromTemplate([
  ...(process.platform === 'darwin' ? [{ role: 'appMenu' as const }] : []),
  { role: 'editMenu' }, { role: 'viewMenu' }, { role: 'windowMenu' },
]));
void app.whenReady().then(async()=>{
  protocol.handle('ofe-client',async request=>{
    const url=new URL(request.url),files:Record<string,string>={'/':'recovery.html','/recovery.js':'recovery.js','/recovery.css':'recovery.css'},name=url.hostname==='recovery'&&!url.search?files[url.pathname]:undefined;
    if(!name)return new Response('Not found',{status:404});
    const data=new Uint8Array(await readFile(join(app.getAppPath(),'dist',name)));
    return new Response(data,{headers:{'Content-Type':name.endsWith('.html')?'text/html; charset=utf-8':name.endsWith('.css')?'text/css; charset=utf-8':'text/javascript; charset=utf-8','Cache-Control':'no-store','Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"}});
  });
  let recovery=false;
  deviceCustody=new DeviceCustody(join(app.getPath('userData'),'profiles'));try{await deviceCustody.initialize();recovery ||= (await deviceCustody.profiles()).length>0;}catch{console.error('[OFE_CUSTODY_STORAGE] Encrypted profiles were preserved; protected recovery is required.');recovery=true;}
  const loginArgs=[`--ofe-server-url=${target.origin}`,`--ofe-profile-dir=${app.getPath('userData')}`];
  nativePreferences=new NativePreferences(app.getPath('userData'),{launchSupported:app.isPackaged&&['darwin','win32'].includes(process.platform),launchStatus:()=>app.getLoginItemSettings({path:process.execPath,args:loginArgs}).openAtLogin,setLaunch:enabled=>app.setLoginItemSettings({openAtLogin:enabled,path:process.execPath,args:loginArgs}),setTray});
  try{
    preferences=(await nativePreferences.get()).settings;
    const logging=nativeLogConfiguration(app.getPath('userData'),preferences);
    nativeLogs=new OperationalLog(logging.directory,'desktop',logging.options);await nativeLogs.initialize();
    await nativeLogs.record({event:'runtime.started',level:'info',category:'Runtime',code:'OFE_RUNTIME_START'});
  }catch(error){
    console.error(error instanceof OperationalLogError?`[${error.code}] Native logging requires configuration/storage recovery; the explicit path was not redirected.`:'[OFE_NATIVE_PREFS_STORAGE] Native preferences were preserved; protected recovery is required.');recovery=true;
  }
  try{
    const base=join(app.getAppPath(),'assets','updates');let policy:unknown,bootstrap:Buffer|undefined;
    try{policy=JSON.parse(await readFile(join(base,'policy.json'),'utf8'));bootstrap=await readFile(join(base,'root.json'));}catch(error){if(policy!==undefined||!error||typeof error!=='object'||!('code'in error)||error.code!=='ENOENT')throw error;}
    const verifier=new PlatformUpdateVerifier(process.platform,process.execPath,app.isPackaged);
    nativeUpdates=new NativeUpdates(join(app.getPath('userData'),'updates'),policy,bootstrap,{version:app.getVersion(),platform:process.platform,arch:process.arch,packaged:app.isPackaged,verifyCurrent:(trust,signal)=>verifier.verifyCurrent(trust,signal),verify:(file,trust,signal)=>verifier.verify(file,trust,signal),confirm:async preview=>{if(!window)throw new NativeError('OFE_NATIVE_WINDOW','The native confirmation window closed.');const result=await dialog.showMessageBox(window,{type:'question',title:'Open this exact verified installer?',message:`Open Field Engineer ${preview.version}`,detail:`SHA-256: ${preview.sha256}\nVerified bytes: ${preview.bytes}\nThis opens the native installer for manual completion. It does not self-replace the client, stop server jobs or prove installation.`,buttons:['Cancel','Open verified installer'],defaultId:0,cancelId:0});return result.response===1;},open:file=>shell.openPath(file)});
  }catch{console.error('[OFE_UPDATE_BOOTSTRAP] Installed update policy/root failed verification; no update fallback was configured.');recovery=true;}
  const powerLock=()=>{void lockDevice().catch(error=>{void nativeFailure(error);});};powerMonitor.on('lock-screen',powerLock);powerMonitor.on('suspend',powerLock);
  await openWindow(recovery);
  try{setTray(preferences.tray);}catch(error){void nativeFailure(error);}
}).catch(() => { console.error('[OFE_CLIENT] Could not initialize protected storage or reach the configured server.'); app.exit(1); });
app.on('activate', () => { if (!window) void openWindow(true).catch(() => console.error('[OFE_CLIENT] Could not reopen the protected native client.')); });
app.on('second-instance',restoreWindow);
app.on('window-all-closed', () => {if(!tray)app.quit();});
let quitting=false;
app.on('before-quit',event=>{
  if(quitting)return;event.preventDefault();quitting=true;deviceCustody?.lock();nativeGate?.forget();
  void(async()=>{try{if(nativeLogs)await nativeLogs.record({event:'runtime.stopped',level:'info',category:'Runtime',code:'OFE_RUNTIME_STOP'});}catch{console.error('[OFE_LOG_STORAGE] Native shutdown logs could not be persisted.');}finally{try{await nativeLogs?.close();}catch{console.error('[OFE_LOG_STORAGE] Native log-writer shutdown could not be verified.');}app.quit();}})();
});
