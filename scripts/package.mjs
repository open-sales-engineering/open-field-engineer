import {packager} from '@electron/packager';
import {readFile,copyFile,mkdir,writeFile,lstat,mkdtemp,rmdir} from 'node:fs/promises';
import {join,resolve,dirname} from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {nativePackagePolicy} from './lib/native-package-policy.ts';
import {readFreshBuild,captureBuildSource,buildInfoSchema,inspectNativeExecutable,nativeNumericVersion,withPackagingLease} from './lib/build-provenance.ts';
import {createApplicationZip,recordPackageArtifact,normalizePackagePermissions} from './lib/package-artifacts.ts';
import {nativeArchiveLayout,updateTargetSchema} from '@ofe/contracts/domain';
import {readApplicationVersion,readPackedApplicationJson,hashApplicationTree,extractApplicationArchive,discardExtractedApplication} from '../packages/platform/src/application-archive.ts';
import {PlatformUpdateVerifier} from '../apps/desktop/src/update-platform.ts';

const root=fileURLToPath(new URL('../',import.meta.url));process.chdir(root);
const args=process.argv.slice(2);
if(args.includes('--help')){
  console.log('Usage: npm run package:built -- [--output <new directory>] [--dry-run]\nRequires fresh npm run build outputs. Produces a host ZIP, a macOS DMG when applicable, private provenance sidecars and a complete manifest. Never overwrites prior installers or installs/opens an app.');
  process.exit(0);
}
let override;
for(let index=0;index<args.length;index++){
  if(args[index]==='--dry-run')continue;
  if(args[index]==='--output'&&args[index+1]){override=resolve(root,args[++index]);continue;}
  throw new Error('Unknown packaging argument. Use --help.');
}
const platform=process.platform,arch=process.arch;
if(!['darwin','win32','linux'].includes(platform)||!['arm64','x64'].includes(arch))throw new Error('This host is outside the existing native packaging platform/architecture contract.');
async function main(){
const {build,source}=await readFreshBuild(root),release=await nativePackagePolicy(process.env,platform,arch),runId=randomUUID();
const numericVersion=nativeNumericVersion(build.version,platform);
const output=override??resolve('release','builds',`${build.version}-${platform}-${arch}-${runId}`),kind=release.signed?'release-candidate':'development';
if(args.includes('--dry-run')){
  console.log(JSON.stringify({version:build.version,source:build.commit,sourceDigest:build.digest,dirtyInputs:build.dirty,platform,arch,kind,output,signingEnforced:release.signed,publisherTrust:'policy'in release,actions:['package fresh client','inspect actual binary/embedded metadata','create and isolate-verify ZIP','create/verify macOS DMG if applicable','record exact-byte private provenance'],remoteSideEffects:false,install:false},null,2));
  process.exit(0);
}
await mkdir(dirname(output),{recursive:true,mode:0o700});await mkdir(output,{mode:0o700});
const outputIdentity=await lstat(output),attempt=join(output,'attempt.json');
let step='initialization';
await writeFile(attempt,JSON.stringify({format:'open-field-engineer-package-attempt',schemaVersion:1,id:runId,state:'building',source:build.commit,sourceDigest:build.digest,owner:source.worktree,version:build.version,platform,arch})+'\n',{flag:'wx',mode:0o600});
try{
  const {version:electronVersion}=JSON.parse(await readFile('node_modules/electron/package.json','utf8'));
  step='host application packaging';
  const paths=await packager({
    dir:'apps/desktop',out:join(output,'application'),name:'Open Field Engineer',executableName:'open-field-engineer',
    appBundleId:'org.opensalesengineering.fieldengineer',appCategoryType:'public.app-category.productivity',
    extraResource:[resolve('apps/desktop/dist/update-helper.cjs'),...(platform==='darwin'?[resolve('apps/desktop/assets/sunflower.icns')]:[])],
    ...(platform==='darwin'?{extendInfo:{CFBundleIconFile:'sunflower.icns',CFBundleShortVersionString:numericVersion,OFEAppVersion:build.version}}:{icon:resolve(`apps/desktop/assets/sunflower.${platform==='win32'?'ico':'png'}`)}),
    electronVersion,appVersion:build.version,buildVersion:platform==='win32'?`${numericVersion}.0`:numericVersion,asar:true,overwrite:false,prune:true,...(release.signed?release.signing:{}),
    afterExtract:[async({buildPath})=>{await normalizePackagePermissions(buildPath);}],
    afterCopy:[async({buildPath})=>{
      await copyFile(resolve('LICENSE'),join(buildPath,'LICENSE'));
      if('policy'in release){const directory=join(buildPath,'assets','updates');await mkdir(directory,{recursive:true});await writeFile(join(directory,'policy.json'),JSON.stringify(release.policy));await writeFile(join(directory,'root.json'),release.rootBytes);}
      await normalizePackagePermissions(buildPath);
    }],
    ignore:path=>path!==''&&(/^\/assets\/updates(?:\/|$)/.test(path)||!/^\/(?:dist(?:\/|$)|assets(?:\/|$)|node_modules(?:\/|$)|package\.json$|LICENSE$)/.test(path)),
  });
  if(paths.length!==1)throw new Error('Packaging did not produce the exact single host target.');
  const application=platform==='darwin'?join(paths[0],'Open Field Engineer.app'):paths[0],layout=nativeArchiveLayout(platform),executable=join(application,...layout.executable.split('/'));
  step='real binary and embedded version verification';
  await inspectNativeExecutable(executable,platform,arch);
  if(await readApplicationVersion(application,platform)!==build.version)throw new Error('The packaged application reports a different embedded version.');
  const embedded=buildInfoSchema.parse(await readPackedApplicationJson(application,platform,'dist/build-info.json'));
  if(embedded.buildId!==build.buildId||embedded.digest!==build.digest||embedded.version!==build.version)throw new Error('Packaged outputs do not contain this exact fresh build source stamp.');
  const verifier=new PlatformUpdateVerifier(platform,executable,true);
  if(release.signed)await verifier.verifyCurrent(release.policy,AbortSignal.timeout(120_000));
  const signing={osSigned:release.signed&&platform!=='linux',notarized:release.signed&&platform==='darwin',tufBootstrap:'policy'in release};
  const records=[],sessionId=process.env.OFE_ARTIFACT_SESSION_ID;
  step='portable application ZIP generation';
  const zip=join(output,`open-field-engineer-${build.version}-${platform}-${arch}.zip`);
  await createApplicationZip(application,zip,platform);
  step='isolated archive installation verification';
  const validation=await mkdtemp(join(output,'.install-check-'));let extracted;
  try{
    extracted=await extractApplicationArchive(zip,validation,layout);
    if(await readApplicationVersion(extracted.application,platform)!==build.version)throw new Error('Isolated ZIP installation reports the wrong version.');
    await inspectNativeExecutable(join(extracted.application,...layout.executable.split('/')),platform,arch);
    if((await hashApplicationTree(application)).sha256!==(await hashApplicationTree(extracted.application)).sha256)throw new Error('The isolated installation differs from the packaged application tree.');
    if(release.signed&&release.policy.delivery==='archive')await verifier.verifyApplication(extracted.application,release.policy,AbortSignal.timeout(120_000));
  }finally{if(extracted)await discardExtractedApplication(extracted);await rmdir(validation);}
  records.push(await recordPackageArtifact(zip,{build,source,kind,signing,sessionId}));
  if(platform==='darwin'){
    step='macOS disk image generation';
    const dmg=join(output,`open-field-engineer-${build.version}-darwin-${arch}.dmg`);
    execFileSync('/usr/bin/hdiutil',['create','-quiet','-volname','Open Field Engineer','-format','UDZO','-srcfolder',application,dmg],{stdio:['ignore','pipe','pipe']});
    execFileSync('/usr/bin/hdiutil',['verify','-quiet',dmg],{stdio:['ignore','pipe','pipe']});
    if(release.signed){
      step='macOS disk image signing and notarization';
      execFileSync('/usr/bin/codesign',['--sign',process.env.OFE_MAC_SIGN_IDENTITY,'--timestamp',dmg],{stdio:['ignore','pipe','pipe']});
      execFileSync('/usr/bin/xcrun',['notarytool','submit',dmg,'--keychain-profile',process.env.OFE_NOTARY_KEYCHAIN_PROFILE,...(process.env.OFE_NOTARY_KEYCHAIN?['--keychain',process.env.OFE_NOTARY_KEYCHAIN]:[]),'--wait'],{stdio:['ignore','pipe','pipe']});
      execFileSync('/usr/bin/xcrun',['stapler','staple',dmg],{stdio:['ignore','pipe','pipe']});
      execFileSync('/usr/bin/codesign',['--verify','--strict',dmg],{stdio:['ignore','pipe','pipe']});
      execFileSync('/usr/sbin/spctl',['--assess','--type','open','--context','context:primary-signature',dmg],{stdio:['ignore','pipe','pipe']});
    }
    records.push(await recordPackageArtifact(dmg,{build,source,kind,signing,sessionId}));
  }
  step='final source and artifact provenance verification';
  const after=await captureBuildSource(root);if(after.digest!==source.digest)throw new Error('Source changed during packaging. No complete manifest was emitted.');
  const manifest={format:'open-field-engineer-package',schemaVersion:1,state:'complete',id:runId,kind,build,source,application,executable,signing,artifacts:records,custom:updateTargetSchema.parse({appVersion:build.version,channel:'policy'in release?release.policy.channel:'preview',platform,arch,appId:'org.opensalesengineering.fieldengineer',archive:layout})};
  const manifestPath=join(output,'manifest.json');await writeFile(manifestPath,JSON.stringify(manifest,null,2)+'\n',{flag:'wx',mode:0o600});
  await writeFile(attempt,JSON.stringify({format:'open-field-engineer-package-attempt',schemaVersion:1,id:runId,state:'complete',manifest:manifestPath})+'\n',{mode:0o600});
  console.log(`Packaged ${build.version} ${platform}/${arch}: OS publisher signature=${signing.osSigned}; notarized=${signing.notarized}; bundled independent TUF bootstrap=${signing.tufBootstrap}. No app was installed or opened.`);
  if(numericVersion!==build.version)console.log(`OS numeric version ${numericVersion}; full application SemVer ${build.version} remains in the packed manifest, artifact names and authenticated update metadata.`);
  for(const record of records)console.log(`${record.name}: ${record.bytes} bytes, SHA-256 ${record.sha256}`);
  console.log(`OFE_PACKAGE_MANIFEST=${manifestPath}`);
}catch(error){
  const current=await lstat(output);
  if(current.dev!==outputIdentity.dev||current.ino!==outputIdentity.ino)throw new AggregateError([error,new Error('Owned packaging output identity changed; it was preserved.')],'Packaging and output ownership verification failed.',{cause:error});
  await writeFile(attempt,JSON.stringify({format:'open-field-engineer-package-attempt',schemaVersion:1,id:runId,state:'failed',step,source:build.commit,version:build.version,platform,arch})+'\n',{mode:0o600});
  console.error(`[OFE_PACKAGE_FAILED] ${step} failed. This exact owned attempt was retained at ${output}; no complete installer manifest or prior-artifact overwrite occurred.`);
  throw error;
}
}
if(args.includes('--dry-run'))await main();else await withPackagingLease(root,main);
