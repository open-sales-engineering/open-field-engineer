import {contextBridge,ipcRenderer} from 'electron';
import {z} from 'zod';
import {desktopFolderSchema,desktopFileSchema,desktopContentSchema,nativeDiagnosticsSchema,type DesktopBridge,type DesktopRequest} from '@ofe/contracts/domain';
import {appErrorSchema} from '@ofe/contracts/runtime';
import type {Result} from '@ofe/contracts';

async function request<T>(value:DesktopRequest,schema:z.ZodType<T>):Promise<Result<T>>{
  try{
    const raw:unknown=await ipcRenderer.invoke('ofe:desktop',value),parsed=z.discriminatedUnion('ok',[z.object({ok:z.literal(true),value:schema}),z.object({ok:z.literal(false),error:appErrorSchema})]).safeParse(raw);
    if(parsed.success)return parsed.data;
    console.error('[OFE_NATIVE_RESPONSE] Invalid native response.');
    return{ok:false,error:{code:'OFE_NATIVE_RESPONSE',message:'The native response did not match this desktop client. Restart or update it.'}};
  }catch{
    console.error('[OFE_NATIVE_CHANNEL] Native request failed.');
    return{ok:false,error:{code:'OFE_NATIVE_CHANNEL',message:'The native operation could not complete. Restart the desktop client and inspect its source-safe diagnostics.'}};
  }
}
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
  forgetSession:()=>request({action:'session-forget'},z.null()),
  diagnostics:scope=>request({action:'diagnostics',scope},nativeDiagnosticsSchema),
};
const origin=process.argv.find(argument=>argument.startsWith('--ofe-server-origin='))?.slice('--ofe-server-origin='.length);
if(process.isMainFrame&&origin&&location.origin===origin)contextBridge.exposeInMainWorld('fieldEngineerDesktop',Object.freeze(bridge));
