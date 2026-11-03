import {OperationError} from './errors.js';

export function sourceField(value:unknown,path:string):unknown{
  if(!path)return value;
  const keys=path.split('.');
  if(keys.length>20||keys.some(key=>!/^([A-Za-z_][A-Za-z0-9_]*|[0-9]+)$/.test(key)||['__proto__','prototype','constructor'].includes(key)))throw new OperationError('OFE_SOURCE_MAPPING','Use dot-separated field names or array indexes, without prototype keys.');
  let result=value;
  for(const key of keys){
    if(result===null||typeof result!=='object'||!Object.hasOwn(result,key))return undefined;
    result=Reflect.get(result,key);
  }
  return result;
}
