import {contextBridge,ipcRenderer} from 'electron';
import {z} from 'zod';
import {desktopFolderSchema,desktopFileSchema,desktopContentSchema,nativeDiagnosticsSchema,custodyProfileSchema,custodyResultSchema,offlineSnapshotSchema,desktopPreferencesStateSchema,updateStateSchema,type DesktopBridge,type DesktopRequest,type CustodyBridge,type RecoveryBridge,type UpdateBridge} from '@ofe/contracts/domain';
import {appErrorSchema} from '@ofe/contracts/runtime';
import type {Result} from '@ofe/contracts';

async function invoke<T>(channel:'ofe:desktop'|'ofe:custody'|'ofe:recovery'|'ofe:updates',value:unknown,schema:z.ZodType<T>):Promise<Result<T>>{
  try{
    const raw:unknown=await ipcRenderer.invoke(channel,value),parsed=z.discriminatedUnion('ok',[z.object({ok:z.literal(true),value:schema}),z.object({ok:z.literal(false),error:appErrorSchema})]).safeParse(raw);
    if(parsed.success)return parsed.data;
    console.error('[OFE_NATIVE_RESPONSE] Invalid native response.');
    return{ok:false,error:{code:'OFE_NATIVE_RESPONSE',message:'The native response did not match this desktop client. Restart or update it.'}};
  }catch{
    console.error('[OFE_NATIVE_CHANNEL] Native request failed.');
    return{ok:false,error:{code:'OFE_NATIVE_CHANNEL',message:'The native operation could not complete. Restart the desktop client and inspect its source-safe diagnostics.'}};
  }
}
const request=<T>(value:DesktopRequest,schema:z.ZodType<T>)=>invoke('ofe:desktop',value,schema);
const custody:CustodyBridge={
  status:scope=>invoke('ofe:custody',{action:'status',scope},custodyProfileSchema.nullable()),
  setup:(scope,passphrase,hint)=>invoke('ofe:custody',{action:'setup',scope,passphrase,hint,confirmed:true},custodyResultSchema),
  unlock:(scope,profileId,passphrase)=>invoke('ofe:custody',{action:'unlock',scope,profileId,passphrase},custodyResultSchema),
  change:(scope,profileId,expectedVersion,currentPassphrase,passphrase,hint)=>invoke('ofe:custody',{action:'change',scope,profileId,expectedVersion,currentPassphrase,passphrase,hint},custodyResultSchema),
  capture:(scope,profileId,expectedVersion,selection)=>invoke('ofe:custody',{action:'capture',scope,profileId,expectedVersion,selection,confirmed:true},custodyResultSchema),
  lock:()=>invoke('ofe:custody',{action:'lock'},z.null()),
};
const updates:UpdateBridge={
  status:()=>invoke('ofe:updates',{action:'status'},updateStateSchema),
  check:()=>invoke('ofe:updates',{action:'check'},updateStateSchema),
  download:id=>invoke('ofe:updates',{action:'download',id},updateStateSchema),
  install:(id,sha256)=>invoke('ofe:updates',{action:'install',id,sha256,confirmed:true},updateStateSchema),
  cancel:()=>invoke('ofe:updates',{action:'cancel'},updateStateSchema),
  recover:id=>invoke('ofe:updates',{action:'recover',id,confirmed:true},updateStateSchema),
};
const bridge:DesktopBridge={
  version:1,
  currentFolder:scope=>request({action:'folder-current',scope},desktopFolderSchema.nullable()),
  selectFolder:scope=>request({action:'folder-select',scope},desktopFolderSchema.nullable()),
  listFiles:(scope,folderId)=>request({action:'folder-list',scope,folderId},z.array(desktopFileSchema).max(200)),
  selectFile:(scope,purpose)=>request({action:'file-select',scope,purpose},desktopContentSchema.nullable()),
  readFile:(scope,fileId)=>request({action:'file-read',scope,fileId},desktopContentSchema),
  openFile:(scope,fileId,expectedHash,editor='system')=>request({action:'file-open',scope,fileId,expectedHash,editor},z.null()),
  bindResource:(scope,fileId,resource)=>request({action:'resource-bind',scope,fileId,resource},desktopFileSchema),
  resourceFile:(scope,resource)=>request({action:'resource-file',scope,resource},desktopFileSchema.nullable()),
  exportDocument:(scope,folderId,documentId,expectedVersion,keepBoth=false)=>request({action:'document-export',scope,folderId,documentId,expectedVersion,keepBoth},desktopContentSchema),
  forgetSession:(scope,lockProfile=false)=>request({action:'session-forget',scope,lockProfile},z.null()),
  diagnostics:scope=>request({action:'diagnostics',scope},nativeDiagnosticsSchema),
  custody:Object.freeze(custody),
  updates:Object.freeze(updates),
  preferences:scope=>request({action:'preferences-get',scope},desktopPreferencesStateSchema),
  savePreferences:(scope,input)=>request({action:'preferences-save',scope,input},desktopPreferencesStateSchema),
};
const origin=process.argv.find(argument=>argument.startsWith('--ofe-server-origin='))?.slice('--ofe-server-origin='.length);
if(process.isMainFrame&&origin&&location.origin===origin)contextBridge.exposeInMainWorld('fieldEngineerDesktop',Object.freeze(bridge));
const recovery:RecoveryBridge={
  profiles:()=>invoke('ofe:recovery',{action:'profiles'},z.array(custodyProfileSchema).max(32)),
  unlock:(profileId,passphrase)=>invoke('ofe:recovery',{action:'unlock',profileId,passphrase},custodyResultSchema),
  recover:(profileId,expectedVersion,recoveryKit,passphrase,hint)=>invoke('ofe:recovery',{action:'recover',profileId,expectedVersion,recoveryKit,passphrase,hint},custodyResultSchema),
  snapshot:profileId=>invoke('ofe:recovery',{action:'snapshot',profileId},offlineSnapshotSchema),
  connect:profileId=>invoke('ofe:recovery',{action:'connect',profileId},z.null()),
  lock:()=>invoke('ofe:recovery',{action:'lock'},z.null()),
  updates:Object.freeze(updates),
};
if(process.isMainFrame&&location.protocol==='ofe-client:'&&location.hostname==='recovery')contextBridge.exposeInMainWorld('fieldEngineerRecovery',Object.freeze(recovery));
