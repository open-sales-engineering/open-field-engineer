import {generateEnvironment} from './environment.ts';

try{
  await generateEnvironment('development',{fromEnvironment:process.argv.includes('--from-environment')?process.env:undefined});
}catch(error){console.error(`[OFE_ENVIRONMENT_CONFIG] ${error.message}`);process.exitCode=1;}
