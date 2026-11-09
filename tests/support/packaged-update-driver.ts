import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {z} from 'zod';
import {updatePolicySchema,appVersionSchema} from '@ofe/contracts/domain';
import {NativeUpdates} from '../../apps/desktop/src/updates';
import {PlatformUpdateVerifier} from '../../apps/desktop/src/update-platform';
import {launchUpdateHelper} from '../../apps/desktop/src/update-runner';
import {ApplicationInstallation} from '../../packages/platform/src/application-installation';

const config=z.object({application:z.string(),executable:z.string(),currentVersion:appVersionSchema,profile:z.string(),origin:z.url(),bootstrap:z.string(),policy:updatePolicySchema,result:z.string()}).strict().parse(JSON.parse(await readFile(process.argv[2]!,'utf8')));
if(process.platform!=='darwin'||process.arch!=='arm64')throw new Error('The owned full packaged update fixture currently verifies macOS arm64 only.');
const directory=join(config.profile,'updates'),verifier=new PlatformUpdateVerifier('darwin',config.executable,true);
const installation=new ApplicationInstallation({directory:join(directory,'application'),application:config.application,platform:'darwin',version:config.currentVersion,verify:(path,policy,signal)=>verifier.verifyApplication(path,policy,signal),ensureUnused:(path,pids,signal)=>verifier.ensureUnused(path,pids,signal)});
const client=new NativeUpdates(directory,config.policy,Buffer.from(config.bootstrap,'base64'),{
  version:config.currentVersion,platform:'darwin',arch:'arm64',packaged:true,
  verifyCurrent:(policy,signal)=>verifier.verifyCurrent(policy,signal),verify:(file,policy,signal)=>verifier.verify(file,policy,signal),
  confirm:async()=>true,open:async()=>{throw new Error('A native installer must never be opened by the archive fixture.');},
  installation,restartContext:()=>({profile:config.profile,origin:config.origin,parentPid:process.pid,parentStartedAt:new Date(performance.timeOrigin).toISOString(),ownedPids:[process.pid],automation:true,authorizationExpiresAt:new Date(Date.now()+120_000).toISOString()}),
  launchInstallation:async(record,mode,signal)=>{const owned=await launchUpdateHelper(record,mode,signal);await writeFile(config.result,JSON.stringify({id:record.id,helperPid:owned.pid,runner:owned.runner,startedAt:new Date().toISOString()}),{mode:0o600,flag:'wx'});},
});
const preview=(await client.check()).preview;
if(!preview)throw new Error('The exact synthetic authenticated update was not discovered.');
await client.download(preview.id);
const result=await client.install(preview.id,preview.sha256);
if(result.stage!=='restarting')throw new Error('The real packaged helper did not accept the exact confirmed archive.');
process.exit(0);
