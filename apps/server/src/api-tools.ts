import {isDeepStrictEqual} from 'node:util';
import {createHash} from 'node:crypto';
import {AjvJsonSchemaValidator} from '@modelcontextprotocol/sdk/validation/ajv';
import type {JsonSchemaType} from '@modelcontextprotocol/sdk/validation/types';
import type {ApiOperation,ConnectorConfig,DiscoveredTool} from '@ofe/contracts';
import {discoveredToolSchema} from '@ofe/contracts/runtime';
import type {ExposedTool} from './context.js';
import type {CredentialResolver} from './credentials.js';
import {OperationError} from './errors.js';
import {sameConfigurationTarget} from './repository.js';
import {apiCatalog} from './api-catalog.js';
import {requireWrite} from './database.js';
import {connectorConfigSchema} from '@ofe/contracts';

const unsafeKey=(key:string)=>['__proto__','prototype','constructor'].includes(key);
function keys(path:string){
  if(!path)return[];
  const result=path.split('.');
  if(result.length>20||result.some(key=>!/^([A-Za-z_][A-Za-z0-9_-]*|[0-9]+)$/.test(key)||unsafeKey(key)))throw new OperationError('OFE_API_DEFINITION','Use bounded, dot-separated body paths without prototype keys.');
  return result;
}
function setBody(body:unknown,path:string,value:unknown):unknown{
  const parts=keys(path);if(!parts.length)return value;
  let node=body;
  for(const key of parts.slice(0,-1)){
    if(!node||typeof node!=='object'||!Object.hasOwn(node,key))throw new OperationError('OFE_API_DEFINITION','A body binding parent is missing from the static JSON body template.');
    node=Reflect.get(node,key);
  }
  if(!node||typeof node!=='object')throw new OperationError('OFE_API_DEFINITION','A body binding must address a JSON object or array.');
  const leaf=parts.at(-1)!;
  if(Array.isArray(node)&&(!/^(0|[1-9][0-9]*)$/.test(leaf)||Number(leaf)>=node.length))throw new OperationError('OFE_API_DEFINITION','Array body bindings must address an existing template element.');
  Reflect.set(node,leaf,value);return body;
}
function scalar(value:unknown){
  if(typeof value==='string'||typeof value==='boolean'||typeof value==='number'&&Number.isFinite(value))return String(value);
  throw new OperationError('OFE_API_ARGUMENTS','Path and query arguments must be JSON scalars; use a JSON body for structured data.');
}
export function validateApiOperation(operation:ApiOperation){
  if(operation.inputSchema.type!=='object'||!operation.inputSchema.properties||typeof operation.inputSchema.properties!=='object'||Array.isArray(operation.inputSchema.properties)||operation.inputSchema.additionalProperties!==false)throw new OperationError('OFE_API_DEFINITION','API input schemas must be objects with explicit properties and additionalProperties: false.');
  const fields=Object.keys(operation.inputSchema.properties);
  if(fields.length>100||fields.some(unsafeKey)||operation.bindings.some(binding=>!fields.includes(binding.argument)))throw new OperationError('OFE_API_DEFINITION','Bind only declared API argument fields, up to 100 fields.');
  if(fields.some(field=>!operation.bindings.some(binding=>binding.argument===field)))throw new OperationError('OFE_API_DEFINITION','Every declared argument needs a request binding; arguments are never silently dropped.');
  if(new Set(operation.bindings.map(binding=>`${binding.location}:${binding.key}`)).size!==operation.bindings.length)throw new OperationError('OFE_API_DEFINITION','Each request location can be bound only once.');
  if(operation.method==='GET'&&operation.body!==undefined)throw new OperationError('OFE_API_DEFINITION','GET operations cannot declare a body template.');
  const placeholders=[...operation.path.matchAll(/\{([A-Za-z_][A-Za-z0-9_-]*)\}/g)].map(match=>match[1]!);
  if(operation.path.replace(/\{[A-Za-z_][A-Za-z0-9_-]*\}/g,'').match(/[{}]/)||placeholders.some(key=>!operation.bindings.some(binding=>binding.location==='path'&&binding.key===key)))throw new OperationError('OFE_API_DEFINITION','Bind every named path placeholder.');
  for(const binding of operation.bindings){
    if(binding.location==='body'){keys(binding.key);if(operation.method==='GET')throw new OperationError('OFE_API_DEFINITION','GET operations cannot send a JSON body.');}
    if(binding.location==='path'&&!placeholders.includes(binding.key))throw new OperationError('OFE_API_DEFINITION','A path binding must match a declared placeholder.');
    if(binding.location==='query'&&(!binding.key||/[\r\n]/.test(binding.key)))throw new OperationError('OFE_API_DEFINITION','Use a nonempty query parameter name.');
  }
  try{return new AjvJsonSchemaValidator().getValidator<Record<string,unknown>>(operation.inputSchema as JsonSchemaType);}
  catch{throw new OperationError('OFE_API_DEFINITION','The API JSON input schema could not be compiled. Use a valid self-contained JSON Schema without external references.');}
}
export function apiRequest(config:ConnectorConfig,operation:ApiOperation,args:Record<string,unknown>){
  let path=operation.path;let body:unknown=operation.body===undefined?{}:structuredClone(operation.body);
  let hasBody=operation.body!==undefined;
  const query=new URLSearchParams();
  for(const binding of operation.bindings){
    if(!Object.hasOwn(args,binding.argument))continue;
    const value=args[binding.argument];
    if(binding.location==='path'){
      const part=scalar(value);if(!part||part==='.'||part==='..'||/[/\\]/.test(part))throw new OperationError('OFE_API_ARGUMENTS','Path identifiers cannot contain path separators or dot segments.');
      path=path.replaceAll(`{${binding.key}}`,encodeURIComponent(part));
    }else if(binding.location==='query'){
      if(config.api?.service==='github'&&operation.name==='search_issues'&&binding.argument==='query')query.set('q',`repo:${config.repository} is:issue "${scalar(value).replace(/["\\\r\n]/g,' ')}"`);
      else if(Array.isArray(value))for(const item of value)query.append(binding.key,scalar(item));else query.set(binding.key,scalar(value));
    }else{body=setBody(body,binding.key,value);hasBody=true;}
  }
  if(/[{}]/.test(path))throw new OperationError('OFE_API_ARGUMENTS','A required API path argument is missing.');
  const base=new URL(config.url);const url=new URL(`${config.url.replace(/\/+$/,'')}${path}`);
  if(url.origin!==base.origin||!url.pathname.startsWith(`${base.pathname.replace(/\/+$/,'')}/`))throw new OperationError('OFE_API_ORIGIN','The API operation left its configured origin or path prefix.');
  url.search=query.toString();
  return{method:operation.method,url:url.toString(),...(hasBody&&operation.method!=='GET'?{body}: {})};
}
export function apiToolMetadata(config:ConnectorConfig):DiscoveredTool[]{
  return apiCatalog(config).map(operation=>{
    validateApiOperation(operation);
    return{name:operation.name,description:`${operation.method} ${operation.path}. ${operation.description}`,readOnlyHint:operation.readOnly,destructiveHint:!operation.readOnly,openWorldHint:true,inputSchema:operation.inputSchema};
  });
}
export function apiTargetFingerprint(config:ConnectorConfig,name:string){
  return createHash('sha256').update(JSON.stringify({url:config.url,repository:config.repository,keyMode:config.keyMode,keyEnv:config.keyEnv,api:config.api,tool:apiToolMetadata(config).find(tool=>tool.name===name)})).digest('hex');
}
export async function responseJson(response:Response,readOnly:boolean,signal:AbortSignal){
  if(!response.ok){
    await response.body?.cancel();
    if(response.status===401||response.status===403)throw new OperationError('OFE_API_AUTH','The API rejected the credential or its permissions. Reconnect or adjust vendor scopes; MCP was not tried.',response.status);
    if(response.status===429)throw new OperationError('OFE_API_RATE_LIMIT','The API rate limit was reached. Wait before retrying; MCP was not used to bypass it.',429);
    if(!readOnly&&response.status>=500)throw new OperationError('OFE_API_UNCERTAIN','The API returned a server error after write dispatch. Check the external system before retrying; no MCP retry occurred.',409);
    throw new OperationError('OFE_API_HTTP',`The API returned HTTP ${response.status}. Check its operation, endpoint and vendor availability. MCP was not tried.`,502);
  }
  if(response.status===204)return{httpStatus:204,body:null};
  const reader=response.body?.getReader();if(!reader)throw new OperationError('OFE_API_RESPONSE','The API returned no JSON response body.',502);
  let size=0;const chunks:Uint8Array[]=[];
  try{
    while(true){
      signal.throwIfAborted();const next=await reader.read();if(next.done)break;
      size+=next.value.byteLength;if(size>500_000){await reader.cancel();throw new OperationError('OFE_API_SIZE','The API response exceeds 500 KB. Narrow the query or page; nothing was silently truncated.',413);}
      chunks.push(next.value);
    }
  }finally{reader.releaseLock();}
  try{return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;}
  catch{throw new OperationError('OFE_API_RESPONSE','The API returned invalid or non-JSON content. Check the operation; MCP was not tried.',502);}
}
export async function apiCredentialFingerprint(config:ConnectorConfig,credentials:CredentialResolver){
  return credentials.repository.transaction(async client=>{
    const row=(await client.query("SELECT ciphertext FROM credentials WHERE workspace_id=$1 AND user_id=$2 AND owner_id=$3 AND slot='api-key'",[credentials.repository.principal.workspaceId,credentials.repository.principal.user.id,config.id])).rows[0];
    return createHash('sha256').update(JSON.stringify(row?.ciphertext??config.keyMode)).digest('hex');
  });
}
export async function apiHeaders(config:ConnectorConfig,credentials:CredentialResolver,hasBody=false,expectedCredentialHash?:string){
  const api=config.api;if(config.kind!=='api'||!api)throw new OperationError('OFE_API_CONFIG','The selected source is not an API connection.');
  const secret=await credentials.repository.transaction(async client=>{
    requireWrite(credentials.repository.principal);
    const row=(await client.query("SELECT body FROM configurations WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND kind='connector' FOR SHARE",[credentials.repository.principal.workspaceId,credentials.repository.principal.user.id,config.id])).rows[0];
    const fresh=row?connectorConfigSchema.parse(row.body):undefined;
    if(!fresh?.enabled||!sameConfigurationTarget(fresh,config)||!isDeepStrictEqual(fresh.api,config.api))throw new OperationError('OFE_API_CHANGED','The API authentication target changed before credential capture. No credential was sent.',409);
    const credential=(await client.query("SELECT ciphertext FROM credentials WHERE workspace_id=$1 AND user_id=$2 AND owner_id=$3 AND slot='api-key' FOR SHARE",[credentials.repository.principal.workspaceId,credentials.repository.principal.user.id,config.id])).rows[0];
    if(expectedCredentialHash&&createHash('sha256').update(JSON.stringify(credential?.ciphertext??config.keyMode)).digest('hex')!==expectedCredentialHash)throw new OperationError('OFE_API_CHANGED','The API credential changed after source/approval admission. No substitute credential was sent.',409);
    if(api.authentication==='none')return undefined;
    return credentials.providerKeyWith(client,config);
  });
  const headers:Record<string,string>={Accept:api.service==='github'?'application/vnd.github+json':'application/json',...(hasBody?{'Content-Type':'application/json'}:{})};
  if(api.service==='github')headers['X-GitHub-Api-Version']='2026-03-10';
  if(secret){
    if(api.authentication==='bearer')headers.Authorization=`Bearer ${secret}`;
    else if(api.authentication==='basic')headers.Authorization=`Basic ${Buffer.from(`${api.username}:${secret}`).toString('base64')}`;
    else if(api.authentication==='header'&&api.headerName)headers[api.headerName]=secret;
  }
  return headers;
}
export async function apiTools(config:ConnectorConfig,credentials:CredentialResolver):Promise<ExposedTool[]>{
  if(config.kind!=='api'||!config.api)throw new OperationError('OFE_API_CONFIG','The selected connection is not a JSON API.');
  const row=(await credentials.repository.configurations()).find(item=>item.kind==='connector'&&item.id===config.id);
  const reviewed=row?.discovered_tools.map(tool=>discoveredToolSchema.parse(tool))??[];
  const metadata=apiToolMetadata(config);
  const operations=apiCatalog(config);
  const credentialFingerprint=await apiCredentialFingerprint(config,credentials);
  const current=async(name:string)=>{
    const fresh=await credentials.repository.getConnector(config.id);
    requireWrite(credentials.repository.principal);
    if(!fresh||!fresh.enabled||!fresh.allowedTools.includes(name)||!sameConfigurationTarget(fresh,config))throw new OperationError('OFE_API_CHANGED','The API connection, operation or permission changed. Review it before retrying.',409);
    return fresh;
  };
  return config.allowedTools.map((name,index)=>{
    const operation=operations.find(item=>item.name===name);
    const definition=metadata.find(item=>item.name===name);
    if(!operation||!definition||!isDeepStrictEqual(reviewed.find(item=>item.name===name),JSON.parse(JSON.stringify(definition))))throw new OperationError('OFE_API_CHANGED','A selected API operation is not in its reviewed catalog. Review the API operation list again.',409);
    const validate=validateApiOperation(operation);
    const prepared=(args:Record<string,unknown>)=>{
      if(!validate(args).valid)throw new OperationError('OFE_API_ARGUMENTS','Arguments do not match the reviewed API operation schema. No request was sent.');
      const request=apiRequest(config,operation,args);
      if(Buffer.byteLength(JSON.stringify(request))>16_000)throw new OperationError('OFE_API_ARGUMENTS','The API request exceeds 16 KB. Narrow its arguments.');
      return request;
    };
    return{
      name:`api_${index}`,operationName:name,transport:'api',displayName:`API ${config.api!.service}: ${name}`,
      description:`${config.label} / API / ${operation.description} Exact approval required. No MCP retry after API errors.`,
      parameters:operation.inputSchema,connectorId:config.id,connectorLabel:`${config.label} / ${new URL(config.url).origin}`,
      requiresApproval:true,readOnlyHint:operation.readOnly,accepts:(args)=>validate(args).valid,
      preview:prepared,
      execute:async(args,signal)=>{
        const request=prepared(args);const fresh=await current(name);const api=fresh.api!;
        const url=new URL(request.url);
        if(url.protocol!=='https:'&&!(credentials.repository.config.NODE_ENV!=='production'&&url.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(url.hostname)))throw new OperationError('OFE_API_ORIGIN','API requests require HTTPS outside loopback development fixtures.');
        const headers=await apiHeaders(fresh,credentials,'body'in request,credentialFingerprint);
        signal.throwIfAborted();
        let response:Response;
        try{response=await fetch(request.url,{method:request.method,headers,...('body'in request?{body:JSON.stringify(request.body)}:{}),redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(30_000)])});}
        catch(error){
          if(signal.aborted)signal.throwIfAborted();
          if(!operation.readOnly)throw new OperationError('OFE_API_UNCERTAIN','The API write outcome is uncertain after dispatch. Check the external system before retrying; MCP was not tried.',409);
          if(error instanceof TypeError||error instanceof Error&&error.name==='TimeoutError')throw new OperationError('OFE_API_NETWORK','The API could not be reached, timed out or redirected. Check its URL and connection; MCP was not tried.',502);
          throw error;
        }
        let result:unknown;
        try{result=await responseJson(response,operation.readOnly,signal);}
        catch(error){
          if(!operation.readOnly&&response.ok)throw new OperationError('OFE_API_UNCERTAIN','The API accepted the write but its result could not be verified. Check the external system before retrying; MCP was not tried.',409);
          throw error;
        }
        if(api.service==='slack'&&result&&typeof result==='object'&&Reflect.get(result,'ok')===false)throw new OperationError('OFE_API_SLACK','Slack rejected this operation. Check the API token type, scopes and method arguments. MCP was not tried.',502);
        try{await current(name);signal.throwIfAborted();}
        catch(error){
          if(!operation.readOnly)throw new OperationError('OFE_API_UNCERTAIN','The API write returned, but local authorization or configuration changed. Verify its external outcome before retrying; MCP was not tried.',409);
          throw error;
        }
        return JSON.stringify(result);
      },
    };
  });
}
