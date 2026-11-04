import {z} from 'zod';
import {operatorActionSchema,operatorPlanSchema,operatorStatusSchema,type OperatorPlan,type OperatorStatus} from '@ofe/contracts/domain';

function element<K extends keyof HTMLElementTagNameMap>(id:string,tag:K):HTMLElementTagNameMap[K]{const value=document.getElementById(id);if(!value||value.tagName.toLowerCase()!==tag)throw new Error('The fixed operator interface is incomplete.');return value as HTMLElementTagNameMap[K];}
const error=element('error','p'),progress=element('progress','p'),login=element('login','section'),workspace=element('workspace','section'),token=element('token','input'),backup=element('backup','select'),download=element('download','a'),planPanel=element('plan','section'),passphrase=element('passphrase','input'),confirmation=element('confirmation','input'),sourceFenced=element('source-fenced','input');
let csrf='',status:OperatorStatus|undefined,plan:OperatorPlan|undefined,busy=false;
function failure(message:string){error.textContent=message;error.hidden=false;progress.textContent='The action did not complete. Inspect its recorded outcome before a new request.';}
async function request<T>(path:string,schema:z.ZodType<T>,body?:unknown){
  const response=await fetch(path,{method:body===undefined?'GET':'POST',credentials:'same-origin',cache:'no-store',headers:{...(body===undefined?{}:{'Content-Type':'application/json'}),...(csrf?{'X-OFE-Operator-CSRF':csrf}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});
  const result=z.discriminatedUnion('ok',[z.object({ok:z.literal(true),value:schema}),z.object({ok:z.literal(false),error:z.object({code:z.string(),message:z.string()})})]).parse(await response.json());
  if(!result.ok){if(result.error.code==='OFE_OPERATOR_AUTH'){csrf='';status=undefined;clearPlan();login.hidden=false;workspace.hidden=true;}throw new Error(`[${result.error.code}] ${result.error.message}`);}return result.value;
}
function details(target:HTMLElement,rows:[string,string][]){target.replaceChildren();for(const[label,value]of rows){const term=document.createElement('dt'),description=document.createElement('dd');term.textContent=label;description.textContent=value;target.append(term,description);}}
function clearPlan(){plan=undefined;planPanel.hidden=true;passphrase.value='';confirmation.value='';sourceFenced.checked=false;}
function render(){
  if(!status)return;
  login.hidden=true;workspace.hidden=false;
  details(element('status','dl'),[['Encrypted mount',`${status.storage.state}: LUKS2 ${status.storage.luksUuid}; device ${status.storage.device}; mount ${status.storage.mountId}`],['Installation',status.installationId??'Not initialized'],['Active generation',status.generationId??'None'],['Service state',status.running?'At least one protected service is running':'Protected services are stopped'],['Recovery gate',status.needsReview?'Quarantined: review and activation required':'No pending recovery activation']]);
  element('outcome','p').textContent=status.lastOutcome;
  element('limits','p').textContent=`Bounded full archives: ${status.maximumPlaintextBytes.toLocaleString()} plaintext bytes and ${status.maximumEntries.toLocaleString()} ordinary files/directories. Oversized, linked, foreign-owned or externally mounted data is refused, never omitted. Synthetic tests exercise actual archive encryption/quarantine with simulated Linux/Compose adapters, not a live operator deployment.`;
  const selected=backup.value;backup.replaceChildren(new Option('Select an exact encrypted archive',''));for(const item of status.backups)backup.add(new Option(`${item.createdAt} / ${item.id} / ${item.bytes} encrypted bytes`,item.id));if(status.backups.some(item=>item.id===selected))backup.value=selected;
  for(const button of document.querySelectorAll<HTMLButtonElement>('button[data-action]')){
    const action=operatorActionSchema.parse(button.dataset.action);
    button.disabled=busy||status.busy||(action==='initialize'?status.initialized:action==='restore'?!backup.value:!status.initialized)||status.needsReview&&['start','backup'].includes(action)||action==='activate'&&!status.needsReview;
  }
  download.hidden=!backup.value;if(backup.value){download.href=`/operator/archives/${encodeURIComponent(backup.value)}`;download.download=`${backup.value}.ofebkp`;}
}
async function refresh(){status=await request('/operator/status',operatorStatusSchema);render();}
async function run(action:()=>Promise<void>){
  if(busy)return;busy=true;error.hidden=true;render();progress.textContent='Running the bounded exact operator action. Do not retry an uncertain outcome.';
  try{await action();progress.textContent='Current operator state is ready for review.';}catch(cause){failure(cause instanceof Error?cause.message:'The operator action failed. No automatic retry occurred.');}finally{busy=false;render();}
}
element('login-form','form').addEventListener('submit',event=>{event.preventDefault();const input=token.value;token.value='';void run(async()=>{csrf=(await request('/operator/session',z.object({csrf:z.string()}),{token:input})).csrf;await refresh();});});
element('refresh','button').addEventListener('click',()=>{void run(async()=>{clearPlan();await refresh();});});
backup.addEventListener('change',()=>{clearPlan();render();});
for(const button of document.querySelectorAll<HTMLButtonElement>('button[data-action]'))button.addEventListener('click',()=>{void run(async()=>{
  if(!status)throw new Error('Refresh the exact deployment status first.');
  const action=operatorActionSchema.parse(button.dataset.action);plan=await request('/operator/plans',operatorPlanSchema,{action,expectedRevision:status.revision,...(action==='restore'?{backupId:backup.value}:{})});
  details(element('plan-details','dl'),[['Action',plan.action],['Exact confirmation',plan.confirmation],['Expires',plan.expiresAt],...(plan.installationId?[['Original installation',plan.installationId]as[string,string]]:[]),...(plan.sha256?[['Exact SHA-256',plan.sha256]as[string,string]]:[])]);
  const effects=element('effects','ol');effects.replaceChildren();for(const effect of plan.effects){const item=document.createElement('li');item.textContent=effect;effects.append(item);}
  confirmation.value='';passphrase.value='';sourceFenced.checked=false;element('passphrase-label','label').hidden=!plan.requiresPassphrase;passphrase.required=plan.requiresPassphrase;element('source-label','label').hidden=!plan.requiresSourceFenced;sourceFenced.required=plan.requiresSourceFenced;planPanel.hidden=false;confirmation.focus();
});});
element('cancel-plan','button').addEventListener('click',clearPlan);
element('execute-form','form').addEventListener('submit',event=>{event.preventDefault();void run(async()=>{
  const selected=plan;if(!selected)throw new Error('Prepare a current exact operator plan first.');
  const input={planId:selected.id,confirmation:confirmation.value,...(selected.requiresPassphrase?{passphrase:passphrase.value}:{}),sourceFenced:sourceFenced.checked};clearPlan();
  status=await request('/operator/executions',operatorStatusSchema,input);render();
});});
void(async()=>{try{csrf=(await request('/operator/session',z.object({csrf:z.string()}))).csrf;await refresh();progress.textContent='Current operator state is ready for review.';}catch(cause){if(cause instanceof Error&&cause.message.startsWith('[OFE_OPERATOR_AUTH]'))progress.textContent='Enter the one-time token from the trusted operator terminal.';else failure(cause instanceof Error?cause.message:'Operator session verification failed.');}})();
