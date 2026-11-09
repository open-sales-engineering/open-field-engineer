import {readFile,lstat} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {z} from 'zod';
import {updatePolicySchema} from '@ofe/contracts/domain';
import type {Options} from '@electron/packager';
import {Metadata,MetadataKind} from '@tufjs/models';

export async function nativePackagePolicy(environment:NodeJS.ProcessEnv,platform:string,arch:string){
  const development=environment.OFE_DEVELOPMENT_UPDATES==='1';
  if(development&&environment.OFE_SIGNING_REQUIRED==='1')throw new Error('Do not combine explicit unsigned development updates with production signing enforcement.');
  if(!development&&environment.OFE_SIGNING_REQUIRED!=='1'&&!environment.OFE_UPDATE_POLICY_FILE)return{signed:false as const};
  if(!environment.OFE_UPDATE_POLICY_FILE||!development&&environment.OFE_SIGNING_REQUIRED!=='1')throw new Error('A release requires both explicit signing enforcement and an authenticated public update-policy file. No unsigned fallback.');
  const source=environment.OFE_UPDATE_POLICY_FILE,info=await lstat(source);if(!info.isFile()||info.isSymbolicLink()||info.size>262144)throw new Error('Release policy must be a bounded regular local public file.');
  const input=z.object({policy:updatePolicySchema,bootstrapRootFile:z.string().min(1)}).strict().parse(JSON.parse(await readFile(source,'utf8')));
  const policy=input.policy;if(policy.platform!==platform||policy.arch!==arch||new URL(policy.metadataUrl).protocol!=='https:'||new URL(policy.targetsUrl).protocol!=='https:')throw new Error('Release update policy requires the exact packaging platform/architecture and HTTPS endpoints.');
  const rootInfo=await lstat(input.bootstrapRootFile);if(!rootInfo.isFile()||rootInfo.isSymbolicLink()||rootInfo.size>262144)throw new Error('The authenticated bootstrap root must be a bounded regular public file.');
  const rootBytes=await readFile(input.bootstrapRootFile);if(createHash('sha256').update(rootBytes).digest('hex')!==policy.bootstrapSha256)throw new Error('Authenticated update bootstrap digest mismatch.');
  const root=Metadata.fromJSON(MetadataKind.Root,z.record(z.string(),z.json()).parse(JSON.parse(rootBytes.toString('utf8'))));root.verifyDelegate(MetadataKind.Root,root);
  if(development){
    if(!policy.unsignedDevelopment||policy.channel!=='preview'||policy.delivery!=='archive'||policy.signer.kind!=='tuf')throw new Error('Development update trust must be explicitly preview-only, TUF-authenticated archive delivery. It is not a production signing fallback.');
    return{signed:false as const,policy,rootBytes,signing:{}};
  }
  if(policy.unsignedDevelopment)throw new Error('A production signing policy cannot use unsigned development trust.');
  let signing:Pick<Options,'osxSign'|'osxNotarize'|'windowsSign'>={};
  if(platform==='darwin'&&policy.signer.kind==='apple'){
    const identity=environment.OFE_MAC_SIGN_IDENTITY,profile=environment.OFE_NOTARY_KEYCHAIN_PROFILE;
    if(!identity||!identity.endsWith(`(${policy.signer.teamId})`)||!profile)throw new Error('Signed macOS releases require the pinned Developer ID identity and a preconfigured notarytool keychain profile. Secrets are never accepted as script arguments.');
    signing={osxSign:{identity,identityValidation:true,strictVerify:true,continueOnError:false,preEmbedProvisioningProfile:false,optionsForFile:()=>({hardenedRuntime:true})},osxNotarize:{keychainProfile:profile}};
  }else if(platform==='win32'&&policy.signer.kind==='authenticode'){
    const timestamp=environment.OFE_WINDOWS_TIMESTAMP_URL;if(!timestamp||new URL(timestamp).protocol!=='https:')throw new Error('An explicit HTTPS Authenticode timestamp service is required.');
    signing={windowsSign:{continueOnError:false,automaticallySelectCertificate:false,signWithParams:['/sha1',policy.signer.certificateThumbprint],timestampServer:timestamp}};
  }else if(platform!=='linux'||policy.signer.kind!=='tuf')throw new Error('No approved native signing policy matches this packaging target.');
  return{signed:true as const,policy,rootBytes,signing};
}
