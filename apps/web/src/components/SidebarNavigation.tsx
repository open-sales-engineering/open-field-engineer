import {useState} from 'react';
import {ChevronRight,LockKeyhole} from 'lucide-react';
import {navigation,navigationGroups,privatePages,type Page} from '../navigation';
import {isViewEnabled,uiPreferencesSchema,type UiPreferences} from '@ofe/contracts/domain';

export function SidebarNavigation({page,onNavigate,preferences,featurePreferences=uiPreferencesSchema.parse({})}:{page:Page;onNavigate(page:Page):void;preferences?:UiPreferences['navigation'];featurePreferences?:Pick<UiPreferences,'enableAllFeatures'|'experimentalFeatures'>}){
  const [layout,setLayout]=useState<{collapsed:string[];error?:string}>(()=>{
    try{
      const saved=localStorage.getItem('ofe.navigation.collapsed');
      const parsed:unknown=saved?JSON.parse(saved):[];
      if(!Array.isArray(parsed)||!parsed.every((id):id is string=>typeof id==='string'))throw new Error('Invalid navigation layout.');
      return{collapsed:parsed};
    }catch(error){console.error('[OFE_NAVIGATION_STORAGE] Could not restore navigation layout.',error);return{collapsed:[],error:'Navigation layout could not be restored on this device.'};}
  });
  const ordered=[...navigation].filter(entry=>isViewEnabled(entry.id,featurePreferences)&&!preferences?.items[entry.id]?.hidden).sort((a,b)=>(preferences?.items[a.id]?.order??navigation.findIndex(entry=>entry.id===a.id))-(preferences?.items[b.id]?.order??navigation.findIndex(entry=>entry.id===b.id)));
  const groups:{id:string;label:string;order:number}[]=navigationGroups.map((group,index)=>({...group,order:index}));
  for(const group of preferences?.groups??[]){const index=groups.findIndex(existing=>existing.id===group.id);if(index>=0)groups[index]=group;else groups.push(group);}
  groups.sort((a,b)=>a.order-b.order);
  const section=(entry:typeof navigation[number])=>preferences?.items[entry.id]?.group??('section'in entry?entry.section:'');
  const primary=(entry:typeof navigation[number])=>entry.id==='overview'||entry.id==='assistant'||entry.id==='runs'&&!preferences?.items.runs?.group;
  const pinned=(entry:typeof navigation[number])=>entry.id==='settings'&&!preferences?.items.settings?.group;
  function toggle(group:string,open:boolean){
    if(open===!layout.collapsed.includes(group))return;
    const collapsed=open?layout.collapsed.filter(id=>id!==group):[...layout.collapsed,group];
    try{localStorage.setItem('ofe.navigation.collapsed',JSON.stringify(collapsed));setLayout({collapsed});}
    catch(error){console.error('[OFE_NAVIGATION_STORAGE] Could not save navigation layout.',error);setLayout({collapsed,error:'Navigation layout could not be saved on this device.'});}
  }
  const item=({id,label,icon:Icon}:typeof navigation[number])=><button
    key={id} type="button" className={`nav-item${page===id?' active':''}`} aria-label={preferences?.items[id]?.label||label}
    aria-describedby={privatePages.has(id)?`navigation-private-${id}`:undefined}
    aria-current={page===id?'page':undefined} onClick={()=>onNavigate(id)}
  ><Icon size={17} aria-hidden="true"/><span>{preferences?.items[id]?.label||label}</span>{privatePages.has(id)&&<><LockKeyhole className="nav-private" size={12} aria-hidden="true"/><span className="sr-only" id={`navigation-private-${id}`}>Private to you</span></>}</button>;
  return<nav aria-label="Main navigation" id="tour-navigation">
    <div className="nav-primary">{ordered.filter(primary).map(item)}</div>
    <div className="nav-sections">{groups.filter(group=>ordered.some(entry=>!primary(entry)&&!pinned(entry)&&section(entry)===group.id)).map((group)=><details className="nav-group" data-section={group.id} key={group.id} open={!layout.collapsed.includes(group.id)} onToggle={event=>toggle(group.id,event.currentTarget.open)}>
      <summary>{group.label}<ChevronRight className="nav-chevron" size={15} aria-hidden="true"/></summary>
      <ul className="nav-group-links" aria-label={group.label}>
        {ordered.filter((entry)=>!primary(entry)&&!pinned(entry)&&section(entry)===group.id).map((entry)=><li key={entry.id}>{item(entry)}</li>)}
      </ul>
    </details>)}
    {ordered.filter((entry)=>!section(entry)&&!primary(entry)&&!pinned(entry)).map(item)}
    {layout.error&&<p className="navigation-error" role="status">{layout.error}</p>}</div>
    <div className="nav-footer">{ordered.filter(pinned).map(item)}</div>
  </nav>;
}
