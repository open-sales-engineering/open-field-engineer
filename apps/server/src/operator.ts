import {StorageError} from '../../../packages/platform/src/protected-storage.js';
import {createInterface} from 'node:readline';
import {readOperatorConfig} from './operator/config.js';
import {OperatorService} from './operator/service.js';
import {recoveryMigrations} from './operator/recovery.js';
import {startOperatorConsole} from './operator/console.js';

try{
  const args=process.argv.slice(2);
  if(args.length!==2||args[0]!=='--config')throw new StorageError('OFE_OPERATOR_USAGE','Usage: npm run operator -- --config /srv/ofe-encrypted/operator.json. Production requires Linux/root and an already provisioned pinned LUKS2 mount.');
  const config=await readOperatorConfig(args[1]!),service=await new OperatorService(config,{migrations:await recoveryMigrations(new URL('../migrations/',import.meta.url))}).open(),consoleServer=await startOperatorConsole(service,new URL('./operator-assets/',import.meta.url));
  console.info(`Privileged local operator console: ${consoleServer.origin}`);
  console.info(`One-time operator sign-in token (valid ten minutes): ${consoleServer.token}`);
  console.info('Keep this terminal/token private. Never publish/forward the console without an authenticated local SSH tunnel. No deployment action runs until its exact preview is confirmed.');
  console.info('Enter the fixed word token in this trusted terminal to issue a fresh single-use sign-in without restarting protected services.');
  const terminal=createInterface({input:process.stdin,terminal:false,crlfDelay:Infinity});
  terminal.on('line',line=>{if(line.trim()==='token')console.info(`New one-time operator sign-in token (valid ten minutes): ${consoleServer.issueTerminalToken()}`);else if(line.trim())console.error('[OFE_OPERATOR_TERMINAL] Only token is accepted. No supplied terminal text is executed or logged.');});
  let stopping=false;
  const stop=async()=>{if(stopping)return;stopping=true;terminal.close();try{await consoleServer.close();}catch{console.error('[OFE_OPERATOR_CLOSE] Operator shutdown could not complete. Inspect its exact lock, actions and protected services; no automatic replay is permitted.');process.exitCode=1;}};
  process.once('SIGINT',()=>{void stop();});process.once('SIGTERM',()=>{void stop();});
}catch(error){
  console.error(error instanceof StorageError?`[${error.code}] ${error.message}`:'[OFE_OPERATOR_STARTUP] Privileged operator startup failed. Check the private configuration, pinned encrypted mount and local Docker installation; no secrets or raw command output were logged.');
  process.exitCode=1;
}
