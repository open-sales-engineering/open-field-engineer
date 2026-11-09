import {useEffect,useId,useRef,useState} from 'react';
import {ChevronDown,type LucideIcon} from 'lucide-react';

interface MenuAction {
  label:string;
  onSelect():void;
  icon?:LucideIcon;
  disabled?:boolean;
  danger?:boolean;
}

export function ActionMenu({label,actions,icon:Icon}:{label:string;actions:MenuAction[];icon?:LucideIcon}){
  const ref=useRef<HTMLDetailsElement>(null);
  const contentId=useId();
  const [open,setOpen]=useState(false);
  useEffect(()=>{
    const dismiss=(event:PointerEvent)=>{
      if(event.target instanceof Node&&ref.current?.open&&!ref.current.contains(event.target))ref.current.open=false;
    };
    const escape=(event:KeyboardEvent)=>{
      if(event.key!=='Escape'||!ref.current?.open)return;
      event.preventDefault();event.stopPropagation();ref.current.open=false;ref.current.querySelector('summary')?.focus();
    };
    document.addEventListener('pointerdown',dismiss);
    document.addEventListener('keydown',escape);
    return()=>{document.removeEventListener('pointerdown',dismiss);document.removeEventListener('keydown',escape);};
  },[]);
  return <details className="action-menu" ref={ref} onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary className="button secondary" role="button" aria-label={label} aria-expanded={open} aria-controls={contentId}>{Icon&&<Icon size={16} aria-hidden="true"/>}<span>{label}</span><ChevronDown size={14} aria-hidden="true"/></summary>
    <div className="action-menu-content" id={contentId}>
      {actions.map(({label:action,onSelect,icon:ActionIcon,disabled,danger})=><button key={action} type="button" className={`action-menu-item${danger?' destructive':''}`} disabled={disabled} onClick={()=>{
        if(ref.current)ref.current.open=false;
        ref.current?.querySelector('summary')?.focus();onSelect();
      }}>{ActionIcon&&<ActionIcon size={16} aria-hidden="true"/>}{action}</button>)}
    </div>
  </details>;
}
