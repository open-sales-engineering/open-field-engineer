import {createPrivateKey} from 'node:crypto';
import {readFile,lstat,mkdir,writeFile,rename,copyFile,rm,mkdtemp,rmdir} from 'node:fs/promises';
import {join,dirname,resolve} from 'node:path';
import {constants} from 'node:fs';
import {z} from 'zod';
import {Metadata,MetadataKind} from '@tufjs/models';
import {createNativeUpdateRoot,createNativeUpdateRepository,nativeUpdateTarget,updateSigner,sha256,UpdatePublicationError,type UpdateSigner} from './lib/native-update-metadata.js';
import {updateTargetSchema,updatePolicySchema} from '@ofe/contracts/domain';
import {PlatformUpdateVerifier} from '../apps/desktop/src/update-platform.js';
import {NativeError} from '../apps/desktop/src/native-files.js';
import {tmpdir} from 'node:os';
import {extractApplicationArchive,discardExtractedApplication,readApplicationVersion,ApplicationUpdateError,type ExtractedApplication} from '../packages/platform/src/application-archive.js';

const configSchema=z.object({
  action:z.enum(['bootstrap','publish','rotate-root']),output:z.string().min(1),
  keys:z.object({root:z.array(z.string()).default([]),targets:z.array(z.string()).min(1),snapshot:z.array(z.string()).min(1),timestamp:z.array(z.string()).min(1)}),
  root:z.string().optional(),previousRootKeys:z.array(z.string()).default([]),
  rootExpires:z.iso.datetime().optional(),thresholds:z.object({root:z.number().int().min(1).optional(),targets:z.number().int().min(1).optional(),snapshot:z.number().int().min(1).optional(),timestamp:z.number().int().min(1).optional()}).optional(),
  versions:z.object({targets:z.number().int().positive(),snapshot:z.number().int().positive(),timestamp:z.number().int().positive()}).optional(),
  expires:z.object({targets:z.iso.datetime(),snapshot:z.iso.datetime(),timestamp:z.iso.datetime()}).optional(),
  artifacts:z.array(z.object({file:z.string().min(1),target:z.string().min(1),custom:updateTargetSchema,verification:z.object({policyFile:z.string().min(1),applicationExecutable:z.string().min(1)}).strict()}).strict()).default([]),
}).strict();
async function signer(path:string):Promise<UpdateSigner>{
  const info=await lstat(path);if(!info.isFile()||info.isSymbolicLink()||info.size>16384||process.platform!=='win32'&&(info.mode&0o077)!==0)throw new UpdatePublicationError('Release private keys require small private regular files. No key contents are logged.');
  return updateSigner(createPrivateKey(await readFile(path)));
}
async function immutable(path:string,bytes:Buffer){
  await mkdir(dirname(path),{recursive:true,mode:0o700});
  try{await writeFile(path,bytes,{flag:'wx',mode:0o600});}catch(error){if(!error||typeof error!=='object'||!('code'in error)||error.code!=='EEXIST')throw error;if(sha256(await readFile(path))!==sha256(bytes))throw new UpdatePublicationError('A published version already has different bytes. Publish forward versions; do not overwrite history.',{cause:error});}
}
async function main(){
  const args=process.argv.slice(2);if(args.length!==2||args[0]!=='--config')throw new UpdatePublicationError('Usage: node --import tsx scripts/native-update-repository.ts --config /operator/private-config.json');
  const info=await lstat(args[1]!);if(!info.isFile()||info.isSymbolicLink()||info.size>262144)throw new UpdatePublicationError('Publisher configuration must be a bounded regular local file.');
  const config=configSchema.parse(JSON.parse(await readFile(args[1]!,'utf8'))),output=resolve(config.output),metadata=join(output,'metadata'),targets=join(output,'targets');
  if(config.action==='publish'&&config.keys.root.length)throw new UpdatePublicationError('Routine publication must not load offline root private keys.');
  const keys={root:await Promise.all(config.keys.root.map(signer)),targets:await Promise.all(config.keys.targets.map(signer)),snapshot:await Promise.all(config.keys.snapshot.map(signer)),timestamp:await Promise.all(config.keys.timestamp.map(signer))};
  let root=config.root?Metadata.fromJSON(MetadataKind.Root,z.record(z.string(),z.json()).parse(JSON.parse(await readFile(config.root,'utf8')))):undefined;
  if(config.action!=='publish'){
    if(!config.rootExpires)throw new UpdatePublicationError('An explicit future root expiry is required.');
    root=createNativeUpdateRoot(keys,config.rootExpires,{version:root?root.signed.version+1:1,previous:root,previousSigners:await Promise.all(config.previousRootKeys.map(signer)),thresholds:config.thresholds});
    const bytes=Buffer.from(JSON.stringify(root.toJSON()));await immutable(join(metadata,`${root.signed.version}.root.json`),bytes);await immutable(join(output,`bootstrap-${root.signed.version}.root.json`),bytes);console.log(`Created authenticated root version ${root.signed.version}. Distribute only through an approved signed application/bootstrap ceremony.`);return;
  }
  if(!root||!config.versions||!config.expires||!config.artifacts.length)throw new UpdatePublicationError('Publishing requires an authenticated root, forward metadata versions, bounded expiries and exact built/signed artifacts.');
  for(const name of['targets','snapshot','timestamp']as const){const expiry=Date.parse(config.expires[name]),max=name==='timestamp'?2:name==='snapshot'?14:90;if(expiry>Date.now()+max*86400_000)throw new UpdatePublicationError('Release freshness exceeds its explicit renewal policy.');}
  let prior:Metadata<import('@tufjs/models').Timestamp>|undefined;
  try{prior=Metadata.fromJSON(MetadataKind.Timestamp,z.record(z.string(),z.json()).parse(JSON.parse(await readFile(join(metadata,'timestamp.json'),'utf8'))));}catch(error){if(!error||typeof error!=='object'||!('code'in error)||error.code!=='ENOENT')throw error;}
  if(prior){
    if(prior.signed.version>=config.versions.timestamp||prior.signed.snapshotMeta.version>=config.versions.snapshot)throw new UpdatePublicationError('Timestamp and snapshot versions must advance from retained published state.');
    const snapshot=Metadata.fromJSON(MetadataKind.Snapshot,z.record(z.string(),z.json()).parse(JSON.parse(await readFile(join(metadata,`${prior.signed.snapshotMeta.version}.snapshot.json`),'utf8'))));
    if((snapshot.signed.meta['targets.json']?.version??0)>=config.versions.targets)throw new UpdatePublicationError('Targets metadata versions must advance; do not restore old publication objects as new state.');
  }
  const artifacts=[];
  for(const artifact of config.artifacts){
    const state=await lstat(artifact.file);if(!state.isFile()||state.isSymbolicLink()||state.size>536_870_912)throw new UpdatePublicationError('An installer must be a bounded regular prebuilt/signed file.');
    const policy=updatePolicySchema.parse(JSON.parse(await readFile(artifact.verification.policyFile,'utf8')));
    if(policy.platform!==artifact.custom.platform||policy.arch!==artifact.custom.arch||policy.targetPath!==artifact.target||policy.appId!==artifact.custom.appId||policy.channel!==artifact.custom.channel||process.platform!==policy.platform||(policy.delivery==='archive')!==Boolean(artifact.custom.archive))throw new UpdatePublicationError('Native artifact verification policy does not match the exact release target, delivery or build host.');
    const verifier=new PlatformUpdateVerifier(policy.platform,artifact.verification.applicationExecutable,true),signal=AbortSignal.timeout(120_000);
    if(artifact.custom.archive){
      const temporary=await mkdtemp(join(tmpdir(),'ofe-publisher-archive-'));let extracted:ExtractedApplication|undefined,failure:{error:unknown}|undefined;
      try{
        extracted=await extractApplicationArchive(artifact.file,temporary,artifact.custom.archive,{signal});
        if(await readApplicationVersion(extracted.application,policy.platform)!==artifact.custom.appVersion)throw new UpdatePublicationError('The real embedded archive version differs from its proposed authenticated target metadata.');
        await verifier.verifyApplication(extracted.application,policy,signal);
      }catch(error){failure={error};}
      try{if(extracted)await discardExtractedApplication(extracted);await rmdir(temporary);}
      catch(error){if(failure)throw new UpdatePublicationError('Artifact verification failed and owned staging cleanup was incomplete.',{cause:new AggregateError([failure.error,error],'Publication archive cleanup failed.',{cause:error})});throw error;}
      if(failure)throw failure.error;
    }else await verifier.verify(artifact.file,policy,signal);
    const bytes=await readFile(artifact.file),target=nativeUpdateTarget(artifact.target,bytes,artifact.custom);artifacts.push(target);
    const parts=artifact.target.split('/'),filename=parts.pop()!,destination=join(targets,...parts,`${target.hashes.sha256}.${filename}`);await mkdir(dirname(destination),{recursive:true,mode:0o700});
    try{await copyFile(artifact.file,destination,constants.COPYFILE_EXCL);}catch(error){if(!error||typeof error!=='object'||!('code'in error)||error.code!=='EEXIST')throw error;}
    if(sha256(await readFile(destination))!==target.hashes.sha256)throw new UpdatePublicationError('Artifact bytes changed during staging. No timestamp was published.');
  }
  const repository=createNativeUpdateRepository({root,keys,targets:artifacts,versions:config.versions,expires:config.expires});
  for(const[name,bytes]of repository.files)if(name!=='timestamp.json')await immutable(join(metadata,name),bytes);
  const timestamp=repository.files.get('timestamp.json')!,current=join(metadata,'timestamp.json');
  try{const before=Metadata.fromJSON(MetadataKind.Timestamp,z.record(z.string(),z.json()).parse(JSON.parse(await readFile(current,'utf8'))));if(before.signed.version>=repository.timestamp.signed.version)throw new UpdatePublicationError('Timestamp versions must advance. Do not clear existing repository/client trust to publish.');}catch(error){if(!error||typeof error!=='object'||!('code'in error)||error.code!=='ENOENT')throw error;}
  const temporary=join(metadata,`.timestamp-${Date.now()}.tmp`);try{await writeFile(temporary,timestamp,{flag:'wx',mode:0o600});await rename(temporary,current);}finally{await rm(temporary,{force:true});}
  console.log('Published exact target bytes, versioned targets/snapshot, then the authenticated timestamp locally. No repository/network publication was performed.');
}
void main().catch(error=>{
  if(error instanceof NativeError||error instanceof ApplicationUpdateError)console.error(`[${error.code}] ${error.message}`);
  else if(error instanceof UpdatePublicationError)console.error(`[OFE_UPDATE_PUBLISH_POLICY] ${error.message}`);
  else if(error instanceof z.ZodError)console.error(`[OFE_UPDATE_PUBLISH_INPUT] Invalid fields: ${error.issues.map(issue=>issue.path.join('.')||'configuration').join(', ')}. No input values were logged.`);
  else console.error('[OFE_UPDATE_PUBLISH] Release metadata/signing policy or storage failed. No private key/provider response was logged; inspect the explicit local configuration and immutable version history.');
  process.exitCode=1;
});
