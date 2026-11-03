import {z} from 'zod';
import type {ProviderConfig} from '@ofe/contracts';

export function CredentialFields({mode,setMode,environment,setEnvironment,apiKey,setApiKey,stored,secure,busy,allowNone}:{
  mode:ProviderConfig['keyMode'];setMode(mode:ProviderConfig['keyMode']):void;
  environment:string;setEnvironment(value:string):void;apiKey:string;setApiKey(value:string):void;
  stored:boolean;secure:boolean;busy:boolean;allowNone:boolean;
}){
  return<>
    <label>Credential source<select value={mode} disabled={busy} onChange={event=>setMode(z.enum(['stored','environment','none']).parse(event.target.value))}>
      <option value="stored" disabled={!secure}>Server-encrypted key</option><option value="environment">Server-allowlisted environment key (administrator only)</option>{allowNone&&<option value="none">No key</option>}
    </select></label>
    {mode==='stored'&&<label>{stored?'Replace API key (leave blank to keep saved key)':'API key'}<input type="password" autoComplete="new-password" spellCheck={false} value={apiKey} onChange={event=>setApiKey(event.target.value)} required={!stored} disabled={busy} maxLength={4096}/></label>}
    {mode==='environment'&&<label>Environment variable name<input value={environment} onChange={event=>setEnvironment(event.target.value)} pattern="[A-Z][A-Z0-9_]*" required maxLength={100} disabled={busy}/><span className="help">Set the variable before starting the app. Its value is never returned to the UI.</span></label>}
    {!secure&&<p className="help warning-text">Server credential encryption is unavailable. Contact the server administrator.</p>}
  </>;
}
