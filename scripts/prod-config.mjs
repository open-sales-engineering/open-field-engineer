import {generateEnvironment} from './environment.ts';

try{
  await generateEnvironment('production',{fromLegacy:process.argv.includes('--from-legacy'),fresh:process.argv.includes('--fresh')});
}catch(error){console.error(`[OFE_ENVIRONMENT_CONFIG] ${error.message}`);process.exitCode=1;}
