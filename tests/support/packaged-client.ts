import {spawn,type ChildProcess} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium,type Browser} from '@playwright/test';
import {z} from 'zod';

async function waitForDocument(endpoint:string,expectedUrl:string){
  const signal=AbortSignal.timeout(15_000);
  const origin=new URL(expectedUrl).origin;
  const listing=new URL('/json/list',endpoint.replace(/^ws:/,'http:'));
  const targets=z.array(z.object({type:z.string(),webSocketDebuggerUrl:z.string().optional()}));
  let pageEndpoint:string|undefined;
  while(!pageEndpoint){
    signal.throwIfAborted();
    const response=await fetch(listing,{signal});
    if(!response.ok)throw new Error('The packaged client did not expose its browser targets.');
    pageEndpoint=targets.parse(await response.json()).find((target)=>target.type==='page')?.webSocketDebuggerUrl;
    if(!pageEndpoint)await delay(25,undefined,{signal});
  }
  await new Promise<void>((resolve,reject)=>{
    const socket=new WebSocket(pageEndpoint);
    let finished=false;let frameUrl='';let timer:ReturnType<typeof setTimeout>|undefined;
    const finish=(error?:Error)=>{
      if(finished)return;finished=true;clearTimeout(timer);signal.removeEventListener('abort',onAbort);
      socket.close();if(error)reject(error);else resolve();
    };
    const onAbort=()=>finish(new Error('The packaged client did not finish its initial document navigation.'));
    const frame=()=>socket.send(JSON.stringify({id:1,method:'Page.getFrameTree'}));
    socket.addEventListener('open',frame,{once:true});
    socket.addEventListener('error',()=>finish(new Error('The packaged browser readiness connection failed.')),{once:true});
    socket.addEventListener('close',()=>{if(!finished)finish(new Error('The packaged browser closed during initial navigation.'));},{once:true});
    socket.addEventListener('message',(event)=>{
      try{
        const reply=z.object({id:z.number().optional(),result:z.unknown().optional(),error:z.unknown().optional()}).parse(JSON.parse(String(event.data)));
        if(reply.error){
          const error=z.object({code:z.number(),message:z.string()}).parse(reply.error);
          if(reply.id===2&&error.code===-32000&&error.message==='Cannot find default execution context'){
            timer=setTimeout(frame,25);
            return;
          }
          throw new Error(`Packaged document readiness failed (${error.code}): ${error.message}`);
        }
        if(reply.id===1){
          frameUrl=z.object({frameTree:z.object({frame:z.object({url:z.string()})})}).parse(reply.result).frameTree.frame.url;
          if(!frameUrl||!z.url().safeParse(frameUrl).success||new URL(frameUrl).origin!==origin){
            timer=setTimeout(frame,25);
            return;
          }
          socket.send(JSON.stringify({id:2,method:'Runtime.evaluate',params:{expression:'document.readyState',returnByValue:true}}));
        }else if(reply.id===2){
          const value=z.object({result:z.object({value:z.string().optional()})}).parse(reply.result).result.value;
          if(frameUrl&&new URL(frameUrl).origin===origin&&value==='complete')finish();
          else timer=setTimeout(frame,25);
        }
      }catch(error){finish(new Error('The packaged browser returned an invalid readiness response.',{cause:error}));}
    });
    signal.addEventListener('abort',onAbort,{once:true});
    if(signal.aborted)onAbort();
  });
}

function debuggingEndpoint(child:ChildProcess):Promise<string>{
  return new Promise((resolve,reject)=>{
    const stderr=child.stderr;
    if(!stderr){reject(new Error('The packaged client has no diagnostic stream.'));return;}
    let output='';
    const finish=(error?:Error,endpoint?:string)=>{
      clearTimeout(timer);
      stderr.off('data',onData);
      child.off('error',onError);
      child.off('exit',onExit);
      stderr.resume();
      if(error)reject(error);
      else if(endpoint)resolve(endpoint);
    };
    const onData=(chunk:Buffer)=>{
      output=(output+chunk.toString()).slice(-8192);
      const endpoint=/DevTools listening on (ws:\/\/127\.0\.0\.1:[0-9]+\/[^\s]+)/.exec(output)?.[1];
      if(endpoint)finish(undefined,endpoint);
    };
    const onError=(error:Error)=>finish(error);
    const onExit=()=>finish(new Error('The packaged client exited before exposing its isolated browser.'));
    const timer=setTimeout(()=>finish(new Error('The packaged client did not expose its isolated browser within 15 seconds.')),15_000);
    stderr.on('data',onData);
    child.once('error',onError);
    child.once('exit',onExit);
  });
}

export async function launchPackagedClient(executable:string,args:string[],env:Record<string,string>){
  const appUrl=z.url().parse(env.OFE_SERVER_URL);
  const child=spawn(executable,['--remote-debugging-address=127.0.0.1','--remote-debugging-port=0',...args],{env,stdio:['ignore','ignore','pipe']});
  const exited=new Promise<void>((resolve)=>{child.once('close',()=>resolve());});
  let browser:Browser|undefined;
  const close=async()=>{
    try{await browser?.close();}
    finally{
      if(child.exitCode===null&&child.signalCode===null)child.kill('SIGTERM');
      await Promise.race([exited,delay(3000)]);
      if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');
      await exited;
    }
  };
  try{
    const endpoint=await debuggingEndpoint(child);
    // Electron can expose a target while its first frame URL is still empty.
    await waitForDocument(endpoint,appUrl);
    browser=await chromium.connectOverCDP(endpoint,{timeout:15_000});
    const context=browser.contexts()[0];
    if(!context)throw new Error('The packaged client did not create its isolated browser context.');
    const page=context.pages()[0]??await context.waitForEvent('page',{timeout:15_000});
    return{page,close};
  }catch(error){await close();throw error;}
}
