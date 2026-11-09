import {execFileSync,spawnSync} from 'node:child_process';
import {readFile,writeFile,mkdir,readdir,appendFile,lstat} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {z} from 'zod';
import {updatePolicySchema,versionParts} from '@ofe/contracts/domain';
import {captureBuildSource,readSynchronizedVersions} from './lib/build-provenance.ts';
import {normalizeReleaseVersion,publishedBaseline} from './lib/release.ts';
import {releaseTargets,publicReleaseSchema,publicTargetSchema,validateReleaseTargets,exportReleaseTarget,fileDigest,verifyPublishedRelease,homebrewCask,withReleaseVerificationDirectory} from './lib/release-artifacts.ts';
import {nativePackagePolicy} from './lib/native-package-policy.ts';

const root=fileURLToPath(new URL('../',import.meta.url));process.chdir(root);
const [action,...args]=process.argv.slice(2),allowed=new Set(['--version','--sha','--tag','--manifest','--directory','--output']);
const parameters=new Map<string,string>();
for(let index=0;index<args.length;index+=2){if(!allowed.has(args[index]!)||!args[index+1]||parameters.has(args[index]!))throw new Error('Invalid release CI arguments. See docs/releases.md.');parameters.set(args[index]!,args[index+1]!);}
const source=await captureBuildSource(root),parts=source.repository.split('/'),host=parts.shift()!,repository=parts.join('/'),repo=`${host}/${repository}`;
const version=normalizeReleaseVersion(parameters.get('--version')??process.env.OFE_RELEASE_VERSION??process.env.GITHUB_REF_NAME??''),tag=parameters.get('--tag')??`v${version}`,commit=z.string().regex(/^[a-f0-9]{40}$/).parse(parameters.get('--sha')??process.env.OFE_RELEASE_EXPECTED_SHA??process.env.GITHUB_SHA);
const gh=(args:string[])=>execFileSync('gh',args,{encoding:'utf8',stdio:['ignore','pipe','pipe'],maxBuffer:4_194_304});
const api=(path:string)=>JSON.parse(gh(['api','--hostname',host,`repos/${repository}${path?`/${path}`:''}`])) as unknown;
async function tagIdentity(){
  let value=z.object({object:z.object({type:z.string(),sha:z.string()})}).passthrough().parse(api(`git/ref/tags/${encodeURIComponent(tag)}`)).object;
  for(let count=0;value.type==='tag'&&count<5;count++)value=z.object({object:z.object({type:z.string(),sha:z.string()})}).passthrough().parse(api(`git/tags/${value.sha}`)).object;
  if(value.type!=='commit'||value.sha!==commit)throw new Error('The live immutable release tag does not identify this exact merged commit.');
}
async function validateSource(){
  if(tag!==`v${version}`||source.dirty||source.commit!==commit||(await readSynchronizedVersions(root)).version!==version)throw new Error('Release CI requires clean synchronized source at the exact chosen version/tag/SHA.');
  await tagIdentity();
  const project=z.object({default_branch:z.string(),html_url:z.url()}).passthrough().parse(api(''));
  const comparison=z.object({status:z.enum(['ahead','identical','behind','diverged']),merge_base_commit:z.object({sha:z.string()})}).passthrough().parse(api(`compare/${commit}...${encodeURIComponent(project.default_branch)}`));
  if(!['ahead','identical'].includes(comparison.status)||comparison.merge_base_commit.sha!==commit)throw new Error('The tagged source is not confirmed merged into the actual default branch.');
  return project;
}
function configuredPolicies(){
  const configured=z.record(z.string(),z.object({policy:updatePolicySchema,bootstrapRootBase64:z.string().min(1).max(349528)}).strict()).parse(JSON.parse(process.env.OFE_RELEASE_POLICIES??'{}'));
  for(const target of releaseTargets){
    const value=configured[`${target.platform}-${target.arch}`],preview=Boolean(versionParts(version).pre);
    if(!value||value.policy.platform!==target.platform||value.policy.arch!==target.arch||value.policy.unsignedDevelopment||value.policy.delivery!=='archive'||value.policy.channel!==(preview?'preview':'stable')||[value.policy.metadataUrl,value.policy.targetsUrl].some(url=>new URL(url).protocol!=='https:'))throw new Error(`Missing exact production HTTPS/bootstrap/archive policy for ${target.platform}-${target.arch}.`);
  }
  return configured;
}
async function prepareHostPolicy(){
  const key=`${process.platform}-${process.arch}`,value=configuredPolicies()[key];
  if(!value)throw new Error('The native job is not running on its expected supported target.');
  const directory=join(root,'.ofe-local',`release-policy-${key}`);await mkdir(directory,{recursive:true,mode:0o700});
  const bootstrap=join(directory,'root.json'),policy=join(directory,'policy.json');
  await writeFile(bootstrap,Buffer.from(value.bootstrapRootBase64,'base64'),{mode:0o600,flag:'wx'});
  await writeFile(policy,JSON.stringify({policy:value.policy,bootstrapRootFile:bootstrap}),{mode:0o600,flag:'wx'});
  await nativePackagePolicy({...process.env,OFE_SIGNING_REQUIRED:'1',OFE_UPDATE_POLICY_FILE:policy},process.platform,process.arch);
  if(!process.env.GITHUB_ENV)throw new Error('Hosted release environment output is unavailable.');
  await appendFile(process.env.GITHUB_ENV,`OFE_UPDATE_POLICY_FILE=${policy}\nOFE_SIGNING_REQUIRED=1\n`);
}
async function collect(){
  await validateSource();
  const directory=resolve(parameters.get('--directory')??'release/publish'),targets=[];
  for(const target of releaseTargets){
    const receipt=publicTargetSchema.parse(JSON.parse(await readFile(join(directory,`release-${target.platform}-${target.arch}.json`),'utf8')));
    for(const artifact of receipt.artifacts){const digest=await fileDigest(join(directory,artifact.name));if(digest.sha256!==artifact.sha256||digest.bytes!==artifact.bytes)throw new Error('The same-run native artifact transfer differs from its verified receipt.');}
    targets.push(receipt);
  }
  validateReleaseTargets(targets,version,commit);
  const manifest=publicReleaseSchema.parse({format:'open-field-engineer-release',schemaVersion:1,version,tag,commit,repository:repo,runId:process.env.GITHUB_RUN_ID,targets,updateAuthorization:'Artifact hashes provide integrity, not a trust root. Managed installation requires independently bootstrapped TUF authorization.'});
  await writeFile(join(directory,'release-manifest.json'),JSON.stringify(manifest,null,2)+'\n',{mode:0o600,flag:'wx'});
  const releases=z.array(z.array(z.object({tag_name:z.string(),draft:z.boolean()}))).parse(JSON.parse(gh(['api','--hostname',host,`repos/${repository}/releases?per_page=100`,'--paginate','--slurp']))).flat();
  const previous=publishedBaseline(releases.filter(value=>value.tag_name!==tag),version);
  const changes=execFileSync('git',['--no-pager','log','--format=%s',...(previous?[`${previous.tag}..${commit}`]:['-20',commit])],{encoding:'utf8',maxBuffer:1_048_576}).trim();
  const notes=`# Open Field Engineer ${version}\n\nSource: \`${commit}\`.\n\n## Changes\n\n${changes.split('\n').filter(Boolean).map(value=>`- ${value.replace(/[\r\0]/g,'').replace(/</g,'&lt;')}`).join('\n')}\n\n## Install and upgrade\n\nNative ZIPs cover macOS, Windows and Linux on x64/arm64; macOS also includes signed/notarized DMGs. The desktop is a thin client, not a bundled database/server. Deploy the server with Node.js 26+ and PostgreSQL 18, configure its URL, then use the same authenticated login. Keep coherent database/files/key backups before server migrations. Native replacement preserves profiles and does not migrate or replay server jobs.\n\nUse the source-tagged docs/setup.md, docs/distribution.md and docs/native-signed-updates.md. Verify the approved publisher identity and exact artifact bytes. A checksum downloaded beside an artifact is not independent authenticity. Managed updates require separately published, independently bootstrapped TUF metadata; these release assets do not publish an update repository or reset client trust. Never disable OS protections globally.\n\n## Configuration and limits\n\nPer-device startup checks/downloads are opt-in; installation/restart requires exact confirmation. Logs use a configurable private app.log with UTC-day/size rotation and 30-day default retention. No production trust or signing key is supplied by the app. No Homebrew tap is assigned. See docs/environments.md for strict dev/production separation and docs/troubleshooting.md for recovery and uninstall/data behavior.\n`;
  await writeFile(join(directory,'release-notes.md'),notes,{flag:'wx',mode:0o600});return{directory,manifest};
}
async function publish(){
  if(process.env.GITHUB_ACTIONS!=='true'||process.env.OFE_RELEASE_ENABLED!=='1'||process.env.OFE_RELEASE_PUBLISH!=='true')throw new Error('Publication is disabled or not explicitly authorized for this hosted release run.');
  const directory=resolve(parameters.get('--directory')??'release/publish'),manifest=publicReleaseSchema.parse(JSON.parse(await readFile(join(directory,'release-manifest.json'),'utf8')));
  if(manifest.commit!==commit||manifest.version!==version||manifest.tag!==tag||manifest.repository!==repo||manifest.runId!==process.env.GITHUB_RUN_ID)throw new Error('This run does not own the exact collected release identity.');
  await validateSource();validateReleaseTargets(manifest.targets,version,commit);
  const files=[...manifest.targets.flatMap(target=>target.artifacts.map(value=>value.name)),'release-manifest.json','release-notes.md'];
  const existing=spawnSync('gh',['api','--hostname',host,`repos/${repository}/releases/tags/${encodeURIComponent(tag)}`],{encoding:'utf8'});
  let prior:{draft:boolean;target_commitish:string;assets:{name:string}[]}|undefined;
  if(existing.status===0)prior=z.object({draft:z.boolean(),target_commitish:z.string(),assets:z.array(z.object({name:z.string()}).passthrough())}).passthrough().parse(JSON.parse(existing.stdout));
  else if(existing.error||!existing.stderr.includes('(HTTP 404)'))throw new Error('Release lookup failed; unknown publication state is not safe to overwrite.');
  if(prior&&!prior.draft){await verifyPublishedRelease({repository,host,version,tag,commit});console.log('The immutable published release identity and every asset were verified; nothing was overwritten.');return;}
  if(prior){
    if(prior.target_commitish!==commit)throw new Error('The partial draft belongs to another or ambiguous candidate. It was preserved.');
    const expected=new Map(manifest.targets.flatMap(value=>value.artifacts).map(value=>[value.name,value.sha256]));
    for(const name of['release-manifest.json','release-notes.md'])expected.set(name,(await fileDigest(join(directory,name))).sha256);
    for(const asset of prior.assets){
      const record=expected.get(asset.name);if(!record)throw new Error('A partial draft already contains metadata/manual assets. Resume its exact original publisher rather than replacing them.');
      await withReleaseVerificationDirectory(join(directory,'.existing-'),async temporary=>{
        gh(['release','download',tag,'--repo',repo,'--pattern',asset.name,'--dir',temporary]);
        if((await fileDigest(join(temporary,asset.name))).sha256!==record)throw new Error('An existing immutable release asset has different bytes. It was not overwritten.');
      });
    }
  }else gh(['release','create',tag,'--repo',repo,'--verify-tag','--draft','--target',commit,'--title',`Open Field Engineer ${version}`,'--notes-file',join(directory,'release-notes.md')]);
  for(const file of files)if(!prior?.assets.some(value=>value.name===file))gh(['release','upload',tag,join(directory,file),'--repo',repo]);
  await tagIdentity();
  gh(['release','edit',tag,'--repo',repo,'--draft=false',...(versionParts(version).pre?['--prerelease']:['--latest'])]);
  await verifyPublishedRelease({repository,host,version,tag,commit});console.log(`Published and downloaded/verified every ${tag} native asset from exact merged source ${commit}.`);
}
try{
  switch(action){
    case'preflight':{
      if(process.env.GITHUB_ACTIONS!=='true'||process.env.OFE_RELEASE_ENABLED!=='1')throw new Error('Production release CI is not configured/enabled. No unsigned fallback or repository setting change is attempted.');
      await validateSource();configuredPolicies();
      const environment=z.object({protection_rules:z.array(z.object({type:z.string()}).passthrough()),deployment_branch_policy:z.unknown().nullable().optional()}).passthrough().parse(api('environments/release'));
      if(!environment.protection_rules.length&&!environment.deployment_branch_policy)throw new Error('The release environment lacks an explicit protection/deployment policy. It was not silently created or weakened.');
      if(!process.env.GITHUB_OUTPUT)throw new Error('Hosted workflow outputs are missing.');
      await appendFile(process.env.GITHUB_OUTPUT,`matrix=${JSON.stringify({include:releaseTargets})}\nversion=${version}\nsha=${commit}\n`);break;
    }
    case'prepare-host-policy':await prepareHostPolicy();break;
    case'export-host':{
      const directory=join(root,'release','public');await mkdir(directory,{recursive:true,mode:0o700});
      const paths=(await readdir(join(root,'release','builds'),{withFileTypes:true})).filter(value=>value.isDirectory());
      const manifests=[];for(const value of paths){const file=join(root,'release','builds',value.name,'manifest.json');try{if((await lstat(file)).isFile())manifests.push(file);}catch(error){if(!error||typeof error!=='object'||!('code'in error)||error.code!=='ENOENT')throw error;}}
      const file=parameters.get('--manifest')??(manifests.length===1?manifests[0]:undefined);if(!file)throw new Error('Select exactly one complete owned native package manifest.');
      await exportReleaseTarget(root,file,configuredPolicies()[`${process.platform}-${process.arch}`]!.policy,{version,commit},join(directory,`${process.platform}-${process.arch}`));break;
    }
    case'collect':await collect();break;
    case'publish':await publish();break;
    case'verify-publication':await tagIdentity();await verifyPublishedRelease({repository,host,version,tag,commit});console.log('Exact published source, version, platforms, sizes and downloaded bytes verified.');break;
    case'prepare-homebrew':{
      const project=z.object({private:z.boolean()}).passthrough().parse(api(''));
      const manifest=await verifyPublishedRelease({repository,host,version,tag,commit});
      const release=z.object({assets:z.array(z.object({name:z.string(),browser_download_url:z.url()}))}).passthrough().parse(api(`releases/tags/${encodeURIComponent(tag)}`));
      const artifact=release.assets.find(value=>value.name===`open-field-engineer-${version}-darwin-arm64.dmg`);if(!artifact)throw new Error('The verified public macOS asset is missing.');
      const output=parameters.get('--output');if(!output)throw new Error('Provide --output for local cask preparation; no tap is assigned or published.');
      await writeFile(resolve(output),homebrewCask(manifest,new URL('.',artifact.browser_download_url).toString(),!project.private),{flag:'wx',mode:0o600});
      console.log('Prepared a cask from verified public release bytes. No tap/repository was created, committed or published.');break;
    }
    default:throw new Error('Choose preflight, prepare-host-policy, export-host, collect, publish, verify-publication or prepare-homebrew. See docs/releases.md.');
  }
}catch(error){console.error(`[OFE_RELEASE_CI] ${error instanceof Error?error.message:'Release validation/publication failed.'}`);process.exitCode=1;}
