import {test,expect} from '@playwright/test';
import {mkdtemp,copyFile,rm} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {createRequire} from 'node:module';
import {spawnSync} from 'node:child_process';

test('bundled updater starts outside the checkout with no external module tree or desktop window',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'ofe-standalone-update-helper-'));
  try{
    const helper=join(directory,'update-helper.cjs');await copyFile(resolve('apps/desktop/dist/update-helper.cjs'),helper);
    const require=createRequire(import.meta.url),executable:string=require('electron');
    const result=spawnSync(executable,[helper],{cwd:directory,encoding:'utf8',timeout:10_000,env:{PATH:process.env.PATH??'',HOME:process.env.HOME??'',SystemRoot:process.env.SystemRoot??'',ELECTRON_RUN_AS_NODE:'1'}});
    expect(result.error).toBeUndefined();expect(result.status,result.stderr).toBe(2);
    expect(result.stderr).toContain('[OFE_UPDATE_INPUT] Usage:');expect(result.stderr).not.toContain('Cannot find module');
  }finally{await rm(directory,{recursive:true,force:true});}
});
