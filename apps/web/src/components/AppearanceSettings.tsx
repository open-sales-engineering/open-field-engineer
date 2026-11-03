import {useSyncExternalStore} from 'react';
import {Moon} from 'lucide-react';
import {getAppearance,setAppearance,subscribeAppearance} from '../appearance';

export function AppearanceSettings(){
  const appearance=useSyncExternalStore(subscribeAppearance,getAppearance);
  return<section className="panel" aria-labelledby="appearance-heading">
    <div className="panel-heading"><h3 id="appearance-heading">Appearance</h3></div>
    <div className="settings-content appearance-settings">
      <label className="theme-switch">
        <span><Moon size={18} aria-hidden="true"/>Dark mode</span>
        <input type="checkbox" role="switch" checked={appearance.resolved==='dark'}
          onChange={(event)=>setAppearance(event.target.checked?'dark':'light')}/>
      </label>
      <div className="appearance-reset"><p className="help">{appearance.preference==='system'?'Following your system appearance.':'Appearance is saved for this browser or desktop profile.'}</p>
        {appearance.preference!=='system'&&<button className="text-button" type="button" onClick={()=>setAppearance('system')}>Use system appearance</button>}
      </div>
      {appearance.error&&<p className="form-error" role="alert">{appearance.error}</p>}
    </div>
  </section>;
}
