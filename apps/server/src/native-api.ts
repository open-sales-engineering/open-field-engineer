import type {ConnectorConfig} from '@ofe/contracts';
import type {WorkspaceRepository} from './repository.js';
import {apiHeaders,responseJson} from './api-tools.js';
import {CredentialResolver} from './credentials.js';
import {OperationError} from './errors.js';

export async function nativeApiRead(repository:WorkspaceRepository,config:ConnectorConfig,path:string,parameters:Record<string,string>,signal:AbortSignal){
  const base=new URL(config.url),url=new URL(`${config.url.replace(/\/+$/,'')}${path}`);
  if(!config.enabled||config.kind!=='api'||url.origin!==base.origin||!url.pathname.startsWith(`${base.pathname.replace(/\/+$/,'')}/`)||url.protocol!=='https:'&&!(repository.config.NODE_ENV!=='production'&&url.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(url.hostname)))throw new OperationError('OFE_NATIVE_ORIGIN','The fixed native read left its enabled HTTPS connection scope.',403);
  url.search=new URLSearchParams(parameters).toString();
  const headers=await apiHeaders(config,new CredentialResolver(repository));
  let response:Response;
  try{response=await fetch(url,{headers,method:'GET',redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(30_000)])});}
  catch(error){if(signal.aborted)signal.throwIfAborted();if(error instanceof TypeError||error instanceof Error&&error.name==='TimeoutError')throw new OperationError('OFE_API_NETWORK','The native API read failed or redirected. No MCP retry occurred.',502);throw error;}
  return responseJson(response,true,signal);
}
