import {execFileSync,spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {readFile,lstat} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {z} from 'zod';
import {captureBuildSource,withPackagingLease} from './lib/build-provenance.ts';
import {cleanGeneratedInstallers} from './lib/installer-cleanup.ts';

const root=fileURLToPath(new URL('../',import.meta.url)),args=process.argv.slice(2);
if(args.includes('--help')){console.log('Usage: npm run installers:clean -- [--apply] [--owner-status <private observed-status.json>] [--preserve <requested installer>]\nScopes only this checkout release/builds. Default previews. Refreshes the actual default branch, never advances a branch. Without fresh real inactive-owner evidence, preserves installers. Repeat --preserve for requested/sole deliverables. Never scans other checkouts, downloads, mounted images or installed apps. See docs/distribution.md.');process.exit(0);}
let statusPath;const preserve=new Set<string>();
for(let index=0;index<args.length;index++){if(args[index]==='--apply')continue;if(args[index]==='--owner-status'&&args[index+1]){statusPath=resolve(args[++index]!);continue;}if(args[index]==='--preserve'&&args[index+1]){preserve.add(resolve(args[++index]!));continue;}throw new Error('Unknown installer cleanup argument. Use --help.');}
const statusSchema=z.object({observedAt:z.iso.datetime(),worktree:z.string(),head:z.string().regex(/^[a-f0-9]{40}$/),active:z.boolean()}).strict();
let status:z.infer<typeof statusSchema>|undefined;
if(statusPath){const info=await lstat(statusPath);if(!info.isFile()||info.isSymbolicLink()||info.size>16384||process.platform!=='win32'&&(info.mode&0o077)!==0)throw new Error('Owner evidence must be a bounded private regular observed-status file.');status=statusSchema.parse(JSON.parse(await readFile(statusPath,'utf8')));}
const git=(args:string[])=>execFileSync('git',['--no-pager',...args],{cwd:root,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
const source=await captureBuildSource(root),parts=source.repository.split('/'),host=parts.shift()!,repository=parts.join('/');
const project=z.object({default_branch:z.string()}).passthrough().parse(JSON.parse(execFileSync('gh',['api','--hostname',host,`repos/${repository}`],{encoding:'utf8'})));
let baseline:string|undefined;
try{git(['fetch','--no-tags','origin',`refs/heads/${project.default_branch}:refs/remotes/origin/${project.default_branch}`]);baseline=git(['rev-parse',`refs/remotes/origin/${project.default_branch}`]);}
catch{console.error('[OFE_INSTALLER_BASELINE] Default-branch refresh failed. Every installer remains protected; stale refs do not authorize cleanup.');}
const scope=join(root,'release','builds');
try{await lstat(scope);}catch(error){if(error&&typeof error==='object'&&'code'in error&&error.code==='ENOENT'){console.log('No known local generated installers. Nothing was deleted.');process.exit(0);}throw error;}
await withPackagingLease(root,async()=>{
  const results=await cleanGeneratedInstallers(scope,{
    facts:async artifact=>{
      const current=await captureBuildSource(root),known=artifact.owner.worktree===current.worktree&&artifact.owner.branch===current.branch&&artifact.build.repository===current.repository;
      const observed=Boolean(status&&!status.active&&status.worktree===current.worktree&&status.head===current.commit&&Date.now()-Date.parse(status.observedAt)>=0&&Date.now()-Date.parse(status.observedAt)<30_000);
      let ahead=-1,contained=false;
      if(baseline&&known){
        const counts=git(['rev-list','--left-right','--count',`${baseline}...${current.commit}`]).split(/\s+/).map(Number);ahead=counts[1]??-1;
        const ancestry=spawnSync('git',['merge-base','--is-ancestor',artifact.build.commit,baseline],{cwd:root,encoding:'utf8'});if(ancestry.error||![0,1].includes(ancestry.status??-1))throw new Error('Artifact ancestry could not be established.');contained=ancestry.status===0;
      }
      return{fresh:Boolean(baseline),known,clean:!current.dirty,inactive:observed,ahead,sourceContained:contained,exclusive:true};
    },
    inUse:async file=>{
      if(process.platform==='win32')return true;
      const open=spawnSync('lsof',['-F','p','--',file],{encoding:'utf8'});
      if(open.error||![0,1].includes(open.status??-1)||open.stderr.trim())return true;
      if(open.stdout.trim())return true;
      if(process.platform==='darwin'){
        const plist=execFileSync('/usr/bin/hdiutil',['info','-plist'],{maxBuffer:4_194_304});
        const info=JSON.parse(execFileSync('/usr/bin/plutil',['-convert','json','-o','-','-'],{input:plist,encoding:'utf8'})) as {images?:{'image-path'?:string}[]};
        if(!Array.isArray(info.images))throw new Error('Mounted image state is unverifiable.');
        return info.images.some(image=>image['image-path']&&resolve(image['image-path'])===resolve(file));
      }return false;
    },
  },{apply:args.includes('--apply'),preserve});
  console.log(JSON.stringify(results,null,2));if(results.some(value=>value.state==='failed'))process.exitCode=1;
});
