import {mkdtemp,rm,readFile,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {test,expect} from './fixtures';
import {updateFixture} from '../support/updates';
import {NativeUpdates} from '../../apps/desktop/src/updates';
import {updateRequestSchema,type DesktopBridge,type UpdateState} from '@ofe/contracts/domain';
import type {Result} from '@ofe/contracts';
import {galleryCapture,type UiCapture} from '../support/ui-gallery';
import {execFileSync} from 'node:child_process';
import {z} from 'zod';

test('native update UI drives the actual TUF verifier and exact installer admission through a synthetic OS bridge',async({page,backend})=>{
  const root=await mkdtemp(join(tmpdir(),'ofe-update-ui-')),repo=await updateFixture();let opens=0,confirmations=0;
  const capture=process.env.OFE_CAPTURE_UPDATES_GALLERY==='1',items:UiCapture[]=[];let base:Record<string,unknown>|undefined;
  const errors:string[]=[],external:string[]=[];page.on('pageerror',error=>errors.push(error.message));await page.context().route('**/*',async route=>{const url=new URL(route.request().url());if(['127.0.0.1','localhost','[::1]'].includes(url.hostname))await route.continue();else{external.push(url.origin);await route.abort('blockedbyclient');}});
  const updater=new NativeUpdates(join(root,'updates'),repo.policy,repo.bootstrap,{version:'0.2.0',platform:'darwin',arch:'arm64',packaged:true,allowLoopback:true,verifyCurrent:async()=>{},verify:async()=>{},confirm:async()=>{confirmations++;return true;},open:async()=>{opens++;return'';}});
  try{
    if(capture){
      expect(z.object({codeCommit:z.string()}).parse(JSON.parse(await readFile(resolve('docs/ui-evidence/capture-context.json'),'utf8'))).codeCommit).toBe(execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim());
      const gallery=z.object({captures:z.array(z.object({id:z.string(),title:z.string(),page:z.string(),file:z.string(),kind:z.enum(['view','dialog','panel'])}))}).passthrough().parse(JSON.parse(await readFile(resolve('docs/ui-evidence/screenshots.json'),'utf8')));base=gallery;items.push(...gallery.captures);
    }
    await page.exposeFunction('ofeSyntheticUpdate',async(input:unknown):Promise<Result<UpdateState>>=>{
      try{
        const request=updateRequestSchema.parse(input);switch(request.action){
          case 'status':return{ok:true,value:updater.status()};
          case 'check':return{ok:true,value:await updater.check()};
          case 'download':return{ok:true,value:await updater.download(request.id)};
          case 'install':return{ok:true,value:await updater.install(request.id,request.sha256)};
          case 'cancel':updater.cancel();return{ok:true,value:updater.status()};
          case 'recover':return{ok:true,value:await updater.recover(request.id)};
        }
      }catch{return{ok:false,error:{code:'OFE_SYNTHETIC_UPDATE',message:'Synthetic OS/update adapter rejected this request.'}};}
    });
    await page.addInitScript(()=>{
      const fail=async()=>({ok:false as const,error:{code:'OFE_SYNTHETIC_NATIVE',message:'This test uses no real native OS operation.'}}),empty=async()=>({ok:true as const,value:null});
      const invoke=(input:unknown):Promise<Result<UpdateState>>=>{const call=Reflect.get(window,'ofeSyntheticUpdate');if(typeof call!=='function')throw new Error('Synthetic native update bridge is unavailable.');return call(input);};
      const bridge:DesktopBridge={version:1,currentFolder:empty,selectFolder:empty,listFiles:async()=>({ok:true,value:[]}),selectFile:empty,readFile:fail,openFile:empty,bindResource:fail,resourceFile:empty,exportDocument:fail,forgetSession:empty,diagnostics:fail,preferences:async()=>({ok:true,value:{version:0,settings:{tray:false,closeToTray:false,launchAtLogin:false},launchSupported:false,launchObserved:null,support:'Synthetic OS adapter; no native preferences are edited.'}}),savePreferences:fail,custody:{status:empty,setup:fail,unlock:fail,change:fail,capture:fail,lock:empty},updates:{status:()=>invoke({action:'status'}),check:()=>invoke({action:'check'}),download:id=>invoke({action:'download',id}),install:(id,sha256)=>invoke({action:'install',id,sha256,confirmed:true}),cancel:()=>invoke({action:'cancel'}),recover:id=>invoke({action:'recover',id,confirmed:true})}};
      Object.defineProperty(window,'fieldEngineerDesktop',{value:bridge});
    });
    await page.goto(backend.origin);await page.getByLabel('Email',{exact:true}).fill('owner@example.test');await page.getByLabel('Password',{exact:true}).fill(backend.ownerPassword);await page.getByRole('button',{name:'Sign in',exact:true}).click();await page.getByRole('button',{name:'Settings',exact:true}).click();
    const panel=page.locator('section.panel').filter({has:page.getByRole('heading',{name:'Native authenticated updates',exact:true})});
    await panel.getByRole('button',{name:'Check authenticated native updates',exact:true}).click();await expect(panel.getByText(/Exact release 0\.2\.1/)).toBeVisible();expect(opens).toBe(0);
    await panel.getByRole('button',{name:'Download and verify exact installer',exact:true}).click();await expect(panel.getByRole('checkbox',{name:/I confirm this exact version\/digest/})).toBeVisible();expect(opens).toBe(0);expect(confirmations).toBe(0);
    if(capture)await galleryCapture(page,items,'native-update-verification','Actual maintained TUF client, role/root/digest validation and verified installer state through a synthetic OS bridge','settings',panel);
    await panel.getByRole('checkbox',{name:/I confirm this exact version\/digest/}).check();
    if(capture)await galleryCapture(page,items,'native-update-confirmation','Exact real TUF target/version/hash approval before separately simulated native OS confirmation and handoff','settings',panel);
    await panel.getByRole('button',{name:'Request this exact verified installer',exact:true}).click();await expect(panel.getByText(/The operating system accepted the verified installer request/)).toBeVisible();expect(opens).toBe(1);expect(confirmations).toBe(1);
    expect(repo.requests.every(request=>!request.headers.cookie&&!request.headers.authorization)).toBe(true);
    expect(errors).toEqual([]);expect(external).toEqual([]);
    if(capture){
      await writeFile(resolve('docs/ui-evidence/screenshots.json'),JSON.stringify({...base,capturedAt:new Date().toISOString(),captures:items},null,2)+'\n');const validation=z.record(z.string(),z.unknown()).parse(JSON.parse(await readFile(resolve('docs/ui-evidence/capture-validation.json'),'utf8')));
      await writeFile(resolve('docs/ui-evidence/capture-validation.json'),JSON.stringify({...validation,captures:items.length,updateVerificationCaptures:2,updateUncaughtPageErrors:errors.length,updateLiveExternalRequests:external.length,updateFixtureTransport:'actual-TUF/synthetic-OS-bridge'},null,2)+'\n');
    }
  }finally{updater.cancel();await repo.close();await rm(root,{recursive:true,force:true});}
});
