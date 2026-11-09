import {join} from 'node:path';
import {executeUpdateHelper} from './update-runner.js';
import {ApplicationUpdateError} from '../../../packages/platform/src/application-archive.js';
import {readInstallationRecord} from '../../../packages/platform/src/application-installation.js';
import {OperationalLog} from '../../../packages/platform/src/operational-log.js';

let logger:OperationalLog|undefined;
function brokenParentStream(){
  process.exitCode=1;
  if(logger)void logger.record({event:'runtime.failed',level:'warning',category:'Runtime',code:'OFE_UPDATE_PARENT_PIPE'}).catch(()=>{process.exitCode=1;});
}
process.stdout.on('error',brokenParentStream);process.stderr.on('error',brokenParentStream);
const [directory,id,mode,...extra]=process.argv.slice(2);
if(!directory||!id||!['apply','rollback','recover'].includes(mode??'')||extra.length){
  console.error('[OFE_UPDATE_INPUT] Usage: update-helper.cjs <private-directory> <attempt-id> <apply|rollback|recover>');
  process.exitCode=2;
}else{
  void(async()=>{
    const initial=await readInstallationRecord(directory);
    if(!initial||initial.id!==id||!initial.restart)throw new ApplicationUpdateError('OFE_UPDATE_STALE','The exact owned update/restart receipt is unavailable.');
    const logging=initial.restart.logging??{directory:join(initial.restart.profile,'logs'),options:{}};
    logger=new OperationalLog(logging.directory,'desktop',logging.options);await logger.initialize();
    await logger.record({event:'runtime.started',level:'info',category:'Runtime',code:'OFE_UPDATE_HELPER_START'});
    try{
      const record=await executeUpdateHelper(directory,id,mode==='apply'?'apply':'rollback',async value=>{
        await new Promise<void>((resolve,reject)=>process.stdout.write(JSON.stringify({ready:value.id,pid:process.pid})+'\n',error=>error?reject(error):resolve()));
      },mode==='recover');
      await logger.record({event:'runtime.stopped',level:'info',category:'Runtime',code:record.state==='accepted'?'OFE_UPDATE_READY':'OFE_UPDATE_RESTORED'});
    }catch(error){
      await logger.record({event:'runtime.failed',level:'error',category:'Runtime',code:error instanceof ApplicationUpdateError?error.code:'OFE_UPDATE_HELPER'});
      throw error;
    }finally{await logger.close();}
  })().catch((error:unknown)=>{
    if(!logger)console.error(error instanceof ApplicationUpdateError?`[${error.code}] ${error.message}`:'[OFE_UPDATE_HELPER] Private helper logging or installation state could not initialize. App copies and trusted metadata were preserved.');
    process.exitCode=1;
  });
}
