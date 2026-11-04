import type {ConnectorConfig} from '@ofe/contracts';
import {OperationError} from './errors.js';

export function githubResource(config:ConnectorConfig,value:string,number:number,kind:'issue'|'pull',testMode=false){
  const url=URL.parse(value),base=new URL(config.url),host=base.hostname==='api.github.com'||testMode&&['127.0.0.1','localhost'].includes(base.hostname)?'github.com':base.hostname;
  const port=host==='github.com'?'':base.port;
  if(!url||url.protocol!=='https:'||url.username||url.password||url.hostname!==host||url.port!==port||url.pathname.toLowerCase()!==`/${config.repository}/${kind==='pull'?'pull':'issues'}/${number}`.toLowerCase()||url.search||url.hash||!Number.isSafeInteger(number)||number<1)throw new OperationError('OFE_ISSUE_SCOPE','The native result did not prove the configured repository and exact issue/PR identity.',502);
  return url.toString();
}
