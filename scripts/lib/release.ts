import {readFile,mkdir,lstat,rename,unlink,open,realpath} from 'node:fs/promises';
import {join,dirname,isAbsolute,relative} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {z} from 'zod';
import {appVersionSchema,compareAppVersions,versionParts} from '../../packages/contracts/src/version.ts';
import {readSynchronizedVersions,captureBuildSource} from './build-provenance.ts';

export class ReleaseError extends Error{
  constructor(readonly code:string,message:string,options?:ErrorOptions){super(message,options);this.name='ReleaseError';}
}
export function normalizeReleaseVersion(value:string){return appVersionSchema.parse(value.startsWith('v')?value.slice(1):value);}
export function releaseVersionWarnings(previous:string|undefined,chosen:string){
  appVersionSchema.parse(chosen);if(!previous)return[];
  if(compareAppVersions(chosen,previous)<0)throw new ReleaseError('OFE_RELEASE_VERSION','The chosen version precedes the published baseline for this maintained line/channel.');
  const before=versionParts(previous),after=versionParts(chosen),names=['major','minor','patch'];
  for(let index=0;index<3;index++)if(before.core[index]!==after.core[index])return after.core[index]!>before.core[index]!+1n?[`Skipped ${names[index]} versions: ${previous} to ${chosen}.`]:[];
  if(before.pre&&after.pre&&before.pre.length===after.pre.length&&before.pre.slice(0,-1).join('.')===after.pre.slice(0,-1).join('.')){
    const first=before.pre.at(-1)!,last=after.pre.at(-1)!;
    if(/^\d+$/.test(first)&&/^\d+$/.test(last)&&BigInt(last)>BigInt(first)+1n)return[`Skipped prerelease counters: ${previous} to ${chosen}.`];
  }
  return[];
}
export function publishedBaseline(releases:{tag_name:string;draft:boolean}[],chosen:string){
  const versions=releases.filter(value=>!value.draft).map(value=>({tag:value.tag_name,parsed:appVersionSchema.safeParse(value.tag_name.replace(/^v/,''))})).filter(value=>value.parsed.success).map(value=>({tag:value.tag,version:value.parsed.data!}));
  if(!versions.length&&releases.some(value=>!value.draft))throw new ReleaseError('OFE_RELEASE_BASELINE','Published releases exist but their version baseline could not be established.');
  const selected=versionParts(chosen),maximum=versions.reduce<bigint|undefined>((current,value)=>current===undefined||versionParts(value.version).core[0]!>current?versionParts(value.version).core[0]:current,undefined);
  const eligible=versions.filter(value=>{
    const parts=versionParts(value.version);
    if(parts.core[0]!==selected.core[0]&&!(maximum!==undefined&&selected.core[0]!>maximum))return false;
    return!parts.pre||Boolean(selected.pre&&parts.pre.slice(0,-1).join('.')===selected.pre.slice(0,-1).join('.'));
  }).sort((a,b)=>compareAppVersions(b.version,a.version));
  return eligible[0];
}
const sha=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex');
const shaSchema=z.string().regex(/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/);
const fileSchema=z.object({path:z.string(),before:z.string(),after:z.string(),mode:z.number().int()}).strict();
export const releaseJournalSchema=z.object({
  format:z.literal('open-field-engineer-release'),schemaVersion:z.literal(1),id:z.uuid(),version:appVersionSchema,tag:z.string(),
  root:z.string(),repository:z.string(),base:z.string(),startingHead:shaSchema,startingBranch:z.string(),
  state:z.enum(['staging','prepared','committed','pushed','pr','merged','tagged','published','failed','restored']),
  files:z.array(fileSchema),branch:z.string().optional(),head:shaSchema.optional(),pr:z.object({number:z.number().int().positive(),url:z.url()}).optional(),
  merge:shaSchema.optional(),runId:z.number().int().positive().optional(),packageManifest:z.string().optional(),
  validatedDigest:z.string().regex(/^[a-f0-9]{64}$/).optional(),verifiedCommands:z.array(z.string()).default([]),
  updatedAt:z.iso.datetime(),
}).strict();
export type ReleaseJournal=z.infer<typeof releaseJournalSchema>;
export interface ReleaseCommand{command:string;args:string[];display?:'native'|'tee';allowFailure?:boolean;cleanup?:boolean;}
export interface ReleaseResult{code:number;stdout:string;stderr:string;}
export interface ReleaseOperations{
  run(value:ReleaseCommand):Promise<ReleaseResult>;
  wait(milliseconds:number):Promise<void>;
  message(value:string):void;
  signal:AbortSignal;
  now():number;
}
function missing(error:unknown){return Boolean(error&&typeof error==='object'&&'code'in error&&error.code==='ENOENT');}
async function atomic(path:string,bytes:Buffer,mode=0o600){
  const temporary=join(dirname(path),`.release-${randomUUID()}.tmp`);
  let failure:{error:unknown}|undefined;
  try{
    const file=await open(temporary,'wx',mode);
    try{await file.writeFile(bytes);await file.sync();}finally{await file.close();}
    await rename(temporary,path);
  }catch(error){failure={error};}
  try{await unlink(temporary);}catch(error){if(!missing(error)){if(failure)throw new AggregateError([failure.error,error],'Release write and owned temporary cleanup failed.',{cause:error});throw error;}}
  if(failure)throw failure.error;
}
export async function readReleaseJournal(path:string){
  let info;try{info=await lstat(path);}catch(error){if(missing(error))return;throw error;}
  if(!info.isFile()||info.isSymbolicLink()||info.nlink!==1||info.size>8_388_608||process.platform!=='win32'&&(info.uid!==process.getuid?.()||(info.mode&0o077)!==0))throw new ReleaseError('OFE_RELEASE_JOURNAL','Release recovery requires its bounded private owned regular journal.');
  return releaseJournalSchema.parse(JSON.parse(await readFile(path,'utf8')));
}
export async function saveReleaseJournal(path:string,journal:ReleaseJournal){
  journal.updatedAt=new Date().toISOString();
  await atomic(path,Buffer.from(JSON.stringify(releaseJournalSchema.parse(journal),null,2)+'\n'));
}
export async function snapshotVersionFiles(root:string,version:string){
  const {files}=await readSynchronizedVersions(root),workspaces=files.filter(path=>path!=='package.json'&&path!=='package-lock.json').map(path=>path.slice(0,-'/package.json'.length));
  return Promise.all(files.map(async path=>{
    const info=await lstat(join(root,path)),before=await readFile(join(root,path));
    if(info.isSymbolicLink()||!info.isFile()||info.nlink!==1||before.length>2_097_152)throw new ReleaseError('OFE_RELEASE_MANIFEST','Version inputs must be bounded regular non-linked files.');
    const input:unknown=JSON.parse(before.toString('utf8'));
    const value=z.record(z.string(),z.unknown()).parse(input);value.version=version;
    if(path==='package-lock.json'){
      const packages=z.record(z.string(),z.record(z.string(),z.unknown())).parse(value.packages);
      for(const name of['',...workspaces]){if(!packages[name])throw new ReleaseError('OFE_RELEASE_LOCK','A workspace is missing from the committed lockfile.');packages[name]!.version=version;}
      value.packages=packages;
    }
    return{path,before:before.toString('base64'),after:Buffer.from(JSON.stringify(value,null,2)+'\n').toString('base64'),mode:info.mode&0o777};
  }));
}
export async function restoreReleaseVersions(journal:ReleaseJournal){
  const errors:unknown[]=[];
  for(const file of journal.files)try{
    const path=join(journal.root,file.path);
    if(isAbsolute(file.path)||! /^(?:package(?:-lock)?\.json|(?:apps|packages)\/[A-Za-z0-9._-]+\/package\.json)$/.test(file.path)||file.path.split(/[\\/]/).includes('..')||await realpath(path)!==join(await realpath(journal.root),file.path))throw new ReleaseError('OFE_RELEASE_SCOPE','A recovery path escaped its recorded exact version surfaces.');
    const info=await lstat(path),current=await readFile(path);
    if(info.isSymbolicLink()||!info.isFile()||info.nlink!==1)throw new ReleaseError('OFE_RELEASE_ROLLBACK',`Version-file ownership changed: ${file.path}. Preserve it and the recovery journal.`);
    if(sha(current)===sha(Buffer.from(file.before,'base64')))continue;
    if(sha(current)!==sha(Buffer.from(file.after,'base64')))throw new ReleaseError('OFE_RELEASE_ROLLBACK',`Concurrent edits preserved in ${file.path}; original bytes remain in the private recovery journal.`);
    await atomic(path,Buffer.from(file.before,'base64'),file.mode);
  }catch(error){errors.push(error);}
  if(errors.length)throw new AggregateError(errors,'Some exact version-file restorations were blocked; no unrelated edits were overwritten.');
}
async function expectedVersionFiles(journal:ReleaseJournal){
  for(const file of journal.files)if(sha(await readFile(join(journal.root,file.path)))!==sha(Buffer.from(file.after,'base64')))throw new ReleaseError('OFE_RELEASE_CHANGED',`The exact staged version file changed: ${file.path}.`);
  if((await readSynchronizedVersions(journal.root)).version!==journal.version)throw new ReleaseError('OFE_RELEASE_VERSION','The built workspace versions do not match the chosen release.');
}
const pullSchema=z.object({number:z.number().int().positive(),html_url:z.url(),state:z.enum(['open','closed']),draft:z.boolean(),merged:z.boolean(),merge_commit_sha:shaSchema.nullable(),head:z.object({sha:shaSchema,ref:z.string()}),base:z.object({ref:z.string()})}).passthrough();
const checksSchema=z.array(z.object({name:z.string(),state:z.string(),bucket:z.string(),link:z.string()}).passthrough());
export function releaseCheckDecision(input:{checks:z.infer<typeof checksSchema>;required:string[];runs:number;statuses:{context:string;state:string}[]}){
  if(input.required.some(name=>!input.checks.some(check=>check.name===name&&check.bucket==='pass')&&!input.statuses.some(status=>status.context===name&&status.state==='success')))return'wait';
  if(input.checks.some(check=>!['pass','pending'].includes(check.bucket))||input.statuses.some(status=>!['success','pending'].includes(status.state)))return'blocked';
  if(input.checks.some(check=>check.bucket==='pending')||input.statuses.some(status=>status.state==='pending'))return'wait';
  if(input.checks.length||input.statuses.length)return'green';
  return input.runs===0&&input.required.length===0?'no-ci':'wait';
}
export function releasePullBody(template:string,version:string,commands:string[]){
  if(!template.includes('## Change')||!template.includes('## Verification'))throw new ReleaseError('OFE_RELEASE_TEMPLATE','Adapt the release renderer to the repository PR template; its sections were not discarded.');
  return template.replace('## Change',`## Change\n\nRelease version ${version}. Only the synchronized manifests/lockfile change. This explicitly invoked release PR may merge under the documented exact-head CI/no-CI policy.`).replace('## Verification',`## Verification\n\n${commands.map(command=>`- \`${command}\`: passed.`).join('\n')}\n\nLocal native artifacts were isolated-install verified. Production signing and publication are enforced separately by release CI.`);
}
export async function executeRelease(input:{root:string;version:string;prepare?:boolean;recover?:boolean;dryRun?:boolean},ops:ReleaseOperations){
  const root=await realpath(input.root),version=normalizeReleaseVersion(input.version),source=await captureBuildSource(root);
  const run=async(command:string,args:string[],options:Pick<ReleaseCommand,'display'|'allowFailure'>={})=>{
    ops.signal.throwIfAborted();const result=await ops.run({command,args,...options});
    if(result.code!==0&&!options.allowFailure)throw new ReleaseError('OFE_RELEASE_COMMAND',`${command} ${args.slice(0,3).join(' ')} failed (exit ${result.code}).${result.stderr?` ${result.stderr.slice(-1000)}`:''}`);
    return result;
  };
  const git=async(args:string[],options:Pick<ReleaseCommand,'display'|'allowFailure'>={})=>run('git',['--no-pager',...args],options);
  const identity=source.repository.split('/'),host=identity.shift()!,repository=identity.join('/');
  const api=async(path:string)=>JSON.parse((await run('gh',['api','--hostname',host,`repos/${repository}${path?`/${path}`:''}`])).stdout) as unknown;
  const tag=`v${version}`,stateDirectory=join(root,'.ofe-local','releases'),journalPath=join(stateDirectory,`${tag}.json`);
  if(input.dryRun){
    const files=input.recover?(await readReleaseJournal(journalPath))?.files.map(file=>file.path):(await readSynchronizedVersions(root)).files;
    ops.message(JSON.stringify({mode:input.recover?'exact local recovery':input.prepare?'local preparation':'full explicit release',version,tag,repository:source.repository,source:source.commit,dirty:source.dirty,versionFiles:files,baseline:'Published baseline and live protections are checked only on execution.',commands:input.recover?['restore only unchanged owned version bytes; never undo remote state']:['stage synchronized versions','npm ci --no-fund','npm audit --audit-level=low','npm run check','npm run test:clients','npm run package:built',...(input.prepare?[]:['push focused bump branch','create/resume ready release PR','watch exact-head checks or confirm no CI/no required checks','protected exact-head merge','tag the actual merged SHA','watch exact release workflow','verify all published artifact bytes'])],mutationsPerformed:false},null,2));return;
  }
  await mkdir(stateDirectory,{recursive:true,mode:0o700});
  const directoryInfo=await lstat(stateDirectory);
  if(directoryInfo.isSymbolicLink()||!directoryInfo.isDirectory()||process.platform!=='win32'&&(directoryInfo.uid!==process.getuid?.()||(directoryInfo.mode&0o077)!==0))throw new ReleaseError('OFE_RELEASE_STORAGE','Release attempts require their private owned real directory.');
  const lock=join(stateDirectory,'writer.lock');let handle;
  try{handle=await open(lock,'wx',0o600);}
  catch(error){
    if(!error||typeof error!=='object'||!('code'in error)||error.code!=='EEXIST')throw error;
    const info=await lstat(lock);
    if(info.isSymbolicLink()||!info.isFile()||info.size>8192)throw new ReleaseError('OFE_RELEASE_BUSY','An unverifiable release lock was preserved.');
    const owner=z.object({pid:z.number().int().positive(),id:z.uuid()}).strict().parse(JSON.parse(await readFile(lock,'utf8')));
    let dead=false;try{process.kill(owner.pid,0);}catch(error){dead=Boolean(error&&typeof error==='object'&&'code'in error&&error.code==='ESRCH');}
    if(!dead)throw new ReleaseError('OFE_RELEASE_BUSY','Another active/unverifiable release owns this checkout.');
    const after=await lstat(lock);if(after.ino!==info.ino||after.dev!==info.dev)throw new ReleaseError('OFE_RELEASE_BUSY','The release lock changed and was preserved.');
    await unlink(lock);handle=await open(lock,'wx',0o600);
  }
  const lockInfo=await handle.stat();
  let journal:ReleaseJournal|undefined,failure:{error:unknown}|undefined,resultError:unknown,successMessage:string|undefined;
  const perform=async()=>{
    await handle.writeFile(JSON.stringify({pid:process.pid,id:randomUUID()}));await handle.sync();
    journal=await readReleaseJournal(journalPath);
    if(journal&&(journal.root!==root||journal.version!==version||journal.repository!==source.repository))throw new ReleaseError('OFE_RELEASE_SCOPE','This recovery journal belongs to a different source/version/repository.');
    if(input.recover){
      if(!journal)throw new ReleaseError('OFE_RELEASE_RECOVERY','No exact release attempt exists to recover.');
      await restoreReleaseVersions(journal);journal.state='restored';await saveReleaseJournal(journalPath,journal);
      successMessage=`Restored only unchanged owned version files. Remote commits/tags/releases were not undone. Journal: ${journalPath}`;return;
    }
    const status=(await git(['status','--porcelain','--untracked-files=all'])).stdout.trimEnd();
    if(status){
      if(!journal)throw new ReleaseError('OFE_RELEASE_DIRTY','Commit or remove unrelated local changes before releasing. Nothing was stashed or reset.');
      const owned=new Set(journal.files.map(file=>file.path));
      for(const line of status.split('\n'))if(!owned.has(line.slice(3)))throw new ReleaseError('OFE_RELEASE_DIRTY','Unrelated local changes block release replay.');
      for(const file of journal.files){const bytes=sha(await readFile(join(root,file.path)));if(![sha(Buffer.from(file.before,'base64')),sha(Buffer.from(file.after,'base64'))].includes(bytes))throw new ReleaseError('OFE_RELEASE_DIRTY','Concurrent version edits block automatic replay; preserve the journal.');}
    }
    if(journal){
      const state=await Promise.all(journal.files.map(async file=>sha(await readFile(join(root,file.path)))===sha(Buffer.from(file.after,'base64'))?'after':'before'));
      if(state.includes('after')&&state.includes('before'))await restoreReleaseVersions(journal);
    }
    const versions=await readSynchronizedVersions(root);
    let policy:{default_branch:string;allow_squash_merge:boolean;allow_auto_merge:boolean}|undefined,required:string[]=[];
    if(!input.prepare){
      policy=z.object({default_branch:z.string(),allow_squash_merge:z.boolean(),allow_auto_merge:z.boolean()}).passthrough().parse(await api(''));
      const enabled=z.object({value:z.literal('1')}).passthrough().safeParse(await api('actions/variables/OFE_RELEASE_ENABLED'));
      const environment=z.object({protection_rules:z.array(z.object({type:z.string()}).passthrough()),deployment_branch_policy:z.unknown().nullable().optional()}).passthrough().parse(await api('environments/release'));
      const workflow=z.object({state:z.literal('active')}).passthrough().safeParse(await api('actions/workflows/release.yml'));
      if(!enabled.success||!workflow.success||!environment.protection_rules.length&&!environment.deployment_branch_policy)throw new ReleaseError('OFE_RELEASE_CONFIGURATION','Release CI must be deliberately enabled with an existing protected release environment before a bump can merge or tag. No settings were changed.');
      if(!policy.allow_squash_merge)throw new ReleaseError('OFE_RELEASE_STRATEGY','This repository does not permit the release script’s explicit squash strategy. No setting was changed.');
      const branch=z.object({protected:z.boolean()}).passthrough().parse(await api(`branches/${encodeURIComponent(policy.default_branch)}`));
      const rules=z.array(z.object({type:z.string(),parameters:z.record(z.string(),z.unknown()).optional()}).passthrough()).parse(await api(`rules/branches/${encodeURIComponent(policy.default_branch)}`));
      for(const rule of rules)if(rule.type==='required_status_checks')required.push(...z.array(z.object({context:z.string()})).parse(rule.parameters?.required_status_checks).map(check=>check.context));
      if(branch.protected){
        const protection=z.object({required_status_checks:z.object({contexts:z.array(z.string()),checks:z.array(z.object({context:z.string()})).optional()}).nullable().optional()}).passthrough().parse(await api(`branches/${encodeURIComponent(policy.default_branch)}/protection`));
        required.push(...(protection.required_status_checks?.contexts??[]),...(protection.required_status_checks?.checks?.map(check=>check.context)??[]));
      }
      required=Array.from(new Set(required));
      await git(['fetch','--no-tags','origin',`refs/heads/${policy.default_branch}:refs/remotes/origin/${policy.default_branch}`]);
      if(!journal&&(await git(['rev-parse',`refs/remotes/origin/${policy.default_branch}`])).stdout.trim()!==source.commit)throw new ReleaseError('OFE_RELEASE_BASE','The clean local default branch differs from its refreshed remote. Update it explicitly before releasing; no checkout reset was attempted.');
      const releases=z.array(z.array(z.object({tag_name:z.string(),draft:z.boolean()}).passthrough())).parse(JSON.parse((await run('gh',['api','--hostname',host,`repos/${repository}/releases?per_page=100`,'--paginate','--slurp'])).stdout)).flat();
      const baseline=publishedBaseline(releases,version);
      for(const warning of releaseVersionWarnings(baseline?.version,version))ops.message(`WARNING: ${warning}`);
      if(baseline&&compareAppVersions(version,baseline.version)===0&&!journal)throw new ReleaseError('OFE_RELEASE_IDENTITY','Equal-precedence published versions require their exact original attempt/source identity, not a new tag or replacement.');
      if(releases.some(value=>appVersionSchema.safeParse(value.tag_name.replace(/^v/,'')).data===version)&&!journal)throw new ReleaseError('OFE_RELEASE_IDENTITY','An existing published/draft release requires its recorded original source/run identity. It was not overwritten.');
    }
    if(!journal){
      if(!source.branch)throw new ReleaseError('OFE_RELEASE_BRANCH','A local release requires a named clean branch.');
      if(!input.prepare&&source.branch!==policy!.default_branch)throw new ReleaseError('OFE_RELEASE_BRANCH','Start a new full release from the clean default branch in a dedicated checkout, or resume its recorded bump branch.');
      if(!input.prepare&&versions.version===version)throw new ReleaseError('OFE_RELEASE_VERSION','Choose a forward version for a new bump PR; use --prepare to validate the current version without publishing.');
      journal={format:'open-field-engineer-release',schemaVersion:1,id:randomUUID(),version,tag,root,repository:source.repository,base:policy?.default_branch??source.branch,startingHead:source.commit,startingBranch:source.branch,state:'staging',files:await snapshotVersionFiles(root,version),verifiedCommands:[],updatedAt:new Date().toISOString()};
      await saveReleaseJournal(journalPath,journal);
    }
    const save=()=>saveReleaseJournal(journalPath,journal!);
    if(!journal.merge){
      if(!journal.branch&&!input.prepare){journal.branch=`release/${tag}`;await git(['switch','-c',journal.branch,`refs/remotes/origin/${journal.base}`]);await save();}
      if(journal.branch&&(await git(['branch','--show-current'])).stdout.trim()!==journal.branch)throw new ReleaseError('OFE_RELEASE_BRANCH','Resume from the exact recorded release branch; no unrelated checkout was switched.');
      const currentHead=(await git(['rev-parse','HEAD'])).stdout.trim();
      if(!journal.head&&currentHead!==journal.startingHead){
        const parent=(await git(['rev-parse','HEAD^'])).stdout.trim(),subject=(await git(['show','-s','--format=%s','HEAD'])).stdout.trim();
        const changed=(await git(['diff-tree','--no-commit-id','--name-only','-r','HEAD'])).stdout.trim().split('\n').filter(Boolean),owned=new Set(journal.files.map(file=>file.path));
        if(parent!==journal.startingHead||subject!==`release: ${version} [skip ci]`||changed.some(path=>!owned.has(path)))throw new ReleaseError('OFE_RELEASE_HEAD','An unrecorded commit differs from this exact version attempt. It was preserved.');
        for(const file of journal.files)if(sha(Buffer.from((await git(['show',`${currentHead}:${file.path}`])).stdout))!==sha(Buffer.from(file.after,'base64')))throw new ReleaseError('OFE_RELEASE_HEAD','The unrecorded candidate has different version bytes.');
        journal.head=shaSchema.parse(currentHead);journal.state='committed';await save();
      }
      await run('npm',['version',version,'--workspaces','--include-workspace-root','--no-git-tag-version','--ignore-scripts','--allow-same-version'],{display:'tee'});
      await expectedVersionFiles(journal);
      const stagedSource=await captureBuildSource(root);
      const reuse=Boolean(journal.head&&journal.validatedDigest===stagedSource.digest&&journal.packageManifest);
      if(journal.head&&(!reuse||stagedSource.commit!==journal.head))throw new ReleaseError('OFE_RELEASE_HEAD','The recorded committed source/validated package changed. Reconcile this attempt instead of evaluating or publishing a substitute head.');
      if(reuse){
        const prior=z.object({state:z.literal('complete'),build:z.object({version:appVersionSchema,digest:z.literal(stagedSource.digest)})}).passthrough().parse(JSON.parse(await readFile(journal.packageManifest!,'utf8')));
        if(prior.build.version!==version)throw new ReleaseError('OFE_RELEASE_PACKAGE','The exact locally validated package changed.');
        ops.message('Reusing the exact previously validated committed snapshot. No repeated local code evaluation after push; current remote checks still gate merging.');
      }
      for(const command of reuse?[]:[['ci','--no-fund'],['audit','--audit-level=low'],['run','check'],['run','test:clients'],['run','package:built']]){
        ops.message(`Running npm ${command.join(' ')}`);
        const output=await run('npm',command,{display:'tee'});
        const label=`npm ${command.join(' ')}`;if(!journal.verifiedCommands.includes(label))journal.verifiedCommands.push(label);
        if(command[1]==='package:built'){
          const manifest=/^OFE_PACKAGE_MANIFEST=(.+)$/m.exec(output.stdout)?.[1];
          if(!manifest||!isAbsolute(manifest))throw new ReleaseError('OFE_RELEASE_PACKAGE','Packaging did not return its exact owned complete manifest.');
          const canonical=await realpath(manifest),part=relative(join(root,'release'),canonical),info=await lstat(manifest);
          if(isAbsolute(part)||part==='..'||part.startsWith(`..${process.platform==='win32'?'\\':'/'}`)||info.isSymbolicLink()||!info.isFile()||info.nlink!==1||info.size>1_048_576)throw new ReleaseError('OFE_RELEASE_PACKAGE','The complete package manifest escaped its owned output or changed to an unsupported entry.');
          const packageState=z.object({state:z.literal('complete'),build:z.object({version:appVersionSchema}),artifacts:z.array(z.object({bytes:z.number().positive()})).min(1)}).passthrough().parse(JSON.parse(await readFile(canonical,'utf8')));
          if(packageState.build.version!==version)throw new ReleaseError('OFE_RELEASE_PACKAGE','The isolated package reports a different chosen version.');
          journal.packageManifest=canonical;
        }
        await save();
      }
      await expectedVersionFiles(journal);
      const validated=await captureBuildSource(root);
      if(validated.digest!==stagedSource.digest||validated.commit!==stagedSource.commit)throw new ReleaseError('OFE_RELEASE_CHANGED','Source/head changed during validation. No changed snapshot was committed or published.');
      const dirty=(await git(['status','--porcelain','--untracked-files=all'])).stdout.trimEnd(),owned=new Set(journal.files.map(file=>file.path));
      if(dirty&&dirty.split('\n').some(line=>!owned.has(line.slice(3))))throw new ReleaseError('OFE_RELEASE_CHANGED','An unrelated worktree/index change appeared during validation. It was preserved.');
      journal.validatedDigest=validated.digest;journal.state='prepared';await save();
      if(input.prepare){successMessage=`Prepared ${version}; version files and verified installer are retained. Nothing was committed, pushed, merged, tagged, published or installed. Manifest: ${journal.packageManifest}`;return;}
      if(!journal.head){
        await git(['add','--',...journal.files.map(file=>file.path)]);
        await git(['-c','commit.gpgsign=false','commit','--no-gpg-sign','-m',`release: ${version} [skip ci]`]);
        journal.head=shaSchema.parse((await git(['rev-parse','HEAD'])).stdout.trim());journal.state='committed';await save();
      }else if((await git(['rev-parse','HEAD'])).stdout.trim()!==journal.head)throw new ReleaseError('OFE_RELEASE_HEAD','The recorded bump head changed; preserve the original attempt and explicitly reconcile its review changes.');
      try{await git(['push','origin',`HEAD:refs/heads/${journal.branch}`],{display:'native'});}
      catch(error){
        const remote=(await git(['ls-remote','--heads','origin',`refs/heads/${journal.branch}`])).stdout.split(/\s/)[0];
        if(remote!==journal.head)throw new ReleaseError('OFE_RELEASE_PUSH','Push failed or remains ambiguous; the recorded remote branch was not replaced.',{cause:error});
      }
      journal.state='pushed';await save();
      if(!journal.pr){
        const existing=z.array(pullSchema).parse(await api(`pulls?state=all&head=${encodeURIComponent(`${repository.split('/')[0]}:${journal.branch}`)}&base=${encodeURIComponent(journal.base)}`));
        if(existing.length>1)throw new ReleaseError('OFE_RELEASE_PR','Multiple PR identities match this release branch. None was selected implicitly.');
        if(existing[0])journal.pr={number:existing[0].number,url:existing[0].html_url};
        else{
          const template=await readFile(join(root,'.github','PULL_REQUEST_TEMPLATE.md'),'utf8'),body=releasePullBody(template,version,journal.verifiedCommands);
          const output=await run('gh',['pr','create','--repo',`${host}/${repository}`,'--base',journal.base,'--head',journal.branch!,'--title',`release: ${version}`,'--body',body]);
          const url=z.url().parse(output.stdout.trim()),number=Number(new URL(url).pathname.split('/').at(-1));
          journal.pr={url,number:z.number().int().positive().parse(number)};
        }
        journal.state='pr';await save();
      }
      let pr=pullSchema.parse(await api(`pulls/${journal.pr.number}`));
      if(pr.head.sha!==journal.head||pr.base.ref!==journal.base)throw new ReleaseError('OFE_RELEASE_HEAD','The live release PR no longer has the exact validated head/base.');
      if(!pr.merged){
        if(pr.state!=='open'||pr.draft)throw new ReleaseError('OFE_RELEASE_PR','The release PR is closed or was deliberately returned to draft. No readiness/merge override was attempted.');
        let decision:'wait'|'blocked'|'green'|'no-ci';
        const discoveryDeadline=ops.now()+60_000;
        do{
          const listed=await run('gh',['pr','checks',pr.html_url,'--repo',`${host}/${repository}`,'--json','name,state,bucket,link'],{allowFailure:true});
          if(![0,8].includes(listed.code)&&!(listed.code===1&&(listed.stdout.trim().startsWith('[')||listed.stderr.includes('no checks reported'))))throw new ReleaseError('OFE_RELEASE_CHECKS','Check discovery failed; unknown is not no CI.');
          const checks=checksSchema.parse(listed.stdout?JSON.parse(listed.stdout):[]);
          const runs=z.object({total_count:z.number().int().nonnegative()}).passthrough().parse(await api(`actions/runs?head_sha=${journal.head}&per_page=1`));
          const statuses=z.object({statuses:z.array(z.object({context:z.string(),state:z.string()}).passthrough())}).passthrough().parse(await api(`commits/${journal.head}/status`));
          decision=releaseCheckDecision({checks,required,runs:runs.total_count,statuses:statuses.statuses});
          if(decision==='blocked'){
            await run('gh',['pr','checks',pr.html_url,'--repo',`${host}/${repository}`,'--watch','--fail-fast','--interval','10'],{display:'native',allowFailure:true});
            throw new ReleaseError('OFE_RELEASE_CHECKS',`A check failed, was cancelled or unexpectedly skipped. ${checks.filter(check=>!['pass','pending'].includes(check.bucket)).map(check=>`${check.name}: ${check.link}`).join('; ')} No merge was requested.`);
          }
          if(decision==='green'||decision==='wait'&&checks.length){
            await run('gh',['pr','checks',pr.html_url,'--repo',`${host}/${repository}`,'--watch','--fail-fast','--interval','10'],{display:'native'});
            const final=await run('gh',['pr','checks',pr.html_url,'--repo',`${host}/${repository}`,'--json','name,state,bucket,link']);
            const refreshed=z.object({statuses:z.array(z.object({context:z.string(),state:z.string()}).passthrough())}).passthrough().parse(await api(`commits/${journal.head}/status`));
            decision=releaseCheckDecision({checks:checksSchema.parse(JSON.parse(final.stdout)),required,runs:runs.total_count,statuses:refreshed.statuses});
          }
          if(decision==='green')break;
          if(ops.now()>=discoveryDeadline)break;
          await ops.wait(10_000);
        }while(ops.now()<discoveryDeadline);
        if(decision!=='green'&&decision!=='no-ci')throw new ReleaseError('OFE_RELEASE_CHECKS','Required/current-head checks did not become available and green. Missing required checks block release.');
        if(decision==='no-ci')ops.message('No CI runs/checks/statuses exist for this exact head and no checks are required. Using the explicitly approved no-CI release policy, without changing protections.');
        pr=pullSchema.parse(await api(`pulls/${journal.pr.number}`));if(pr.head.sha!==journal.head||pr.draft||pr.state!=='open')throw new ReleaseError('OFE_RELEASE_HEAD','The PR changed after CI discovery/watch; no merge was requested.');
        const review=z.object({reviewDecision:z.string().nullable(),mergeStateStatus:z.string()}).parse(JSON.parse((await run('gh',['pr','view',pr.html_url,'--repo',`${host}/${repository}`,'--json','reviewDecision,mergeStateStatus'])).stdout));
        if(['REVIEW_REQUIRED','CHANGES_REQUESTED'].includes(review.reviewDecision??'')||!['CLEAN','HAS_HOOKS'].includes(review.mergeStateStatus))throw new ReleaseError('OFE_RELEASE_PROTECTION','Required reviews, conflicts, hooks or merge-queue state block merging. No admin bypass was attempted.');
        await run('gh',['pr','merge',pr.html_url,'--repo',`${host}/${repository}`,'--squash','--match-head-commit',journal.head,'--subject',`release: ${version} [skip ci]`,'--body',''],{display:'native'});
        const deadline=ops.now()+1_800_000;
        do{pr=pullSchema.parse(await api(`pulls/${journal.pr.number}`));if(pr.merged)break;if(ops.now()>=deadline)throw new ReleaseError('OFE_RELEASE_MERGE','The protected merge/queue has not completed. Resume this PR; no tag was created.');await ops.wait(10_000);}while(!pr.merged);
      }
      if(!pr.merge_commit_sha)throw new ReleaseError('OFE_RELEASE_MERGE','GitHub did not confirm the actual merged commit. No tag was created.');
      journal.merge=pr.merge_commit_sha;journal.state='merged';await save();
    }
    await git(['fetch','--no-tags','origin',`refs/heads/${journal.base}:refs/remotes/origin/${journal.base}`]);
    await git(['merge-base','--is-ancestor',journal.merge!,`refs/remotes/origin/${journal.base}`]);
    for(const file of journal.files){
      const merged=JSON.parse((await git(['show',`${journal.merge}:${file.path}`])).stdout) as {version?:string};
      if(merged.version!==version)throw new ReleaseError('OFE_RELEASE_MERGE','The actual merged source does not carry the chosen synchronized versions.');
    }
    const remoteTags=(await git(['ls-remote','--tags','origin',`refs/tags/${tag}`,`refs/tags/${tag}^{}`,`refs/tags/${version}`,`refs/tags/${version}^{}`])).stdout.trim();
    if(remoteTags){
      const entries=remoteTags.split('\n').map(line=>line.split(/\s+/)),peeled=entries.find(value=>value[1]===`refs/tags/${tag}^{}`)?.[0]??entries.find(value=>value[1]===`refs/tags/${tag}`)?.[0];
      if(peeled!==journal.merge||entries.some(value=>value[1]===`refs/tags/${version}`))throw new ReleaseError('OFE_RELEASE_TAG','An existing tag has a different/ambiguous immutable identity. It was never forced or replaced.');
    }else{
      const local=await git(['rev-parse','--verify',`refs/tags/${tag}^{}`],{allowFailure:true});
      if(local.code===0&&local.stdout.trim()!==journal.merge)throw new ReleaseError('OFE_RELEASE_TAG','An unpublished local tag names another candidate; explicit recovery is required.');
      if(local.code!==0)await git(['-c','tag.gpgSign=false','tag','-a',tag,journal.merge!,'-m',`Release ${version}`]);
      try{await git(['push','origin',`refs/tags/${tag}`],{display:'native'});}
      catch(error){const observed=(await git(['ls-remote','--tags','origin',`refs/tags/${tag}^{}`])).stdout.split(/\s/)[0];if(observed!==journal.merge)throw new ReleaseError('OFE_RELEASE_TAG','Tag push is failed/ambiguous; remote state was preserved.',{cause:error});}
    }
    journal.state='tagged';await save();
    const discover=async()=>z.array(z.object({databaseId:z.number().int().positive(),headSha:shaSchema,headBranch:z.string(),event:z.string(),displayTitle:z.string()}).passthrough()).parse(JSON.parse((await run('gh',['run','list','--repo',`${host}/${repository}`,'--workflow','release.yml','--commit',journal!.merge!,'--limit','30','--json','databaseId,headSha,headBranch,event,displayTitle'])).stdout)).filter(value=>value.headSha===journal!.merge&&value.headBranch===tag&&value.displayTitle.endsWith('/ publish=true'));
    let runs=await discover();
    if(!runs.length){await run('gh',['workflow','run','release.yml','--repo',`${host}/${repository}`,'--ref',tag,'-f',`version=${version}`,'-f',`expected_sha=${journal.merge}`,'-f','publish=true']);const deadline=ops.now()+120_000;do{runs=await discover();if(runs.length)break;if(ops.now()>=deadline)throw new ReleaseError('OFE_RELEASE_RUN','No exact tag/source release workflow appeared. No release success was claimed.');await ops.wait(10_000);}while(!runs.length);}
    if(runs.length!==1)throw new ReleaseError('OFE_RELEASE_RUN','Multiple release runs match this tag/source; reconcile the publisher before retrying.');
    journal.runId=runs[0]!.databaseId;await save();
    try{await run('gh',['run','watch',String(journal.runId),'--repo',`${host}/${repository}`,'--exit-status','--interval','10'],{display:'native'});}
    catch(error){const details=await run('gh',['run','view',String(journal.runId),'--repo',`${host}/${repository}`,'--log-failed'],{display:'native',allowFailure:true});throw new ReleaseError('OFE_RELEASE_RUN',`Release CI failed. Inspect https://${host}/${repository}/actions/runs/${journal.runId}.${details.code?' Failed-job logs were inaccessible.':''}`,{cause:error});}
    const jobs=z.object({conclusion:z.string(),jobs:z.array(z.object({conclusion:z.string()}))}).parse(JSON.parse((await run('gh',['run','view',String(journal.runId),'--repo',`${host}/${repository}`,'--json','conclusion,jobs'])).stdout));
    if(jobs.conclusion!=='success'||jobs.jobs.some(job=>job.conclusion!=='success'))throw new ReleaseError('OFE_RELEASE_RUN','Cancelled, failed or skipped publishing jobs cannot prove publication.');
    await run('node',['--import','tsx','scripts/release-ci.ts','verify-publication','--version',version,'--sha',journal.merge!,'--tag',tag],{display:'tee'});
    journal.state='published';await save();
    for(const file of journal.files){
      const current=await readFile(join(root,file.path)),before=Buffer.from(file.before,'base64'),after=Buffer.from(file.after,'base64');
      if(sha(current)!==sha(before)&&sha(current)!==sha(after))throw new ReleaseError('OFE_RELEASE_CHANGED','Publication is verified, but a concurrent local version edit was preserved. Reconcile only the local journal; never republish/replace assets.');
      if(sha(current)!==sha(after))await atomic(join(root,file.path),after,file.mode);
    }
    successMessage=`Published and verified ${tag} from merged source ${journal.merge}. Installer manifest: ${journal.packageManifest}`;
  };
  try{await perform();}
  catch(error){
    failure={error};
    if(journal&&journal.state!=='published'){
      const rollbackErrors:unknown[]=[];
      if(!journal.head)try{
        const head=await ops.run({command:'git',args:['--no-pager','rev-parse','HEAD'],cleanup:true});
        if(head.code!==0)throw new ReleaseError('OFE_RELEASE_INDEX','Could not inspect the index owner during rollback.');
        if(head.stdout.trim()===journal.startingHead)for(const file of journal.files){
          const base=await ops.run({command:'git',args:['--no-pager','show',`${journal.startingHead}:${file.path}`],cleanup:true}),indexed=await ops.run({command:'git',args:['--no-pager','show',`:${file.path}`],cleanup:true});
          if(base.code!==0||indexed.code!==0)throw new ReleaseError('OFE_RELEASE_INDEX','Owned index identity could not be read; it was preserved.');
          if(sha(Buffer.from(indexed.stdout))===sha(Buffer.from(base.stdout)))continue;
          if(sha(Buffer.from(indexed.stdout))!==sha(Buffer.from(file.after,'base64')))throw new ReleaseError('OFE_RELEASE_INDEX','A concurrent index edit was preserved; inspect the original journal.');
          const restored=await ops.run({command:'git',args:['--no-pager','restore','--staged',`--source=${journal.startingHead}`,'--',file.path],cleanup:true});
          if(restored.code!==0)throw new ReleaseError('OFE_RELEASE_INDEX','Exact owned index restoration failed.');
        }
      }catch(indexError){rollbackErrors.push(indexError);}
      try{await restoreReleaseVersions(journal);journal.state='failed';await saveReleaseJournal(journalPath,journal);}
      catch(rollbackError){rollbackErrors.push(rollbackError);}
      if(rollbackErrors.length)failure={error:new AggregateError([error,...rollbackErrors],`Release failed and exact local restoration is incomplete. Preserve ${journalPath}.`,{cause:error})};
    }
  }finally{
    try{await handle.close();const current=await lstat(lock);if(current.ino!==lockInfo.ino||current.dev!==lockInfo.dev)resultError=new ReleaseError('OFE_RELEASE_LOCK','The release lock changed; its replacement was preserved.');else await unlink(lock);}
    catch(error){resultError=error;}
  }
  if(failure&&resultError)throw new AggregateError([failure.error,resultError],'Release and lock cleanup failed.',{cause:failure.error});
  if(failure)throw failure.error;if(resultError)throw resultError;
  if(successMessage)ops.message(successMessage);
}
