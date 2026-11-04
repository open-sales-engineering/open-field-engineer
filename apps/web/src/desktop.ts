import type {AppState} from '@ofe/contracts';
import type {DesktopBridge,DesktopScope} from '@ofe/contracts/domain';

declare global{interface Window{readonly fieldEngineerDesktop?:DesktopBridge;}}
export const nativeDesktop=()=>window.fieldEngineerDesktop?.version===1?window.fieldEngineerDesktop:undefined;
export const nativeScope=(state:AppState):DesktopScope=>({userId:state.user.id,workspaceId:state.workspaceId});
export function forgetNativeSession(scope?:DesktopScope,lockProfile=false){
  const native=nativeDesktop();if(!native)return;
  void native.forgetSession(scope,lockProfile).then(result=>{if(!result.ok)console.error(`[${result.error.code}] Could not clear native session permissions.`);});
}
