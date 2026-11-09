import {execFileSync} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';

interface ManualPull{number?:number;state?:string;head?:{sha?:string;repo?:{full_name?:string}};base?:{repo?:{full_name?:string}}}
export function validateCIRevision({event,repository,sha,checkout,number,expected,pull}:{event?:string;repository?:string;sha?:string;checkout:string;number?:string;expected?:string;pull?:ManualPull|null}){
  if(typeof repository!=='string'||typeof sha!=='string'||!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository)||!/^[a-f0-9]{40}$/.test(sha)||checkout!==sha)throw new Error('[OFE_CI_REVISION] Checkout does not match the immutable workflow event revision.');
  if(event!=='workflow_dispatch')return{sha,claim:'event revision'};
  if(!number&&!expected)return{sha,claim:'selected manual revision, not a PR-validation claim'};
  if(!/^[1-9]\d*$/.test(number??'')||!/^[a-f0-9]{40}$/.test(expected??'')||expected!==sha)throw new Error('[OFE_CI_REVISION] PR-aware manual CI requires its exact number, current head and matching dispatched ref.');
  if(!pull||pull.number!==Number(number)||pull.state!=='open'||pull.head?.sha!==expected||pull.head?.repo?.full_name!==repository||pull.base?.repo?.full_name!==repository)throw new Error('[OFE_CI_REVISION] The live PR source/head/state changed or belongs to another repository.');
  return{sha,claim:`live PR #${number} at this exact head`};
}
async function main(){
  const event=process.env.GITHUB_EVENT_NAME,repository=process.env.GITHUB_REPOSITORY,sha=process.env.GITHUB_SHA;
  if(!process.env.GITHUB_EVENT_PATH)throw new Error('[OFE_CI_REVISION] The hosted event path is missing.');
  const data:{inputs?:{pr_number?:string;expected_head_sha?:string}}=JSON.parse(await readFile(process.env.GITHUB_EVENT_PATH,'utf8')),number=process.env.OFE_CI_PR_NUMBER??data.inputs?.pr_number??'',expected=process.env.OFE_CI_EXPECTED_HEAD??data.inputs?.expected_head_sha??'';
  let pull:ManualPull|undefined;
  if(event==='workflow_dispatch'&&number){
    if(!/^[1-9]\d*$/.test(number))throw new Error('[OFE_CI_REVISION] Invalid PR identifier.');
    pull=JSON.parse(execFileSync('gh',['api',`repos/${repository}/pulls/${number}`],{encoding:'utf8',stdio:['ignore','pipe','pipe']}));
  }
  const checked=validateCIRevision({event,repository,sha,number,expected,pull,checkout:execFileSync('git',['--no-pager','rev-parse','HEAD'],{encoding:'utf8'}).trim()});
  console.log(`Validated ${checked.claim}: ${checked.sha}.`);
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))await main();
