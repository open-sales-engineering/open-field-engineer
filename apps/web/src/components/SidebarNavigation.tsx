import {ChevronRight} from 'lucide-react';
import {navigation,navigationGroups,type Page} from '../navigation';

export function SidebarNavigation({page,onNavigate}:{page:Page;onNavigate(page:Page):void}){
  const primary=(entry:typeof navigation[number])=>entry.id==='overview'||entry.id==='assistant';
  const item=({id,label,icon:Icon}:typeof navigation[number])=><button
    key={id} type="button" className={`nav-item${page===id?' active':''}`}
    aria-current={page===id?'page':undefined} onClick={()=>onNavigate(id)}
  ><Icon size={18} aria-hidden="true"/>{label}</button>;
  return<nav aria-label="Main navigation">
    {navigation.filter(primary).map(item)}
    {navigationGroups.map((group)=><details className="nav-group" data-section={group.id} key={group.id} open>
      <summary>{group.label}<ChevronRight className="nav-chevron" size={15} aria-hidden="true"/></summary>
      <ul className="nav-group-links" aria-label={group.label}>
        {navigation.filter((entry)=>'section'in entry&&entry.section===group.id).map((entry)=><li key={entry.id}>{item(entry)}</li>)}
      </ul>
    </details>)}
    {navigation.filter((entry)=>!('section'in entry)&&!primary(entry)).map(item)}
  </nav>;
}
