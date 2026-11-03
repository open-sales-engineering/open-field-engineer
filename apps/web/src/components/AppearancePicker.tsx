import {useSyncExternalStore} from 'react';
import {Monitor,Moon,Sun} from 'lucide-react';
import {getAppearance,setAppearance,subscribeAppearance} from '../appearance';

export function AppearancePicker(){
  const appearance=useSyncExternalStore(subscribeAppearance,getAppearance);
  const Icon=appearance.preference==='system'?Monitor:appearance.resolved==='dark'?Moon:Sun;
  return<div className="appearance-picker">
    <label>
      <span className="appearance-label"><Icon size={15} aria-hidden="true"/>Appearance</span>
      <select value={appearance.preference} onChange={(event)=>{
        const value=event.target.value;
        if(value==='light'||value==='dark'||value==='system')setAppearance(value);
      }}>
        <option value="system">System</option><option value="light">Light</option><option value="dark">Dark</option>
      </select>
    </label>
    {appearance.error&&<p className="appearance-error" role="alert">{appearance.error}</p>}
  </div>;
}
