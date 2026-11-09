import {createHash} from 'node:crypto';
import {z} from 'zod';
import {engagementSchema} from '@ofe/contracts';
import {authSessionSchema} from '@ofe/contracts/runtime';
import {desktopScopeSchema,documentSchema,transcriptSchema,offlineSnapshotSchema,type DesktopScope,type DesktopResource,type OfflineSelection} from '@ofe/contracts/domain';
import {NativeError,type NativeAuthority} from './native-files.js';

export function assertNativeSender(origin:string,expectedContents:number,sender:{contentsId:number;frameUrl:string;mainFrame:boolean}){
  let url:URL;try{url=new URL(sender.frameUrl);}catch{throw new NativeError('OFE_NATIVE_ORIGIN','Native operations require the configured application main frame.');}
  if(sender.contentsId!==expectedContents||!sender.mainFrame||url.origin!==origin||url.username||url.password)throw new NativeError('OFE_NATIVE_ORIGIN','Native operations are unavailable to another origin, sign-in page, subframe or window.');
}
const hash=(value:string)=>createHash('sha256').update(value).digest('hex');
export class NativeSessionGate{
  private sessionKey?:string;
  private epoch=0;
  constructor(readonly origin:string,readonly http:typeof fetch,readonly changed:()=>void){}
  private async get<T>(path:string,schema:z.ZodType<T>,workspaceId?:string,maxBytes=1_500_000):Promise<T>{
    const signal=AbortSignal.timeout(15_000);let response:Response;
    try{response=await this.http(`${this.origin}/api/v1${path}`,{method:'GET',credentials:'include',cache:'no-store',redirect:'error',signal,headers:workspaceId?{'X-OFE-Workspace':workspaceId}:{}});}
    catch{throw new NativeError('OFE_NATIVE_NETWORK','The authenticated server could not be reached. No new local permission or source association was granted.');}
    if(!response.ok){
      await response.body?.cancel();
      if(response.status===401)throw new NativeError('OFE_NATIVE_AUTH','Sign in to the configured server before using native files.');
      if(response.status===403||response.status===404)throw new NativeError('OFE_NATIVE_ACCESS','The current account no longer has access to this workspace or saved source.');
      throw new NativeError('OFE_NATIVE_SERVER','The server could not verify the current native-operation scope. Check its availability before retrying.');
    }
    const reader=response.body?.getReader();if(!reader)throw new NativeError('OFE_NATIVE_RESPONSE','The authenticated server returned no scope response.');
    const chunks:Uint8Array[]=[];let bytes=0;
    try{while(true){signal.throwIfAborted();const part=await reader.read();if(part.done)break;bytes+=part.value.byteLength;if(bytes>maxBytes){await reader.cancel();throw new NativeError('OFE_NATIVE_LIMIT','The native source verification response exceeded its explicit budget.');}chunks.push(part.value);}}finally{reader.releaseLock();}
    let value:unknown;try{value=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw new NativeError('OFE_NATIVE_RESPONSE','The server returned malformed native scope data.');}
    const parsed=z.object({ok:z.literal(true),value:schema}).safeParse(value);if(!parsed.success)throw new NativeError('OFE_NATIVE_RESPONSE','The server native scope response did not match this client. Update the client or server.');return parsed.data.value;
  }
  private async identity(input:DesktopScope){
    const scope=desktopScopeSchema.parse(input),session=await this.get('/auth/session',authSessionSchema);
    if(session.user.passwordChangeRequired){this.forget();throw new NativeError('OFE_NATIVE_PASSWORD_CHANGE','Change your initial password before using native files or offline data.');}
    if(session.user.id!==scope.userId||!session.workspaces.some(workspace=>workspace.id===scope.workspaceId))throw new NativeError('OFE_NATIVE_SCOPE','The current signed-in user/workspace differs from this local file permission.');
    const sessionKey=hash(`${this.origin}:${session.user.id}:${session.csrfToken}`);
    if(this.sessionKey&&this.sessionKey!==sessionKey){this.epoch++;this.changed();}this.sessionKey=sessionKey;
    return{scope,key:hash(`${sessionKey}:${scope.workspaceId}`)};
  }
  async authority(input:DesktopScope):Promise<NativeAuthority>{
    const captured=await this.identity(input),epoch=this.epoch,verify=async()=>{if(this.epoch!==epoch||(await this.identity(input)).key!==captured.key||this.epoch!==epoch)throw new NativeError('OFE_NATIVE_STALE','The authenticated session changed during the native operation. No new file/source association was retained.');};
    const resource=async(ref:DesktopResource)=>{
      await verify();
      if(ref.kind==='document'){
        const value=await this.get(`/documents/${ref.id}`,documentSchema,captured.scope.workspaceId);await verify();
        if(value.version!==ref.version||hash(value.content)!==value.contentHash)throw new NativeError('OFE_NATIVE_STALE','The server document changed. Reload its current version before native export, editing or relinking.');return value;
      }
      const call=await this.get(`/calls/${ref.callId}`,engagementSchema,captured.scope.workspaceId);
      if(call.updatedAt!==ref.callUpdatedAt)throw new NativeError('OFE_NATIVE_STALE','The original call/customer binding changed. Reopen it before relinking the attachment.');
      const value=(await this.get(`/calls/${ref.callId}/transcripts`,z.array(transcriptSchema).max(1000),captured.scope.workspaceId)).find(value=>value.id===ref.id);
      const current=await this.get(`/calls/${ref.callId}`,engagementSchema,captured.scope.workspaceId);
      await verify();
      if(!value||current.updatedAt!==ref.callUpdatedAt||current.accountId!==call.accountId||value.accountId!==call.accountId||hash(value.content)!==value.contentHash)throw new NativeError('OFE_NATIVE_STALE','The original saved transcript is absent or has a different customer/content binding.');return value;
    };
    return{...captured,verify,resource};
  }
  forget(){this.epoch++;this.sessionKey=undefined;this.changed();}
  async offline(scope:DesktopScope,selection:OfflineSelection){
    const authority=await this.authority(scope),query=new URLSearchParams();if(selection.accountId)query.set('accountId',selection.accountId);if(selection.documentIds.length)query.set('documentIds',selection.documentIds.join(','));
    const snapshot=await this.get(`/offline-snapshot${query.size?`?${query}`:''}`,offlineSnapshotSchema,scope.workspaceId,8_389_632);await authority.verify();
    if(snapshot.scope.origin!==this.origin||snapshot.scope.userId!==scope.userId||snapshot.scope.workspaceId!==scope.workspaceId)throw new NativeError('OFE_CUSTODY_SCOPE','The server snapshot does not match the exact original native owner/workspace/origin.');return snapshot;
  }
}
