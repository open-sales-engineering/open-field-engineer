import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import * as fs from 'node:fs/promises';
import {constants} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {OperationalLog} from '../../packages/platform/src/operational-log';

vi.mock('node:fs/promises',async importOriginal=>{
  const actual=await importOriginal<typeof import('node:fs/promises')>();
  return{...actual,open:vi.fn(actual.open),rename:vi.fn(actual.rename),unlink:vi.fn(actual.unlink)};
});
const actual=await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises');
const failure=(code:string)=>Object.assign(new Error(`Synthetic filesystem failure: ${code}`),{code});
describe('visible operational logging filesystem failures',()=>{
  let base:string,log:OperationalLog|undefined;
  const scope={userId:randomUUID(),workspaceId:randomUUID()};
  const event=(code:string)=>({event:'operation.failed' as const,level:'error' as const,category:'OperationError' as const,code,scope});
  beforeEach(async()=>{
    vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date('2026-11-09T12:00:00Z'));
    vi.mocked(fs.open).mockImplementation(actual.open);vi.mocked(fs.rename).mockImplementation(actual.rename);vi.mocked(fs.unlink).mockImplementation(actual.unlink);
    base=await fs.mkdtemp(join(tmpdir(),'ofe-log-filesystem-'));
  });
  afterEach(async()=>{
    vi.mocked(fs.open).mockImplementation(actual.open);vi.mocked(fs.rename).mockImplementation(actual.rename);vi.mocked(fs.unlink).mockImplementation(actual.unlink);
    await log?.close();log=undefined;vi.useRealTimers();await fs.rm(base,{recursive:true,force:true});
  });
  const create=async(maxBytes=1024)=>{log=new OperationalLog(join(base,'logs'),'server',{maxBytes});await log.initialize();return log;};
  it('releases its exact failed lock when disk exhaustion interrupts lock creation, allowing explicit recovery',async()=>{
    log=new OperationalLog(join(base,'logs'),'server');
    let injected=false;
    vi.mocked(fs.open).mockImplementation(async(...args)=>{
      const handle=await actual.open(...args);
      if(!injected&&String(args[0]).endsWith('.ofe-log.writer-lock')){injected=true;vi.spyOn(handle,'writeFile').mockRejectedValueOnce(failure('ENOSPC'));}
      return handle;
    });
    await expect(log.initialize()).rejects.toMatchObject({code:'OFE_LOG_STORAGE'});
    expect(await fs.readdir(join(base,'logs'))).not.toContain('.ofe-log.writer-lock');
    vi.mocked(fs.open).mockImplementation(actual.open);await log.initialize();await log.record(event('OFE_RECOVERED_SPACE'));
    expect(await fs.readFile(join(base,'logs','app.log'),'utf8')).toContain('OFE_RECOVERED_SPACE');
  });
  it('reports an unwritable live file without substituting a different directory or oversized write',async()=>{
    const logger=await create(),original=await fs.readFile(join(base,'logs','app.log'));
    vi.mocked(fs.open).mockImplementation(async(...args)=>{
      if(String(args[0]).endsWith('app.log')&&typeof args[1]==='number'&&(args[1]&constants.O_APPEND))throw failure('EACCES');
      return actual.open(...args);
    });
    await expect(logger.record(event('OFE_REJECTED_OPEN'))).rejects.toMatchObject({code:'OFE_LOG_STORAGE'});
    expect(await fs.readFile(join(base,'logs','app.log'))).toEqual(original);expect(logger.health().state).toBe('degraded');
    expect(await fs.readdir(base)).toEqual(['logs']);
  });
  it('reports append disk exhaustion and keeps failure visible after capacity returns',async()=>{
    const logger=await create();let injected=false;
    vi.mocked(fs.open).mockImplementation(async(...args)=>{
      const handle=await actual.open(...args);
      if(!injected&&String(args[0]).endsWith('app.log')&&typeof args[1]==='number'&&(args[1]&constants.O_APPEND)){injected=true;vi.spyOn(handle,'writeFile').mockRejectedValueOnce(failure('ENOSPC'));}
      return handle;
    });
    await expect(logger.record(event('OFE_REJECTED_APPEND'))).rejects.toMatchObject({code:'OFE_LOG_STORAGE'});
    vi.mocked(fs.open).mockImplementation(actual.open);await logger.record(event('OFE_LATER_APPEND'));
    expect(logger.health().state).toBe('degraded');expect((await logger.recheck(scope)).state).toBe('ready');
    expect(await fs.readFile(join(base,'logs','app.log'),'utf8')).not.toContain('OFE_REJECTED_APPEND');
  });
  it('preserves the original complete live file when rotation rename fails and recovers without overwriting an archive',async()=>{
    const logger=await create(512);await logger.record(event('OFE_BEFORE_RENAME'));
    const previous=await fs.readFile(join(base,'logs','app.log'));
    vi.mocked(fs.rename).mockImplementation(async(...args)=>{if(String(args[0]).endsWith('app.log'))throw failure('EACCES');return actual.rename(...args);});
    await expect(logger.record(event('OFE_REJECTED_ROTATION'))).rejects.toMatchObject({code:'OFE_LOG_STORAGE'});
    expect(await fs.readFile(join(base,'logs','app.log'))).toEqual(previous);expect(previous.length).toBeLessThanOrEqual(512);
    vi.mocked(fs.rename).mockImplementation(actual.rename);await logger.recheck(scope);
    const names=(await fs.readdir(join(base,'logs'))).filter(name=>name.endsWith('.log'));expect(names.length).toBeGreaterThan(1);
    for(const name of names)expect((await fs.stat(join(base,'logs',name))).size).toBeLessThanOrEqual(512);
  });
  it('continues independent eligible retention after an unlink failure without reporting completion',async()=>{
    vi.setSystemTime(new Date('2026-11-01T12:00:00Z'));const logger=await create(512);
    for(let index=0;index<3;index++){vi.setSystemTime(new Date(`2026-11-0${index+1}T12:00:00Z`));await logger.record(event(`OFE_OLD_${index}`));}
    const directory=await fs.realpath(join(base,'logs')),archives=(await fs.readdir(directory)).filter(name=>name.endsWith('.log')&&name!=='app.log'),blocked=archives[0]!;
    vi.mocked(fs.unlink).mockImplementation(async(...args)=>{if(String(args[0])===join(directory,blocked))throw failure('EACCES');return actual.unlink(...args);});
    vi.setSystemTime(new Date('2026-12-05T12:00:00Z'));
    await expect(logger.maintain()).rejects.toMatchObject({code:'OFE_LOG_RETENTION'});
    expect((await fs.readdir(directory)).filter(name=>name.endsWith('.log'))).toEqual(expect.arrayContaining([blocked,'app.log']));
    for(const removed of archives.slice(1))expect(await fs.readdir(directory)).not.toContain(removed);
    expect(logger.health().state).toBe('degraded');
  });
});
