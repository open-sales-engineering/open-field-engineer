import type {ReactNode} from 'react';
import {ChevronDown,Info,LockKeyhole} from 'lucide-react';

export function WorkspaceIntro({title,children,privateContent=false}:{title:string;children:ReactNode;privateContent?:boolean}){
  return <section className="workspace-intro"><details><summary><Info size={15} aria-hidden="true"/><span>{title}</span><ChevronDown size={14} aria-hidden="true"/></summary><div className="workspace-intro-copy">{children}</div></details>{privateContent&&<span className="private-label"><LockKeyhole size={12} aria-hidden="true"/>Private to you</span>}</section>;
}
