import {describe,expect,it} from 'vitest';
import {resolve,join} from 'node:path';
import {readConfig} from '../../apps/server/src/config';

const environment={
  DATABASE_URL:'postgresql://synthetic@127.0.0.1:5432/ofe_development',
  OFE_MASTER_KEY:Buffer.alloc(32,7).toString('base64'),NODE_ENV:'test',
  OFE_DATA_DIR:resolve('.synthetic-log-base'),
};
describe('operator-controlled logging configuration',()=>{
  it('resolves a relative override against the application data base, not the launch directory',()=>{
    const config=readConfig({...environment,OFE_LOG_DIR:'diagnostics',OFE_LOG_MAX_BYTES:'4096',OFE_LOG_RETENTION_DAYS:'7'});
    expect(config.logDirectory).toBe(join(environment.OFE_DATA_DIR,'diagnostics'));
    expect(config.logOptions).toEqual({maxBytes:4096,retentionDays:7,maxQueuedRecords:256});
  });
  it('preserves an absolute override and approved byte cap with 30-day UTC defaults',()=>{
    const directory=resolve('.synthetic-other-log-base'),config=readConfig({...environment,OFE_LOG_DIR:directory});
    expect(config.logDirectory).toBe(directory);
    expect(config.logOptions).toEqual({maxBytes:1_048_576,retentionDays:30,maxQueuedRecords:256});
  });
  it.each([
    {OFE_LOG_DIR:''},{OFE_LOG_DIR:'\u0000invalid'},
    {OFE_LOG_MAX_BYTES:'0'},{OFE_LOG_MAX_BYTES:'5.5'},
    {OFE_LOG_RETENTION_DAYS:'0'},{OFE_LOG_RETENTION_DAYS:'366'},
    {OFE_LOG_MAX_QUEUED_RECORDS:'0'},{OFE_LOG_FILE_LIMIT:'1'},
  ])('rejects invalid settings without falling back or exposing environment values',override=>{
    expect(()=>readConfig({...environment,...override})).toThrow();
  });
});
