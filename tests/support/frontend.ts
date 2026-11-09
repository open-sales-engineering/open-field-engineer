import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {createServer,type ViteDevServer} from 'vite';
import react from '@vitejs/plugin-react';

export async function testFrontend(backend:string){
  const folder=await mkdtemp(join(tmpdir(),'ofe-frontend-fixture-'));
  let frontend:ViteDevServer|undefined;
  const close=async()=>{await frontend?.close();await rm(folder,{recursive:true,force:true});};
  try{
    frontend=await createServer({
      configFile:false,root:resolve('apps/web'),cacheDir:join(folder,'vite'),plugins:[react()],
      define:{'process.env.NODE_ENV':JSON.stringify('development')},
      server:{host:'127.0.0.1',port:0,strictPort:true,hmr:false,watch:null,proxy:{'/api':{target:backend,headers:{Origin:backend}}}},
    });
    await frontend.listen();
    const address=frontend.httpServer?.address();
    if(!address||typeof address==='string')throw new Error('The isolated development frontend did not bind.');
    return{origin:`http://127.0.0.1:${address.port}`,close};
  }catch(error){
    try{await close();}catch(cleanup){throw new AggregateError([error,cleanup],'Development frontend startup and cleanup failed.',{cause:cleanup});}
    throw error;
  }
}
