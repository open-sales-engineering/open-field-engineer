import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {executeRelease,ReleaseError,type ReleaseCommand,type ReleaseResult} from './lib/release.ts';

const root=fileURLToPath(new URL('../',import.meta.url)),args=process.argv.slice(2),flags=new Set(['--prepare','--recover','--dry-run']);
const version=args.find(value=>!value.startsWith('--'));
if(!version||args.some(value=>value!==version&&!flags.has(value))||args.filter(value=>value===version).length!==1||args.includes('--prepare')&&args.includes('--recover'))throw new Error('Usage: script/release.sh [--prepare|--recover] [--dry-run] <version>');
const controller=new AbortController();
const interrupt=()=>controller.abort(new ReleaseError('OFE_RELEASE_INTERRUPTED','Release interrupted. Owned version restoration and journal retention are in progress.'));
process.once('SIGINT',interrupt);process.once('SIGTERM',interrupt);
async function run(value:ReleaseCommand):Promise<ReleaseResult>{
  return new Promise((resolve,reject)=>{
    const native=value.display==='native',child=spawn(value.command,value.args,{cwd:root,shell:false,detached:process.platform!=='win32',env:{...process.env,GIT_PAGER:'cat',GH_PAGER:'cat',PAGER:'cat',GIT_TERMINAL_PROMPT:'0'},stdio:native?'inherit':['ignore','pipe','pipe']});
    let stdout='',stderr='',overflow=false;
    const terminate=()=>{if(child.pid&&child.exitCode===null&&child.signalCode===null){if(process.platform==='win32')child.kill('SIGTERM');else process.kill(-child.pid,'SIGTERM');}};
    child.stdout?.on('data',(chunk:Buffer)=>{if(stdout.length+chunk.length>16_777_216){overflow=true;terminate();return;}stdout+=chunk.toString();if(value.display==='tee')process.stdout.write(chunk);});
    child.stderr?.on('data',(chunk:Buffer)=>{stderr=(stderr+chunk.toString()).slice(-65536);if(value.display==='tee')process.stderr.write(chunk);});
    const timeout=setTimeout(terminate,value.cleanup?30_000:3_600_000);
    if(!value.cleanup)controller.signal.addEventListener('abort',terminate,{once:true});
    const finish=()=>{clearTimeout(timeout);controller.signal.removeEventListener('abort',terminate);};
    child.once('error',error=>{finish();reject(error);});
    child.once('close',code=>{finish();if(overflow)reject(new ReleaseError('OFE_RELEASE_OUTPUT','Command output exceeded its bounded diagnostic budget.'));else if(controller.signal.aborted&&!value.cleanup)reject(controller.signal.reason);else resolve({code:code??1,stdout,stderr});});
    if(controller.signal.aborted&&!value.cleanup)terminate();
  });
}
try{
  await executeRelease({root,version,prepare:args.includes('--prepare'),recover:args.includes('--recover'),dryRun:args.includes('--dry-run')},{run,wait:ms=>delay(ms,undefined,{signal:controller.signal}),message:value=>console.log(value),signal:controller.signal,now:Date.now});
}catch(error){
  console.error(error instanceof ReleaseError?`[${error.code}] ${error.message}`:error instanceof Error?`[OFE_RELEASE_FAILED] ${error.message}`:'[OFE_RELEASE_FAILED] Release failed; preserve the private attempt journal.');
  process.exitCode=controller.signal.aborted?130:1;
}finally{process.removeListener('SIGINT',interrupt);process.removeListener('SIGTERM',interrupt);}
