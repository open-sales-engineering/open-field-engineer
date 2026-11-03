export type AppearancePreference='system'|'light'|'dark';
interface AppearanceState{
  preference:AppearancePreference;
  resolved:'light'|'dark';
  error?:string;
}

const storageKey='ofe.appearance';
const system=window.matchMedia('(prefers-color-scheme: dark)');
const listeners=new Set<()=>void>();
function preference(value:string|null|undefined):AppearancePreference{
  if(value==='light'||value==='dark'||value==='system')return value;
  if(value)console.warn('[OFE_APPEARANCE] Ignored an invalid appearance preference.');
  return'system';
}
const resolve=(value:AppearancePreference)=>value==='system'?(system.matches?'dark':'light'):value;
const initial=preference(document.documentElement.dataset.appearance);
let state:AppearanceState={preference:initial,resolved:resolve(initial),error:document.documentElement.dataset.appearanceError};

function apply(value:AppearancePreference,error?:string){
  const resolved=resolve(value);
  const root=document.documentElement;
  root.dataset.appearance=value;
  root.dataset.theme=resolved;
  if(error)root.dataset.appearanceError=error;else delete root.dataset.appearanceError;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content',resolved==='dark'?'#101b25':'#f3f6f8');
  if(state.preference===value&&state.resolved===resolved&&state.error===error)return;
  state={preference:value,resolved,error};
  for(const listener of listeners)listener();
}

try{apply(preference(localStorage.getItem(storageKey)));}
catch{
  console.error('[OFE_APPEARANCE] Appearance storage could not be read.');
  apply(initial,'Appearance storage is unavailable. Changes apply to this window only.');
}

system.addEventListener('change',()=>{if(state.preference==='system')apply('system',state.error);});
window.addEventListener('storage',(event)=>{
  if(event.key===storageKey||event.key===null)apply(preference(event.newValue));
});

export function getAppearance(){return state;}
export function subscribeAppearance(listener:()=>void){
  listeners.add(listener);
  return()=>{listeners.delete(listener);};
}
export function setAppearance(value:AppearancePreference){
  let error:string|undefined;
  try{localStorage.setItem(storageKey,value);}
  catch{
    console.error('[OFE_APPEARANCE] Appearance preference could not be saved.');
    error='Appearance changed for this window but could not be saved.';
  }
  apply(value,error);
}
