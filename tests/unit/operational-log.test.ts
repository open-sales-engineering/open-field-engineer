import {afterEach,beforeEach,describe,expect,it} from 'vitest';
import {mkdtemp,rm,readdir,stat,readFile,appendFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {OperationalLog,withOperationalContext} from '../../packages/platform/src/operational-log';
import {OperationError,logFailure} from '../../apps/server/src/errors';

describe('bounded rotating source-safe operational metadata',()=>{
  let base:string,log:OperationalLog;
  const scope={userId:randomUUID(),workspaceId:randomUUID()};
  beforeEach(async()=>{base=await mkdtemp(join(tmpdir(),'ofe-operational-log-'));log=new OperationalLog(join(base,'logs'),'server',{maxBytes:1024,files:3});await log.initialize();});
  afterEach(async()=>{await log.close();await rm(base,{recursive:true,force:true});});
  it('rotates real files within byte/count limits without truncating records',async()=>{
    for(let i=0;i<40;i++)await log.record({event:'operation.failed',level:'error',category:'OperationError',code:`OFE_SYNTHETIC_${i}`,scope});
    const files=(await readdir(join(base,'logs'))).filter(name=>name.endsWith('.log'));expect(files.length).toBeLessThanOrEqual(3);
    expect(files).toContain('app.log');expect(files.every(name=>name.endsWith('.log'))).toBe(true);
    for(const name of files)expect((await stat(join(base,'logs',name))).size).toBeLessThanOrEqual(1024);
    const exported=await log.read(scope);expect(exported.events[0]?.code).toBe('OFE_SYNTHETIC_39');expect(exported.events.length).toBeLessThan(40);expect(exported.health.state).toBe('ready');
  });
  it('filters exact owner/workspace/request IDs and never exports peer identities or raw messages',async()=>{
    const requestId=randomUUID(),peer={...scope,userId:randomUUID()};
    await log.record({event:'http.failed',level:'error',category:'OperationError',code:'OFE_OWNED',scope,requestId});
    await log.record({event:'http.failed',level:'error',category:'OperationError',code:'OFE_PEER',scope:peer,requestId:randomUUID()});
    await log.record({event:'http.failed',level:'error',category:'OperationError',code:'OFE_OTHER_WORKSPACE',scope:{...scope,workspaceId:randomUUID()},requestId:randomUUID()});
    const exported=await log.read(scope,requestId);expect(exported.events.map(value=>value.code)).toEqual(['OFE_OWNED']);expect(JSON.stringify(exported)).not.toContain(peer.userId);expect(exported.events[0]).not.toHaveProperty('scope');
    const invalid={event:'http.failed' as const,level:'error' as const,category:'OperationError' as const,code:'OFE_BAD_RECORD',scope,message:'synthetic-secret-body'};
    await expect(log.record(invalid)).rejects.toMatchObject({code:'OFE_LOG_RECORD'});expect(await readFile(join(base,'logs','app.log'),'utf8')).not.toContain('synthetic-secret-body');
  });
  it('records safe asynchronous failure context without customer text, endpoints, secrets or exception messages',async()=>{
    await withOperationalContext({logger:log,scope,requestId:randomUUID()},async()=>{logFailure('Synthetic operation',new OperationError('OFE_SYNTHETIC_SOURCE','synthetic-private-source https://source.example.test/token=synthetic-secret'));});
    const result=await log.read(scope),text=JSON.stringify(result);expect(result.events[0]?.code).toBe('OFE_SYNTHETIC_SOURCE');expect(text).not.toContain('synthetic-private-source');expect(text).not.toContain('source.example.test');expect(text).not.toContain('synthetic-secret');
  });
  it('surfaces corruption and retains degraded health until an explicit successful integrity check',async()=>{
    await log.record({event:'operation.failed',level:'error',category:'Error',code:'OFE_SYNTHETIC',scope});
    await appendFile(join(base,'logs','app.log'),'{"unexpected":"synthetic-private-marker"}\n');
    await expect(log.read(scope)).rejects.toMatchObject({code:'OFE_LOG_CORRUPT'});expect(log.health().state).toBe('degraded');
    await expect(log.record({event:'operation.failed',level:'error',category:'Error',code:'OFE_STILL_WRITABLE',scope})).rejects.toMatchObject({code:'OFE_LOG_CORRUPT'});expect(log.health().state).toBe('degraded');
    await expect(log.recheck(scope)).rejects.toMatchObject({code:'OFE_LOG_CORRUPT'});
    await rm(join(base,'logs','app.log'));expect((await log.recheck(scope)).state).toBe('ready');expect(log.health().failures).toBeGreaterThan(0);
  });
});
