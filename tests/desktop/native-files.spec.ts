import {test,expect,_electron} from '@playwright/test';
import {mkdtemp,mkdir,writeFile,readFile,rename,rm,realpath} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {testServer,TestClient} from '../support/server';
import {galleryNavigate} from '../support/ui-gallery';
import {apiFixture} from '../support/api';
import {execFileSync} from 'node:child_process';
import {z} from 'zod';
import {galleryCapture,type UiCapture} from '../support/ui-gallery';

test('hidden native client selects local files, reviews imports, preserves conflicts and relinks moved call attachments',async()=>{
  test.setTimeout(120_000);
  const backend=await testServer(),owner=new TestClient(backend.origin),base=await mkdtemp(join(tmpdir(),'ofe-native-client-')),folder=join(base,'synthetic-local-vault'),profile=join(base,'profile');
  const transcriptPath=join(folder,'synthetic-attachment.txt'),transcript='Synthetic customer: Please share the reviewed synthetic evaluation plan.\n';
  const captureNative=process.env.OFE_CAPTURE_NATIVE_GALLERY==='1',captureItems:UiCapture[]=[];
  let baseGallery:Record<string,unknown>|undefined;
  let app:Awaited<ReturnType<typeof _electron.launch>>|undefined;
  try{
    await mkdir(folder);await writeFile(join(folder,'synthetic-native.md'),'# Synthetic original local note\n\nOriginal reviewed local content.\n');await writeFile(transcriptPath,transcript);
    await owner.login();const accountId=randomUUID(),callId=randomUUID();
    await owner.request('/api/v1/workspace/mutations','POST',{type:'save-account',id:accountId,name:'Synthetic desktop account',industry:'Synthetic',website:'',notes:''});
    const calls=(await(await owner.request('/api/v1/workspace/mutations','POST',{type:'save-engagement',id:callId,accountId,title:'Synthetic desktop call',kind:'discovery',date:'2026-01-05',notes:''})).json()).value;
    const call=calls.workspace.engagements.find((call:{id:string})=>call.id===callId);
    const note=(await(await owner.request('/api/v1/documents','POST',{accountId,title:'Synthetic linked native notes',path:'call-notes/synthetic-desktop.md',kind:'call-notes',content:'# Synthetic linked call notes\n\nOriginal synthetic evidence.\n'})).json()).value;
    expect((await owner.request(`/api/v1/documents/${note.id}/call-links`,'POST',{expectedVersion:note.version,callId,expectedCallUpdatedAt:call.updatedAt,kind:'notes',action:'attach'})).status).toBe(200);
    await owner.request('/api/v1/documents','POST',{title:'Synthetic server reference',path:'knowledge/synthetic-reference.md',kind:'knowledge',content:'# Synthetic server reference\n'});
    const args=process.platform==='linux'&&process.env.CI?['--no-sandbox']:[];
    app=await _electron.launch({args:[...args,resolve('apps/desktop')],env:{PATH:process.env.PATH??'',HOME:process.env.HOME??'',DISPLAY:process.env.DISPLAY??'',XAUTHORITY:process.env.XAUTHORITY??'',OFE_SERVER_URL:backend.origin,OFE_CLIENT_PROFILE_DIR:profile,OFE_CLIENT_AUTOMATION:'1'}});
    await app.evaluate(({dialog,shell},paths)=>{
      Reflect.set(globalThis,'ofeNativeFixtureFolder',paths.folder);Reflect.set(globalThis,'ofeNativeFixtureFile',paths.file);Reflect.set(globalThis,'ofeNativeFixtureOpens',[]);Reflect.set(globalThis,'ofeNativeFixtureEditorUris',[]);
      dialog.showOpenDialog=async(...values:unknown[])=>{
        const options=values.at(-1),directory=typeof options==='object'&&options!==null&&'properties'in options&&Array.isArray(options.properties)&&options.properties.includes('openDirectory');
        const path=Reflect.get(globalThis,directory?'ofeNativeFixtureFolder':'ofeNativeFixtureFile');if(typeof path!=='string')throw new Error('Synthetic native picker fixture is missing; never open a real dialog.');
        return{canceled:false,filePaths:[path],bookmarks:[]};
      };
      shell.openPath=async path=>{const opened=Reflect.get(globalThis,'ofeNativeFixtureOpens');if(!Array.isArray(opened))throw new Error('Synthetic native opener fixture is missing; never launch a real editor.');opened.push(path);return'';};
      shell.openExternal=async url=>{const opened=Reflect.get(globalThis,'ofeNativeFixtureEditorUris');if(!Array.isArray(opened))throw new Error('Synthetic specialized editor fixture is missing; never launch a real editor.');opened.push(url);};
    },{folder,file:transcriptPath});
    await app.evaluate(({session})=>{Reflect.set(globalThis,'ofeNativeExternalRequests',[]);session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(details,callback)=>{const url=new URL(details.url),allowed=['127.0.0.1','localhost','[::1]'].includes(url.hostname);if(!allowed){const requests=Reflect.get(globalThis,'ofeNativeExternalRequests');if(Array.isArray(requests))requests.push(url.origin);}callback({cancel:!allowed});});});
    const page=await app.firstWindow(),pageErrors:string[]=[];page.on('pageerror',error=>pageErrors.push(error.message));
    if(captureNative){
      const context=z.object({codeCommit:z.string()}).parse(JSON.parse(await readFile(resolve('docs/ui-evidence/capture-context.json'),'utf8')));expect(context.codeCommit).toBe(execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim());
      const gallery=z.object({captures:z.array(z.object({id:z.string(),title:z.string(),page:z.string(),file:z.string(),kind:z.enum(['view','dialog','panel'])}))}).passthrough().parse(JSON.parse(await readFile(resolve('docs/ui-evidence/screenshots.json'),'utf8')));baseGallery=gallery;captureItems.push(...gallery.captures);
    }
    await page.getByLabel('Email',{exact:true}).fill('owner@example.test');await page.getByLabel('Password',{exact:true}).fill(backend.ownerPassword);await page.getByRole('button',{name:'Sign in',exact:true}).click();
    await expect(page.getByRole('heading',{name:'Overview',exact:true})).toBeVisible();expect(await page.evaluate(()=>window.fieldEngineerDesktop?.version)).toBe(1);
    expect(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().map(window=>({visible:window.isVisible(),focusable:window.isFocusable()})))).toEqual([{visible:false,focusable:false}]);
    await galleryNavigate(page,'vault');await page.getByRole('button',{name:'Synthetic server reference',exact:false}).click();await page.getByText('Native local Markdown folder and editor',{exact:true}).click();
    await page.getByRole('button',{name:'Choose local Markdown folder',exact:true}).click();const inventory=page.getByRole('combobox',{name:'Local Markdown inventory',exact:true});await expect(inventory).toBeVisible();await inventory.selectOption({index:1});
    await page.getByLabel('Native import title',{exact:true}).fill('Synthetic reviewed native import');await page.getByRole('checkbox',{name:/I reviewed this exact local text and authorize sharing it/}).check();
    if(captureNative)await galleryCapture(page,captureItems,'native-local-vault','Actual hidden native folder inventory and exact reviewed sharing scope with synthetic picker','vault',page.locator('details').filter({has:page.getByText('Native local Markdown folder and editor',{exact:true})}));
    await page.getByRole('button',{name:'Import reviewed local Markdown',exact:true}).click();
    await expect(page.getByRole('heading',{name:'Synthetic reviewed native import',exact:true})).toBeVisible();
    const imported=(await(await owner.request('/api/v1/documents')).json()).value.find((document:{title:string})=>document.title==='Synthetic reviewed native import');
    expect(imported.content).toContain('Original reviewed local content.');expect(imported.path).toBe('desktop-imports/synthetic-native.md');
    await page.getByText('Native local Markdown folder and editor',{exact:true}).click();await page.getByRole('button',{name:'Export selected server document to local folder',exact:true}).click();await expect(page.getByText('Current server content was exported and linked. Existing local edits were never overwritten.',{exact:true})).toBeVisible();
    await page.getByRole('button',{name:'Open selected local file in native editor',exact:true}).click();
    await expect.poll(()=>app!.evaluate(()=>Reflect.get(globalThis,'ofeNativeFixtureOpens'))).toEqual([await realpath(join(folder,imported.path))]);
    await page.getByRole('combobox',{name:'Native note editor',exact:false}).selectOption('vscode');await page.getByRole('button',{name:'Open selected local file in native editor',exact:true}).click();
    await expect.poll(()=>app!.evaluate(()=>Reflect.get(globalThis,'ofeNativeFixtureEditorUris'))).toHaveLength(1);
    await writeFile(join(folder,imported.path),'# Synthetic unsaved external edit\n');await page.getByRole('button',{name:'Export selected server document to local folder',exact:true}).click();await expect(page.getByRole('alert')).toContainText('Both versions were preserved');
    await page.getByRole('checkbox',{name:/If local content differs, explicitly export a separate/}).check();await page.getByRole('button',{name:'Export selected server document to local folder',exact:true}).click();await expect(page.getByRole('alert')).toHaveCount(0);expect(await readFile(join(folder,imported.path),'utf8')).toBe('# Synthetic unsaved external edit\n');
    if(captureNative)await galleryCapture(page,captureItems,'native-editor-mirror','Real scoped native mirror, default-editor action and keep-both conflict copy with a synthetic opener','vault',page.locator('details').filter({has:page.getByText('Native local Markdown folder and editor',{exact:true})}));
    await galleryNavigate(page,'engagements');await page.getByRole('button',{name:'Transcripts, prep and extraction',exact:true}).click();const workspace=page.getByRole('dialog',{name:'Call workspace: Synthetic desktop call',exact:true});await workspace.getByText('Native call documents and attachment relinking',{exact:true}).click();
    await workspace.getByRole('button',{name:'Choose local call-document folder',exact:true}).click();await workspace.getByRole('button',{name:'Open linked notes in native editor',exact:true}).click();await expect(workspace.getByText(/current linked document was safely mirrored and opened/)).toBeVisible();
    await workspace.getByRole('button',{name:'Choose or relink native transcript file',exact:true}).click();await workspace.getByRole('checkbox',{name:/I reviewed this exact local transcript and authorize attaching/}).check();await workspace.getByRole('button',{name:'Save reviewed native attachment',exact:true}).click();
    await expect(workspace.getByText('The exact local attachment is saved and linked to this call. Repeated content is deduplicated.',{exact:true})).toBeVisible();
    const sources=(await(await owner.request(`/api/v1/calls/${callId}/transcripts`)).json()).value;expect(sources).toHaveLength(1);expect(sources[0]).toMatchObject({content:transcript,sourceType:'upload',sourceRef:'synthetic-attachment.txt'});
    const moved=join(folder,'synthetic-moved-attachment.txt');await rename(transcriptPath,moved);await app.evaluate((_electron,path)=>{Reflect.set(globalThis,'ofeNativeFixtureFile',path);},moved);
    await workspace.getByRole('button',{name:'Choose or relink native transcript file',exact:true}).click();await workspace.getByRole('button',{name:'Relink matching file to selected saved transcript',exact:true}).click();await expect(workspace.getByText(/original source provenance was not changed/)).toBeVisible();await workspace.getByRole('button',{name:'Open saved transcript local attachment',exact:true}).click();
    await expect.poll(()=>app!.evaluate(()=>Reflect.get(globalThis,'ofeNativeFixtureOpens'))).toContain(await realpath(moved));expect((await(await owner.request(`/api/v1/calls/${callId}/transcripts`)).json()).value[0].sourceRef).toBe('synthetic-attachment.txt');
    if(captureNative)await galleryCapture(page,captureItems,'native-call-relink','Actual native note launch and moved-file relinking preserve saved call/customer/hash/provenance','engagements',workspace);
    await workspace.getByRole('button',{name:'Close dialog',exact:true}).click();
    const other=await apiFixture();try{await page.goto(other.url);expect(await page.evaluate(()=>typeof window.fieldEngineerDesktop)).toBe('undefined');}finally{await other.close();}
    await page.goto(backend.origin);await expect(page.getByRole('heading',{name:'Overview',exact:true})).toBeVisible();expect(await page.evaluate(()=>typeof window.require)).toBe('undefined');
    const state=(await(await owner.request('/api/v1/state')).json()).value,scope={userId:state.user.id,workspaceId:state.workspaceId};
    const diagnostic=await page.evaluate(async scope=>window.fieldEngineerDesktop?.diagnostics(scope),scope);expect(diagnostic?.ok).toBe(true);
    if(diagnostic?.ok){expect(diagnostic.value.logs.events.some(event=>event.code==='OFE_NATIVE_CONFLICT')).toBe(true);expect(JSON.stringify(diagnostic.value)).not.toContain(folder);}
    await page.getByRole('button',{name:'Sign out',exact:true}).click();await expect(page.getByRole('heading',{name:'Sign in to your workspace',exact:true})).toBeVisible();
    const denied=await page.evaluate(async scope=>window.fieldEngineerDesktop?.selectFile(scope,'markdown'),scope);expect(denied).toMatchObject({ok:false,error:{code:'OFE_NATIVE_AUTH'}});
    expect(await app.evaluate(()=>Reflect.get(globalThis,'ofeNativeExternalRequests'))).toEqual([]);expect(pageErrors).toEqual([]);
    if(captureNative){
      await writeFile(resolve('docs/ui-evidence/screenshots.json'),JSON.stringify({...baseGallery,capturedAt:new Date().toISOString(),nativeClient:true,captures:captureItems},null,2)+'\n');
      const validation=z.record(z.string(),z.unknown()).parse(JSON.parse(await readFile(resolve('docs/ui-evidence/capture-validation.json'),'utf8')));
      await writeFile(resolve('docs/ui-evidence/capture-validation.json'),JSON.stringify({...validation,captures:captureItems.length,nativeCaptures:3,nativeUncaughtPageErrors:0,nativeLiveExternalRequests:0},null,2)+'\n');
    }
  }finally{try{await app?.close();}finally{await backend.close();await rm(base,{recursive:true,force:true});}}
});
