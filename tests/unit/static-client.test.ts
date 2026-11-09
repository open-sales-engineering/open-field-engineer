import {it,expect} from 'vitest';
import express from 'express';
import {createServer} from 'node:http';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {webClientRouter} from '../../apps/server/src/app';

it('serves actual compiled-client routes from a trusted root beneath hidden and space-containing install directories without exposing dotfiles',async()=>{
  const base=await mkdtemp(join(tmpdir(),'ofe-static-install-')),directory=join(base,'.private parent','application files'),server=createServer();
  try{
    await mkdir(directory,{recursive:true});
    await writeFile(join(directory,'index.html'),'<!doctype html><title>Synthetic installed workbench</title>');
    await writeFile(join(directory,'client.js'),'console.log("Synthetic static asset");');
    await writeFile(join(directory,'.private'),'Synthetic private file must not be served.');
    server.on('request',express().use(webClientRouter(directory)));
    await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
    const address=server.address();if(!address||typeof address==='string')throw new Error('Synthetic static installation did not bind.');
    const origin=`http://127.0.0.1:${address.port}`;
    for(const path of['/','/accounts/deep-link']){
      const response=await fetch(new URL(path,origin));expect(response.status).toBe(200);expect(await response.text()).toContain('Synthetic installed workbench');
    }
    expect(await(await fetch(`${origin}/client.js`)).text()).toContain('Synthetic static asset');
    expect(await(await fetch(`${origin}/.private`)).text()).not.toContain('Synthetic private file');
  }finally{
    server.closeAllConnections();if(server.listening)await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
    await rm(base,{recursive:true,force:true});
  }
});
