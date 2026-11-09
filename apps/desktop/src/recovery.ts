import type {RecoveryBridge,CustodyProfile,OfflineSnapshot,UpdateState} from '@ofe/contracts/domain';
declare global{interface Window{readonly fieldEngineerRecovery?:RecoveryBridge;}}
const api=window.fieldEngineerRecovery;
function element<T extends HTMLElement>(id:string,guard:(value:HTMLElement)=>value is T):T{const value=document.getElementById(id);if(!value||!guard(value))throw new Error('Protected recovery UI is incomplete.');return value;}
const input=(id:string)=>element(id,(value):value is HTMLInputElement=>value instanceof HTMLInputElement);
const select=(id:string)=>element(id,(value):value is HTMLSelectElement=>value instanceof HTMLSelectElement);
const button=(id:string)=>element(id,(value):value is HTMLButtonElement=>value instanceof HTMLButtonElement);
const text=(id:string)=>element(id,(value):value is HTMLElement=>value instanceof HTMLElement);
const form=(id:string)=>element(id,(value):value is HTMLFormElement=>value instanceof HTMLFormElement);
const profileSelect=select('profile');
let profiles:CustodyProfile[]=[],records:{title:string;content:string}[]=[],page=0,busy=false;
let updateState:UpdateState|undefined;
function message(value:string,error=false){text(error?'error':'status').textContent=value;text('error').hidden=!error;}
function current(){return profiles.find(profile=>profile.id===profileSelect.value);}
function controls(){const profile=current();button('offline').disabled=busy||!profile||profile.locked||!profile.snapshotAt;button('connect').disabled=busy||!profile||profile.locked;for(const value of['refresh','signin'])button(value).disabled=busy;button('lock').disabled=!api;updateControls();}
function info(){const profile=current();text('hint').textContent=profile?`Hint: ${profile.hint||'No hint saved'}. ${profile.locked?'Locked':'Unlocked'}; profile version ${profile.version}.`: 'No protected offline profile has been captured on this device.';controls();}
async function load(id?:string){
  if(!api){message('The protected native recovery bridge is unavailable. Restart this installed client.',true);return;}
  const result=await api.profiles();if(!result.ok){message(result.error.message,true);return;}
  profiles=result.value;profileSelect.replaceChildren();
  for(const profile of profiles){const option=document.createElement('option');option.value=profile.id;option.textContent=`${profile.scope.origin} / workspace ${profile.scope.workspaceId.slice(0,8)} / ${profile.snapshotAt?'saved copy':'no saved copy'}`;profileSelect.append(option);}
  if(id&&profiles.some(profile=>profile.id===id))profileSelect.value=id;info();message(profiles.length?'Local data remains encrypted until the original profile is unlocked.':'No saved offline copy. You can reopen server sign-in without local data.');
}
async function run(action:()=>Promise<void>){if(busy)return;busy=true;controls();try{await action();}catch{message('The protected native operation could not complete. Preserve the encrypted profile and inspect source-safe diagnostics.',true);}finally{busy=false;controls();}}
function showKit(kit?:string){if(!kit)return;const field=element('kit',(value):value is HTMLTextAreaElement=>value instanceof HTMLTextAreaElement);field.value=kit;text('kit-panel').hidden=false;}
profileSelect.addEventListener('change',()=>{text('snapshot-panel').hidden=true;records=[];text('record-content').textContent='';info();});
button('refresh').addEventListener('click',()=>{void run(()=>load(profileSelect.value));});
form('unlock').addEventListener('submit',event=>{event.preventDefault();const profile=current(),secret=input('passphrase').value;input('passphrase').value='';if(!profile||!api){message('Choose a protected profile.',true);return;}void run(async()=>{const result=await api.unlock(profile.id,secret);if(!result.ok){message(result.error.message,true);return;}await load(profile.id);message('Local profile unlocked. Offline viewing is read-only and sends nothing to the server.');});});
form('recover').addEventListener('submit',event=>{
  event.preventDefault();const profile=current(),kit=input('recovery-kit').value,passphrase=input('new-passphrase').value,repeat=input('repeat-passphrase').value,hint=input('new-hint').value;
  for(const id of['recovery-kit','new-passphrase','repeat-passphrase'])input(id).value='';
  if(!profile||!api){message('Choose the original protected profile.',true);return;}if(passphrase!==repeat){message('The new passphrases do not match.',true);return;}
  void run(async()=>{const result=await api.recover(profile.id,profile.version,kit,passphrase,hint);if(!result.ok){message(result.error.message,true);return;}await load(profile.id);showKit(result.value.recoveryKit);message('The active local profile was recovered. Its previous recovery kit is no longer accepted by this active version.');});
});
button('kit-saved').addEventListener('click',()=>{element('kit',(value):value is HTMLTextAreaElement=>value instanceof HTMLTextAreaElement).value='';text('kit-panel').hidden=true;});
function renderRecords(){
  const query=input('search').value.toLowerCase(),visible=records.filter(record=>`${record.title}\n${record.content}`.toLowerCase().includes(query)),start=page*100,list=select('record');list.replaceChildren();
  for(const[index,record]of visible.slice(start,start+100).entries()){const option=document.createElement('option');option.value=String(start+index);option.textContent=record.title;list.append(option);}
  text('record-count').textContent=`${visible.length} matching saved records; showing ${visible.length?start+1:0}-${Math.min(start+100,visible.length)}. No original data was truncated.`;
  button('previous').disabled=page===0;button('next').disabled=start+100>=visible.length;
  const selected=visible[Number(list.value)];text('record-title').textContent=selected?.title??'No matching saved record';text('record-content').textContent=selected?.content??'';
}
function showSnapshot(snapshot:OfflineSnapshot){
  const workspace=snapshot.workspace;records=[
    ...workspace.accounts.map(value=>({title:`Customer / ${value.name}`,content:JSON.stringify(value,null,2)})),
    ...workspace.engagements.map(value=>({title:`Call / ${value.title}`,content:JSON.stringify(value,null,2)})),
    ...workspace.opportunities.map(value=>({title:`Opportunity / ${value.name}`,content:JSON.stringify(value,null,2)})),
    ...workspace.tasks.map(value=>({title:`Next step / ${value.title}`,content:JSON.stringify(value,null,2)})),
    ...workspace.artifacts.map(value=>({title:`Saved draft / ${value.title}`,content:value.content})),
    ...workspace.threads.map(value=>({title:`${value.purpose==='career'?'Private Career':'Work'} conversation / ${value.title}`,content:value.messages.map(message=>`${message.role}:\n${message.content}`).join('\n\n')})),
    ...snapshot.documents.map(value=>({title:`Saved Markdown / ${value.title}`,content:value.content})),
  ];
  text('snapshot-scope').textContent=`Captured ${snapshot.capturedAt}, revision ${workspace.revision}, original server ${snapshot.scope.origin}. ${snapshot.coverage}`;text('snapshot-panel').hidden=false;page=0;renderRecords();
}
select('record').addEventListener('change',()=>{
  const query=input('search').value.toLowerCase(),visible=records.filter(record=>`${record.title}\n${record.content}`.toLowerCase().includes(query)),value=visible[Number(select('record').value)];
  text('record-title').textContent=value?.title??'';text('record-content').textContent=value?.content??'';
});
input('search').addEventListener('input',()=>{page=0;renderRecords();});button('previous').addEventListener('click',()=>{page=Math.max(0,page-1);renderRecords();});button('next').addEventListener('click',()=>{page++;renderRecords();});
button('offline').addEventListener('click',()=>{const profile=current();if(!profile||!api)return;void run(async()=>{const result=await api.snapshot(profile.id);if(result.ok){showSnapshot(result.value);message('Showing authenticated saved offline data only. No network request or write was made.');}else message(result.error.message,true);});});
button('connect').addEventListener('click',()=>{const profile=current();if(!profile||!api)return;void run(async()=>{const result=await api.connect(profile.id);if(!result.ok)message(result.error.message,true);});});
button('signin').addEventListener('click',()=>{if(api)void run(async()=>{const result=await api.connect();if(!result.ok)message(result.error.message,true);});});
button('lock').addEventListener('click',()=>{if(api){records=[];text('record-content').textContent='';text('snapshot-panel').hidden=true;void api.lock().then(result=>{if(!result.ok)message(result.error.message,true);});}});
function updateControls(){
  const preview=updateState?.preview,configured=updateState?.configured===true,verified=updateState?.stage==='verified',active=busy||Boolean(updateState&&['checking','downloading','extracting','staging','restarting'].includes(updateState.stage));
  const recoverable=updateState?.installation&&!['accepted','rolled-back'].includes(updateState.installation.state)&&typeof api?.updates.recover==='function';
  button('update-check').disabled=active||!configured;button('update-download').disabled=active||!preview||updateState?.stage!=='available';button('update-install').disabled=active||!verified||!input('update-confirm').checked;input('update-confirm').disabled=active||!verified;button('update-cancel').disabled=!active||updateState?.stage==='restarting';
  text('update-recovery-panel').hidden=!recoverable;input('update-recover-confirm').disabled=active;button('update-recover').disabled=active||!recoverable||!input('update-recover-confirm').checked;
}
function updateInfo(value:UpdateState){
  if(updateState?.preview?.id!==value.preview?.id||updateState?.preview?.sha256!==value.preview?.sha256)input('update-confirm').checked=false;
  if(updateState?.installation?.id!==value.installation?.id||updateState?.installation?.state!==value.installation?.state)input('update-recover-confirm').checked=false;
  updateState=value;const status=`${value.stage}: ${value.message}`;if(text('update-status').textContent!==status)text('update-status').textContent=status;
  const archive=value.preview?.delivery==='archive';button('update-download').textContent=archive?'Download and verify exact app archive':'Download and verify exact installer';button('update-install').textContent=archive?'Replace verified client and restart':'Request exact verified installer';
  text('update-confirm-label').textContent=archive?'Confirm this exact release/digest and additional native dialog; replace only this client, retain its verified previous copy and restart without changing profiles or jobs':'Confirm this exact release/digest and additional native dialog; open the OS installer for manual completion without automatic self-replacement';
  text('update-preview').textContent=value.preview?`Exact release ${value.preview.version}; ${value.preview.bytes} bytes; SHA-256 ${value.preview.sha256}. ${value.trust?.client??''}; TUF root ${value.trust?.rootVersion??'not refreshed'}.`:'';
  text('update-installation').textContent=value.installation?`Attempt ${value.installation.id}: ${value.installation.state}; previous ${value.installation.previousVersion}; attempted ${value.installation.version}; healthy restart ${value.installation.restartConfirmed?'confirmed':'not confirmed'}.`:'';
  text('update-progress-panel').hidden=!value.progress;
  const progress=document.getElementById('update-progress');
  if(progress instanceof HTMLProgressElement&&value.progress){progress.max=value.progress.total;progress.value=value.progress.completed;text('update-progress-detail').textContent=`${value.progress.phase}: ${value.progress.completed}/${value.progress.total} ${value.progress.unit}. A completed phase is not proof of installation.`;}
  updateControls();
}
button('update-check').addEventListener('click',()=>{if(api)void run(async()=>{const result=await api.updates.check();if(result.ok)updateInfo(result.value);else message(result.error.message,true);});});
button('update-download').addEventListener('click',()=>{const preview=updateState?.preview;if(api&&preview)void run(async()=>{const result=await api.updates.download(preview.id);if(result.ok)updateInfo(result.value);else message(result.error.message,true);});});
input('update-confirm').addEventListener('change',updateControls);
button('update-install').addEventListener('click',()=>{const preview=updateState?.preview;if(api&&preview&&input('update-confirm').checked)void run(async()=>{const result=await api.updates.install(preview.id,preview.sha256);if(result.ok)updateInfo(result.value);else message(result.error.message,true);});});
button('update-cancel').addEventListener('click',()=>{if(api)void api.updates.cancel().then(result=>{if(!result.ok)message(result.error.message,true);});});
input('update-recover-confirm').addEventListener('change',updateControls);
button('update-recover').addEventListener('click',()=>{const installation=updateState?.installation;if(api&&installation&&input('update-recover-confirm').checked)void run(async()=>{const result=await api.updates.recover(installation.id);if(result.ok)updateInfo(result.value);else message(result.error.message,true);});});
void load();
let updateReading=false;
async function refreshUpdateStatus(){
  if(!api||updateReading)return;updateReading=true;
  try{const result=await api.updates.status();if(result.ok)updateInfo(result.value);else message(result.error.message,true);}
  catch{console.error('[OFE_UPDATE_STATUS] Protected native update status could not be collected.');message('Native installation status is unavailable. Preserve the journal and inspect local diagnostics.',true);}
  finally{updateReading=false;}
}
void refreshUpdateStatus();const updateTimer=setInterval(()=>{void refreshUpdateStatus();},1000);window.addEventListener('beforeunload',()=>clearInterval(updateTimer),{once:true});
