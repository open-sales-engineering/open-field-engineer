import {spawn} from 'node:child_process';
import {StorageError} from '../../../../packages/platform/src/protected-storage.js';

export type OperatorExecutable='/usr/bin/findmnt'|'/usr/sbin/cryptsetup'|'/usr/bin/docker';
export interface OperatorCommand{
  (executable:OperatorExecutable,args:string[],options?:{input?:string;signal?:AbortSignal;maxBytes?:number}):Promise<string>;
}
export const operatorCommand:OperatorCommand=(executable,args,options={})=>new Promise((resolve,reject)=>{
  const child=spawn(executable,args,{shell:false,stdio:['pipe','pipe','pipe'],signal:AbortSignal.any([options.signal??new AbortController().signal,AbortSignal.timeout(300_000)]),env:{PATH:'/usr/sbin:/usr/bin:/sbin:/bin',LANG:'C',LC_ALL:'C',HOME:'/root'}});
  const chunks:Buffer[]=[];let bytes=0,overflow=false;
  const collect=(data:Buffer,output:boolean)=>{bytes+=data.length;if(bytes>(options.maxBytes??1_048_576)){overflow=true;child.kill();return;}if(output)chunks.push(data);};
  child.stdout.on('data',data=>collect(data,true));child.stderr.on('data',data=>collect(data,false));
  child.once('error',()=>reject(new StorageError('OFE_OPERATOR_EXECUTOR','A fixed local operator command failed to start or timed out. No remote host or shell fallback was used.')));
  child.once('close',code=>{if(overflow)reject(new StorageError('OFE_OPERATOR_OUTPUT','Operator command output exceeded its bounded budget.'));else if(code!==0)reject(new StorageError('OFE_OPERATOR_COMMAND','The fixed Linux/Compose command failed. Inspect the local service using the operator account; raw command output and secrets were not logged.'));else resolve(Buffer.concat(chunks).toString('utf8'));});
  child.stdin.on('error',()=>{child.kill();reject(new StorageError('OFE_OPERATOR_INPUT','The local maintenance command did not accept its bounded input.'));});
  child.stdin.end(options.input);
});
