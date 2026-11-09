import {ChevronRight} from 'lucide-react';
import {navigation,navigationGroups,type Page} from '../navigation';
import {isViewEnabled,uiPreferencesSchema,type UiPreferences} from '@ofe/contracts/domain';

export function SidebarNavigation({page,onNavigate,preferences,featurePreferences=uiPreferencesSchema.parse({})}:{page:Page;onNavigate(page:Page):void;preferences?:UiPreferences['navigation'];featurePreferences?:Pick<UiPreferences,'enableAllFeatures'|'experimentalFeatures'>}){
  const ordered=[...navigation].filter(entry=>isViewEnabled(entry.id,featurePreferences)&&!preferences?.items[entry.id]?.hidden).sort((a,b)=>(preferences?.items[a.id]?.order??navigation.findIndex(entry=>entry.id===a.id))-(preferences?.items[b.id]?.order??navigation.findIndex(entry=>entry.id===b.id)));
  const groups:{id:string;label:string;order:number}[]=navigationGroups.map((group,index)=>({...group,order:index}));
  for(const group of preferences?.groups??[]){const index=groups.findIndex(existing=>existing.id===group.id);if(index>=0)groups[index]=group;else groups.push(group);}
  groups.sort((a,b)=>a.order-b.order);
  const section=(entry:typeof navigation[number])=>preferences?.items[entry.id]?.group??('section'in entry?entry.section:'');
  const primary=(entry:typeof navigation[number])=>entry.id==='overview'||entry.id==='assistant';
  const item=({id,label,icon:Icon}:typeof navigation[number])=><button
    key={id} type="button" className={`nav-item${page===id?' active':''}`}
    aria-current={page===id?'page':undefined} onClick={()=>onNavigate(id)}
  ><Icon size={18} aria-hidden="true"/>{preferences?.items[id]?.label||label}</button>;
  return<nav aria-label="Main navigation" id="tour-navigation">
    {ordered.filter(primary).map(item)}
    {groups.map((group)=><details className="nav-group" data-section={group.id} key={group.id} open>
      <summary>{group.label}<ChevronRight className="nav-chevron" size={15} aria-hidden="true"/></summary>
      <ul className="nav-group-links" aria-label={group.label}>
        {ordered.filter((entry)=>!primary(entry)&&section(entry)===group.id).map((entry)=><li key={entry.id}>{item(entry)}</li>)}
      </ul>
    </details>)}
    {ordered.filter((entry)=>!section(entry)&&!primary(entry)).map(item)}
  </nav>;
}
