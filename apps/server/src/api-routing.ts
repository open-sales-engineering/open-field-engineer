import {isDeepStrictEqual} from 'node:util';
import type {ConnectorConfig} from '@ofe/contracts';
import {resolveInvocation,type ExposedTool} from './context.js';
import type {CredentialResolver} from './credentials.js';
import {apiTools,apiTargetFingerprint} from './api-tools.js';
import {sameConfigurationTarget} from './repository.js';
import {OperationError} from './errors.js';
import {sourceField} from './source-fields.js';
import {requireWrite} from './database.js';

export function withApiAlternative(tool:ExposedTool,source:ConnectorConfig,credentials:CredentialResolver):ExposedTool{
  const name=tool.operationName??tool.displayName??tool.name;
  const alternatives=source.apiAlternatives?.[name];
  if(!alternatives?.length)return tool;
  const unchanged=async()=>{
    const current=await credentials.repository.getConnector(source.id);
    requireWrite(credentials.repository.principal);
    if(!current||!current.enabled||!current.allowedTools.includes(name)||!sameConfigurationTarget(current,source)||!isDeepStrictEqual(current.apiAlternatives,source.apiAlternatives))throw new OperationError('OFE_API_ROUTE_CHANGED','The MCP/API operation pairing changed. Review it before retrying.',409);
  };
  return{
    ...tool,description:`${tool.description} API-first: a configured, permitted equivalent is preferred. Unsupported argument variants remain MCP-only.`,
    execute:()=>{throw new OperationError('OFE_API_ROUTE_REQUIRED','Resolve the operation before approving and executing it. No external call was sent.',403);},
    resolve:async(args,signal)=>{
      signal.throwIfAborted();await unchanged();
      for(const alternative of alternatives){
      if(!Object.entries(alternative.conditions).every(([key,value])=>Object.hasOwn(args,key)&&isDeepStrictEqual(args[key],value)))continue;
      const config=await credentials.repository.getConnector(alternative.connectorId);
      if(!config||config.kind!=='api'||!config.enabled||!config.allowedTools.includes(alternative.toolName))continue;
      if(alternative.targetFingerprint!==apiTargetFingerprint(config,alternative.toolName))throw new OperationError('OFE_API_ROUTE_CHANGED','The paired API target or catalog changed. Explicitly review the operation pairing again before executing either transport.',409);
      const native=(await apiTools({...config,allowedTools:[alternative.toolName]},credentials))[0];
      if(!native)throw new OperationError('OFE_API_ROUTE_CHANGED','The paired API operation is unavailable. Review its operation catalog.',409);
      const mapped:Record<string,unknown>={};
      for(const [key,value]of Object.entries(args)){
        if(Object.hasOwn(alternative.conditions,key))continue;
        const target=alternative.argumentMap[key]??key;
        if(Object.hasOwn(mapped,target))throw new OperationError('OFE_API_MAPPING','Two MCP arguments map to the same API field. Correct the pairing.');
        Object.defineProperty(mapped,target,{value,enumerable:true,writable:true,configurable:true});
      }
      if(!native.accepts?.(mapped))continue;
      if(tool.readOnlyHint&&!native.readOnlyHint)throw new OperationError('OFE_API_ROUTE_PERMISSION','A read-only MCP operation cannot route to a writing API operation.',403);
      return{
        argumentsValue:mapped,
        tool:{...native,execute:async(value,callSignal)=>{
          await unchanged();
          const output=await native.execute(value,callSignal);
          await unchanged();callSignal.throwIfAborted();
          if(!alternative.responseMap)return output;
          let data:unknown;try{data=JSON.parse(output);}catch{throw new OperationError('OFE_API_MAPPING','The API response was not structured JSON. No MCP retry occurred.',502);}
          const result:Record<string,unknown>={};
          for(const [key,path]of Object.entries(alternative.responseMap)){
            const field=sourceField(data,path);
            if(field===undefined)throw new OperationError('OFE_API_MAPPING','A paired API response path is missing. Correct the observed response mapping; no MCP retry occurred.',502);
            Object.defineProperty(result,key,{value:field,enumerable:true});
          }
          return JSON.stringify(result);
        }},
      };
      }
      return resolveInvocation(tool,args,signal);
    },
  };
}
