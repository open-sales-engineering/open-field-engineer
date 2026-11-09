import {afterEach,beforeEach,describe,expect,it} from 'vitest';
import {mkdtemp,mkdir,readFile,writeFile,rm,lstat,realpath} from 'node:fs/promises';
import {execFileSync,spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {normalizeReleaseVersion,releaseVersionWarnings,publishedBaseline,releaseCheckDecision,executeRelease,readReleaseJournal,saveReleaseJournal,snapshotVersionFiles,restoreReleaseVersions,type ReleaseCommand,type ReleaseOperations,type ReleaseJournal} from '../../scripts/lib/release';
import {captureBuildSource} from '../../scripts/lib/build-provenance';

describe('release version identity and intentional gap warnings',()=>{
  it.each(['v1.0.0','2.1.3','0.0.3-alpha','0.1.0-beta','v1.2.4-rc','1.2.4-rc.2+build.007'])('preserves strict SemVer %s',value=>expect(normalizeReleaseVersion(value)).toBe(value.replace(/^v/,'')));
  it.each(['1.0','01.0.0','1.0.0-rc.01','1.0.0-alpha_2','1.0.0+',' 1.0.0','V1.0.0','1.0.0-','1.0.0-α'])('rejects invalid version %s',value=>expect(()=>normalizeReleaseVersion(value)).toThrow());
  it.each([['0.1.0','0.3.0',1],['0.1.0','1.0.0',0],['0.1.9','0.2.0',0],['1.0.0','1.0.3',1],['1.0.0-rc.1','1.0.0-rc.3',1],['1.0.0-beta.1','1.0.0-rc.3',0]])('warns precisely for %s to %s', (before,after,count)=>expect(releaseVersionWarnings(before,after)).toHaveLength(count));
  it('distinguishes confirmed first release, maintenance lines, drafts and unknown baselines',()=>{
    expect(publishedBaseline([],'0.2.0')).toBeUndefined();
    expect(publishedBaseline([{tag_name:'v2.0.0',draft:false},{tag_name:'v1.4.0',draft:false},{tag_name:'v1.5.0',draft:true}],'1.4.1')?.version).toBe('1.4.0');
    expect(()=>publishedBaseline([{tag_name:'unversioned',draft:false}],'1.0.0')).toThrow(/baseline/);
    expect(()=>releaseVersionWarnings('2.0.0','1.0.0')).toThrow();
  });
  it('permits no-CI only with authoritative empty checks, runs, statuses and requirements',()=>{
    const empty={checks:[],required:[],runs:0,statuses:[]};
    expect(releaseCheckDecision(empty)).toBe('no-ci');
    expect(releaseCheckDecision({...empty,required:['Required CI']})).toBe('wait');
    expect(releaseCheckDecision({...empty,runs:1})).toBe('wait');
    expect(releaseCheckDecision({...empty,checks:[{name:'CI',state:'SKIPPED',bucket:'skipping',link:'https://example.test/job'}]})).toBe('blocked');
  });
});

describe('real version transactions with mocked GitHub publication',()=>{
  let root:string,start:string,commands:ReleaseCommand[],clock:number,merged:string|undefined,prHead:string|undefined,prReads:number,dispatched:boolean,controller:AbortController;
  const git=(args:string[])=>execFileSync('git',['--no-pager',...args],{cwd:root,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
  beforeEach(async()=>{
    root=await realpath(await mkdtemp(join(tmpdir(),'ofe-release-policy-')));commands=[];clock=0;merged=undefined;prHead=undefined;prReads=0;dispatched=false;controller=new AbortController();
    await mkdir(join(root,'apps','desktop'),{recursive:true});await mkdir(join(root,'packages','contracts'),{recursive:true});await mkdir(join(root,'.github'));
    const json=(value:unknown)=>JSON.stringify(value,null,2)+'\n';
    await writeFile(join(root,'.gitignore'),'.ofe-local/\nrelease/\nnode_modules/\n');
    await writeFile(join(root,'package.json'),json({name:'synthetic-release-root',private:true,type:'module',version:'0.2.0',workspaces:['apps/*','packages/*']}));
    await writeFile(join(root,'apps','desktop','package.json'),json({name:'@synthetic/desktop',version:'0.2.0',private:true}));
    await writeFile(join(root,'packages','contracts','package.json'),json({name:'@synthetic/contracts',version:'0.2.0',private:true}));
    execFileSync('npm',['install','--package-lock-only','--ignore-scripts','--offline','--no-audit','--no-fund'],{cwd:root,stdio:['ignore','pipe','pipe']});
    await writeFile(join(root,'.github','PULL_REQUEST_TEMPLATE.md'),'## Change\n\n<!-- preserved synthetic template -->\n\n## Verification\n\n- [ ] Existing synthetic checklist.\n');
    git(['init','-q','-b','main']);git(['config','user.name','Synthetic Release Fixture']);git(['config','user.email','release-fixture@example.test']);git(['add','.']);git(['-c','commit.gpgsign=false','commit','--no-gpg-sign','-qm','Synthetic initial source']);start=git(['rev-parse','HEAD']);git(['remote','add','origin','git@github.example.test:fictional/release-fixture.git']);git(['update-ref','refs/remotes/origin/main',start]);
  });
  afterEach(async()=>{await rm(root,{recursive:true,force:true});});
  const ok=(value:unknown='')=>({code:0,stdout:typeof value==='string'?value:JSON.stringify(value),stderr:''});
  function operations(options:{checks?:'green'|'failed'|'none'|'missing';failStep?:string;wrongPackage?:boolean;concurrent?:boolean;changedHead?:boolean;skipPublish?:boolean;noRun?:boolean;interrupt?:boolean;failCommit?:boolean;missingAsset?:boolean}={}):ReleaseOperations{
    const checks=options.checks??'none',check={name:'Required CI',state:checks==='failed'?'FAILURE':'SUCCESS',bucket:checks==='failed'?'fail':'pass',link:'https://github.example.test/fictional/release-fixture/actions/runs/99'};
    return{signal:controller.signal,now:()=>clock,wait:async ms=>{clock+=ms;},message:()=>{},run:async command=>{
      commands.push(command);const args=command.args;
      if(command.command==='npm'){
        if(args[0]==='version'){execFileSync('npm',args,{cwd:root,stdio:['ignore','pipe','pipe']});return ok();}
        if(args.join(' ')===options.failStep){
          if(options.concurrent)await writeFile(join(root,'package.json'),JSON.stringify({name:'synthetic-release-root',version:'9.9.9',externalEdit:true})+'\n');
          return{code:7,stdout:'',stderr:'Synthetic original failure.'};
        }
        if(args[1]==='package:built'){
          const path=join(root,'release','fixture','manifest.json');await mkdir(join(root,'release','fixture'),{recursive:true});
          await writeFile(path,JSON.stringify({state:'complete',build:{version:options.wrongPackage?'9.0.0':'0.3.0',digest:(await captureBuildSource(root)).digest},artifacts:[{bytes:42}]}));return ok(`OFE_PACKAGE_MANIFEST=${path}\n`);
        }return ok();
      }
      if(command.command==='git'){
        const values=args.slice(1);
        if(values[0]==='fetch'||values[0]==='push')return ok();
        if(values[0]==='ls-remote')return ok();
        if(options.failCommit&&values.includes('commit'))return{code:9,stdout:'',stderr:'Synthetic commit-hook failure.'};
        const result=spawnSync('git',['--no-pager',...values],{cwd:root,encoding:'utf8',stdio:['ignore','pipe','pipe']});
        if(result.error)throw result.error;
        return{code:result.status??1,stdout:result.stdout,stderr:result.stderr};
      }
      if(command.command==='gh'){
        if(args[0]==='api'){
          const path=args[3]!;
          if(path.endsWith('/fictional/release-fixture'))return ok({default_branch:'main',allow_squash_merge:true,allow_auto_merge:false});
          if(path.endsWith('/actions/variables/OFE_RELEASE_ENABLED'))return ok({value:'1'});
          if(path.endsWith('/environments/release'))return ok({protection_rules:[{type:'required_reviewers'}],deployment_branch_policy:null});
          if(path.endsWith('/actions/workflows/release.yml'))return ok({state:'active'});
          if(path.endsWith('/rules/branches/main'))return ok(checks==='missing'?[{type:'required_status_checks',parameters:{required_status_checks:[{context:'Required CI'}]}}]:[]);
          if(path.endsWith('/branches/main'))return ok({protected:false});
          if(path.includes('/releases?'))return ok([[]]);
          if(path.includes('/pulls?'))return ok([]);
          if(path.includes('/pulls/7')){
            prReads++;const head=options.changedHead&&prReads>1?'f'.repeat(40):prHead!;
            return ok({number:7,html_url:'https://github.example.test/fictional/release-fixture/pull/7',state:merged?'closed':'open',draft:false,merged:Boolean(merged),merge_commit_sha:merged??null,head:{sha:head,ref:'release/v0.3.0'},base:{ref:'main'}});
          }
          if(path.includes('/actions/runs?'))return ok({total_count:checks==='green'||checks==='failed'?1:0});
          if(path.includes('/status'))return ok({statuses:[]});
          throw new Error(`Unexpected synthetic API: ${path}`);
        }
        if(args[0]==='pr'&&args[1]==='create'){prHead=git(['rev-parse','HEAD']);return ok('https://github.example.test/fictional/release-fixture/pull/7\n');}
        if(args[0]==='pr'&&args[1]==='checks'){
          if(args.includes('--watch')){if(options.interrupt){controller.abort(new Error('Synthetic interrupted watcher'));throw controller.signal.reason;}return{...ok(),code:checks==='failed'?1:0};}
          return checks==='green'||checks==='failed'?{...ok([check]),code:checks==='failed'?1:0}:{code:1,stdout:'',stderr:'no checks reported'};
        }
        if(args[0]==='pr'&&args[1]==='view')return ok({reviewDecision:null,mergeStateStatus:'CLEAN'});
        if(args[0]==='pr'&&args[1]==='merge'){
          const tree=git(['rev-parse',`${prHead}^{tree}`]);
          merged=execFileSync('git',['commit-tree',tree,'-p',start],{cwd:root,encoding:'utf8',input:'Synthetic actual protected squash merge\n'}).trim();git(['update-ref','refs/remotes/origin/main',merged]);return ok();
        }
        if(args[0]==='run'&&args[1]==='list')return ok(options.noRun&&!dispatched?[]:options.noRun?[]:[{databaseId:99,headSha:merged,headBranch:'v0.3.0',event:'workflow_dispatch',displayTitle:'Release v0.3.0 / publish=true'}]);
        if(args[0]==='workflow'){dispatched=true;return ok();}
        if(args[0]==='run'&&args[1]==='watch')return ok();
        if(args[0]==='run'&&args[1]==='view')return ok({conclusion:'success',jobs:[{conclusion:options.skipPublish?'skipped':'success'}]});
      }
      if(command.command==='node')return options.missingAsset?{code:3,stdout:'',stderr:'Synthetic final published asset is missing.'}:ok();
      throw new Error(`Unexpected synthetic command: ${command.command} ${args.join(' ')}`);
    }};
  }
  const originals=async()=>Object.fromEntries(await Promise.all(['package.json','apps/desktop/package.json','packages/contracts/package.json','package-lock.json'].map(async path=>[path,await readFile(join(root,path),'utf8')])) );
  it('previews without versions, lock, commits, CI or remote mutations',async()=>{
    const before=await originals();await executeRelease({root,version:'v0.3.0',dryRun:true},operations());
    expect(commands).toEqual([]);expect(await originals()).toEqual(before);await expect(lstat(join(root,'.ofe-local'))).rejects.toMatchObject({code:'ENOENT'});
  });
  it('stages the real npm workspace/lockfile version before validation and retains a successful local package only',async()=>{
    await executeRelease({root,version:'0.3.0',prepare:true},operations());
    expect(JSON.parse(await readFile(join(root,'package.json'),'utf8')).version).toBe('0.3.0');
    expect(git(['rev-parse','HEAD'])).toBe(start);expect(commands.some(value=>value.command==='gh')).toBe(false);
    const journal=await readReleaseJournal(join(root,'.ofe-local','releases','v0.3.0.json'));expect(journal?.state).toBe('prepared');expect(journal?.packageManifest).toContain('manifest.json');
    await expect(lstat(join(root,'.ofe-local','releases','writer.lock'))).rejects.toMatchObject({code:'ENOENT'});
  });
  it('restores exact original bytes after failure and safely replays the same version after fixing validation',async()=>{
    const before=await originals();
    await expect(executeRelease({root,version:'0.3.0',prepare:true},operations({failStep:'run check'}))).rejects.toThrow('exit 7');
    expect(await originals()).toEqual(before);
    await executeRelease({root,version:'0.3.0',prepare:true},operations());expect(JSON.parse(await readFile(join(root,'package.json'),'utf8')).version).toBe('0.3.0');
  });
  it('preserves concurrent version edits and the original failure while restoring independent unchanged files',async()=>{
    const before=await originals();
    await expect(executeRelease({root,version:'0.3.0',prepare:true},operations({failStep:'run check',concurrent:true}))).rejects.toThrow(/restoration is incomplete/);
    expect(JSON.parse(await readFile(join(root,'package.json'),'utf8')).externalEdit).toBe(true);
    expect(await readFile(join(root,'package-lock.json'),'utf8')).toBe(before['package-lock.json']);
  });
  it('rejects a package with the wrong actual chosen version and restores inputs',async()=>{
    const before=await originals();await expect(executeRelease({root,version:'0.3.0',prepare:true},operations({wrongPackage:true}))).rejects.toThrow(/different chosen version/);expect(await originals()).toEqual(before);
  });
  it.each(['green','none']as const)('merges under the explicit %s policy and tags the actual merge SHA, never the PR head',async checks=>{
    await executeRelease({root,version:'v0.3.0'},operations({checks}));
    expect(merged).toBeDefined();expect(merged).not.toBe(prHead);expect(git(['rev-parse','v0.3.0^{}'])).toBe(merged);
    const commit=commands.find(value=>value.command==='git'&&value.args.includes('commit'));
    expect(commit?.args).toContain('--no-gpg-sign');expect(commit?.args).toContain('release: 0.3.0 [skip ci]');
    const merge=commands.find(value=>value.command==='gh'&&value.args[1]==='merge');expect(merge?.args).toContain('--match-head-commit');expect(merge?.args).not.toContain('--admin');
    if(checks==='green')expect(commands.some(value=>value.command==='gh'&&value.args.includes('--watch')&&value.args.at(-1)==='10'&&value.display==='native')).toBe(true);
    expect(commands.some(value=>value.command==='gh'&&value.args[1]==='watch'&&value.args.includes('--exit-status'))).toBe(true);
  });
  it.each([
    {options:{checks:'failed' as const},error:/check failed, was cancelled/},
    {options:{checks:'missing' as const},error:/Required\/current-head checks/},
    {options:{checks:'green' as const,changedHead:true},error:/PR changed after CI/},
    {options:{checks:'green' as const,interrupt:true},error:/Synthetic interrupted watcher/},
  ])('blocks merge for failed/missing/changed/interrupted validation: %j',async({options,error})=>{
    await expect(executeRelease({root,version:'0.3.0'},operations(options))).rejects.toThrow(error);
    expect(commands.some(value=>value.command==='gh'&&value.args[1]==='merge')).toBe(false);expect(git(['tag','--list'])).toBe('');
  });
  it('does not equate green CI with a skipped publisher or claim success without an exact release run',async()=>{
    await expect(executeRelease({root,version:'0.3.0'},operations({skipPublish:true}))).rejects.toThrow(/skipped publishing/);
    expect((await readReleaseJournal(join(root,'.ofe-local','releases','v0.3.0.json')))?.state).toBe('failed');
  });
  it('restores only its own staged index after a failed commit hook',async()=>{
    const before=await originals();await expect(executeRelease({root,version:'0.3.0'},operations({failCommit:true}))).rejects.toThrow('exit 9');
    expect(await originals()).toEqual(before);expect(git(['diff','--cached','--name-only'])).toBe('');
  });
  it('resumes one open PR and reuses the unchanged validated head without duplicate commits or local evaluation',async()=>{
    await expect(executeRelease({root,version:'0.3.0'},operations({checks:'failed'}))).rejects.toThrow(/check failed/);
    await executeRelease({root,version:'0.3.0'},operations({checks:'green'}));
    expect(commands.filter(value=>value.command==='npm'&&value.args.join(' ')==='run check')).toHaveLength(1);
    expect(commands.filter(value=>value.command==='gh'&&value.args[1]==='create')).toHaveLength(1);
    expect(commands.filter(value=>value.command==='git'&&value.args.includes('commit'))).toHaveLength(1);
  });
  it.each([{noRun:true},{missingAsset:true}])('never claims success for missing exact release runs or missing final assets: %j',async options=>{
    await expect(executeRelease({root,version:'0.3.0'},operations(options))).rejects.toThrow(options.noRun?/No exact tag\/source/:/asset is missing/);
    expect((await readReleaseJournal(join(root,'.ofe-local','releases','v0.3.0.json')))?.state).toBe('failed');
  });
  it('recovers partially synchronized version files through the actual recovery entrypoint',async()=>{
    const files=await snapshotVersionFiles(root,'0.3.0'),directory=join(root,'.ofe-local','releases');await mkdir(directory,{recursive:true,mode:0o700});
    const journal:ReleaseJournal={format:'open-field-engineer-release',schemaVersion:1,id:'00000000-0000-4000-8000-000000000001',root,repository:'github.example.test/fictional/release-fixture',version:'0.3.0',tag:'v0.3.0',base:'main',startingHead:start,startingBranch:'main',state:'staging',files,verifiedCommands:[],updatedAt:new Date().toISOString()};
    await saveReleaseJournal(join(directory,'v0.3.0.json'),journal);await writeFile(join(root,files[0]!.path),Buffer.from(files[0]!.after,'base64'));
    await executeRelease({root,version:'0.3.0',recover:true},operations());expect(await readFile(join(root,files[0]!.path),'utf8')).toBe(Buffer.from(files[0]!.before,'base64').toString());
    expect(commands).toEqual([]);
  });
  it('restores a recoverable partial version staging without touching unrelated data',async()=>{
    const files=await snapshotVersionFiles(root,'0.3.0');
    await writeFile(join(root,files[0]!.path),Buffer.from(files[0]!.after,'base64'));
    const journal:ReleaseJournal={format:'open-field-engineer-release',schemaVersion:1,id:'00000000-0000-4000-8000-000000000001',root,repository:'github.example.test/fictional/release-fixture',version:'0.3.0',tag:'v0.3.0',base:'main',startingHead:start,startingBranch:'main',state:'staging',files,verifiedCommands:[],updatedAt:new Date().toISOString()};
    await restoreReleaseVersions(journal);expect(await readFile(join(root,files[0]!.path),'utf8')).toBe(Buffer.from(files[0]!.before,'base64').toString());
  });
});
