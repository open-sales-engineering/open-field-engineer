import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {mkdtemp,mkdir,rm,readdir,readFile,writeFile,utimes,symlink,lstat} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {operationalRecordSchema} from '@ofe/contracts/domain';
import {OperationalLog} from '../../packages/platform/src/operational-log';

describe('calendar and time-based operational log retention',()=>{
  let base:string;
  const logs:OperationalLog[]=[],scope={userId:randomUUID(),workspaceId:randomUUID()};
  const event=(code:string)=>({event:'operation.failed' as const,level:'error' as const,category:'OperationError' as const,code,scope});
  const create=async(options:ConstructorParameters<typeof OperationalLog>[2]={})=>{
    const log=new OperationalLog(join(base,'logs'),'server',options);logs.push(log);await log.initialize();return log;
  };
  const entries=async()=>{
    const names=(await readdir(join(base,'logs'))).filter(name=>name.endsWith('.log')),result:string[]=[];
    for(const name of names){
      const info=await lstat(join(base,'logs',name));
      if(!info.isFile()||info.isSymbolicLink()||!name.startsWith('app.'))continue;
      for(const line of(await readFile(join(base,'logs',name),'utf8')).split('\n').filter(Boolean))result.push(JSON.parse(line).code);
    }return result;
  };
  beforeEach(async()=>{vi.useFakeTimers({toFake:['Date']});base=await mkdtemp(join(tmpdir(),'ofe-log-lifecycle-'));});
  afterEach(async()=>{for(const log of logs.splice(0))await log.close();vi.useRealTimers();await rm(base,{recursive:true,force:true});});
  it('rotates at a UTC calendar boundary and after a missed day across restart',async()=>{
    vi.setSystemTime(new Date('2026-11-07T23:59:59Z'));const log=await create();await log.record(event('OFE_BEFORE_MIDNIGHT'));
    vi.setSystemTime(new Date('2026-11-08T00:00:00Z'));await log.record(event('OFE_AFTER_MIDNIGHT'));
    const archives=(await readdir(join(base,'logs'))).filter(name=>name.endsWith('.log')&&name!=='app.log');
    expect(archives).toHaveLength(1);expect(await readFile(join(base,'logs','app.log'),'utf8')).not.toContain('OFE_BEFORE_MIDNIGHT');
    vi.setSystemTime(new Date('2026-11-10T12:00:00Z'));const restarted=await create();await restarted.record(event('OFE_AFTER_RESTART'));
    expect((await readdir(join(base,'logs'))).filter(name=>name.endsWith('.log')&&name!=='app.log')).toHaveLength(2);
    expect(await entries()).toEqual(expect.arrayContaining(['OFE_BEFORE_MIDNIGHT','OFE_AFTER_MIDNIGHT','OFE_AFTER_RESTART']));
  });
  it('retains the exact 30-day cutoff, ignores touched mtimes and preserves unrelated/symlink targets',async()=>{
    const cutoff=Date.parse('2026-10-10T12:00:00Z');vi.setSystemTime(cutoff-1000);const log=await create({maxBytes:512});
    await log.record(event('OFE_OLDER'));
    vi.setSystemTime(cutoff);await log.record(event('OFE_EXACT_CUTOFF'));
    vi.setSystemTime(cutoff+1000);await log.record(event('OFE_NEWER'));
    const directory=join(base,'logs'),outside=join(base,'external.log');
    await writeFile(outside,'synthetic unrelated target');await writeFile(join(directory,'other-app.log'),'synthetic other app');
    await writeFile(join(directory,'notes.txt'),'synthetic note');await mkdir(join(directory,'unrelated.log'));
    await symlink(outside,join(directory,'external.log'));
    const now=new Date('2026-11-09T12:00:00Z');for(const name of(await readdir(directory)).filter(name=>name.startsWith('app.')&&name.endsWith('.log')))await utimes(join(directory,name),now,now);
    vi.setSystemTime(now);await log.record(event('OFE_NOW'));
    const recorded=await entries();expect(recorded).not.toContain('OFE_OLDER');expect(recorded).toEqual(expect.arrayContaining(['OFE_EXACT_CUTOFF','OFE_NEWER','OFE_NOW']));
    expect(await readFile(outside,'utf8')).toBe('synthetic unrelated target');expect(await readFile(join(directory,'other-app.log'),'utf8')).toBe('synthetic other app');
    expect(await readdir(directory)).toEqual(expect.arrayContaining(['notes.txt','external.log','unrelated.log']));
  });
  it('preserves and migrates validated legacy JSONL history rather than dropping it on upgrade',async()=>{
    vi.setSystemTime(new Date('2026-11-09T12:00:00Z'));const directory=join(base,'logs');await mkdir(directory,{mode:0o700});
    const legacy={at:new Date().toISOString(),runtimeId:randomUUID(),source:'server',...event('OFE_LEGACY_HISTORY')};
    await writeFile(join(directory,'events.jsonl'),JSON.stringify(legacy)+'\n',{mode:0o600});
    const log=await create();await log.record(event('OFE_CURRENT_HISTORY'));
    expect(await entries()).toEqual(expect.arrayContaining(['OFE_LEGACY_HISTORY','OFE_CURRENT_HISTORY']));
    expect(await readdir(directory)).not.toContain('events.jsonl');
  });
  it('coordinates multiple producers through the same live stream without missing or duplicated rotations',async()=>{
    vi.setSystemTime(new Date('2026-11-09T12:00:00Z'));const first=await create({maxBytes:1024,files:10}),second=await create({maxBytes:1024,files:10});
    const expected=Array.from({length:24},(_,index)=>`OFE_PRODUCER_${index}`);
    await Promise.all(expected.map((code,index)=>(index%2?first:second).record(event(code))));
    const recorded=await entries();expect(recorded.toSorted()).toEqual(expected.toSorted());
    const names=(await readdir(join(base,'logs'))).filter(name=>name.endsWith('.log'));expect(names.filter(name=>name==='app.log')).toHaveLength(1);
    for(const name of names)expect((await lstat(join(base,'logs',name))).size).toBeLessThanOrEqual(1024);
  });
  it('rejects conflicting rotation policies for an active shared stream',async()=>{
    vi.setSystemTime(new Date('2026-11-09T12:00:00Z'));await create({maxBytes:1024});
    await expect(create({maxBytes:512})).rejects.toMatchObject({code:'OFE_LOG_CONFIG'});
  });
  it('rejects queue overflow visibly rather than retaining unbounded producer promises',async()=>{
    vi.setSystemTime(new Date('2026-11-09T12:00:00Z'));const log=await create({maxQueuedRecords:2});
    const first=log.record(event('OFE_QUEUED_FIRST')),second=log.record(event('OFE_QUEUED_SECOND'));
    await expect(log.record(event('OFE_QUEUE_OVERFLOW'))).rejects.toMatchObject({code:'OFE_LOG_QUEUE'});
    await Promise.all([first,second]);expect(await entries()).toEqual(expect.arrayContaining(['OFE_QUEUED_FIRST','OFE_QUEUED_SECOND']));
    expect(await entries()).not.toContain('OFE_QUEUE_OVERFLOW');expect(log.health().state).toBe('degraded');
  });
  it('allows exact encoded-byte equality and rotates before the next whole record',async()=>{
    vi.setSystemTime(new Date('2026-11-09T12:00:00Z'));
    const input=event('OFE_EXACT_BYTES'),bytes=Buffer.byteLength(JSON.stringify(operationalRecordSchema.parse({...input,at:new Date().toISOString(),runtimeId:randomUUID(),source:'server'}))+'\n');
    const log=await create({maxBytes:bytes*2});await log.record(input);await log.record(input);
    expect((await lstat(join(base,'logs','app.log'))).size).toBe(bytes*2);expect((await readdir(join(base,'logs'))).filter(name=>name.endsWith('.log'))).toEqual(['app.log']);
    await log.record(input);expect((await lstat(join(base,'logs','app.log'))).size).toBe(bytes);
  });
  it('rejects a complete schema-valid oversized record without splitting it',async()=>{
    const log=await create({maxBytes:256}),input={...event(`OFE_${'X'.repeat(80)}`),requestId:randomUUID(),jobId:randomUUID()};
    const encoded=JSON.stringify(operationalRecordSchema.parse({...input,at:new Date().toISOString(),runtimeId:log.runtimeId,source:'server'}))+'\n';
    expect(Buffer.byteLength(encoded)).toBeGreaterThan(256);
    await expect(log.record(input)).rejects.toMatchObject({code:'OFE_LOG_RECORD'});
    expect((await lstat(join(base,'logs','app.log'))).size).toBe(0);
  });
  it('enforces overdue retention on its daily timer without new producer events',async()=>{
    vi.useFakeTimers({toFake:['Date','setTimeout','clearTimeout']});vi.setSystemTime(new Date('2026-11-01T12:00:00Z'));
    const log=await create({maxBytes:512,retentionDays:1});await log.record(event('OFE_IDLE_OLD'));await log.record(event('OFE_IDLE_LATEST'));
    const maintenance=vi.spyOn(log,'maintain');await vi.advanceTimersByTimeAsync(3*86_400_000);await log.flush();
    expect(maintenance).toHaveBeenCalled();expect(await entries()).toEqual([]);
    expect((await readdir(join(base,'logs'))).filter(name=>name.endsWith('.log'))).toEqual(['app.log']);
  });
  it('serializes actual separate Node processes against the same fixed stream',async()=>{
    const log=await create({maxBytes:1024,files:10}),module=new URL('../../packages/platform/src/operational-log.ts',import.meta.url).href;
    const worker=`import {OperationalLog} from ${JSON.stringify(module)};const log=new OperationalLog(process.argv[1],'server',{maxBytes:1024,files:10});await log.initialize();try{for(let i=0;i<12;i++)await log.record({event:'operation.failed',level:'error',category:'OperationError',code:'OFE_CHILD_'+process.argv[2]+'_'+i,scope:JSON.parse(process.argv[3])});}finally{await log.close();}`;
    const run=(label:string)=>new Promise<void>((resolve,reject)=>{
      const child=spawn(process.execPath,['--import','tsx','--input-type=module','-e',worker,join(base,'logs'),label,JSON.stringify(scope)],{stdio:['ignore','ignore','pipe']});
      let output='';child.stderr.on('data',(value:Buffer)=>{output=(output+value.toString()).slice(-8192);});
      child.once('error',reject);child.once('close',code=>code===0?resolve():reject(new Error(`Synthetic log producer failed (${code}): ${output}`)));
    });
    await Promise.all([run('A'),run('B')]);
    const result=await log.read(scope);expect(result.events).toHaveLength(24);expect(new Set(result.events.map(value=>value.code)).size).toBe(24);
  },15_000);
});
