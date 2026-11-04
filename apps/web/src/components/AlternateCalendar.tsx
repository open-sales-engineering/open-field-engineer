import {useEffect,useState} from 'react';
import {z} from 'zod';
import {alternateCalendarSchema,discoveryStateSchema,type DiscoveryProfile} from '@ofe/contracts/domain';
import {client} from '../api';

export default function AlternateCalendar({start,timezone}:{start:string;timezone:string}){
  const [profiles,setProfiles]=useState<DiscoveryProfile[]>([]),[profileId,setProfileId]=useState(''),[results,setResults]=useState<z.infer<typeof alternateCalendarSchema>[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState('');
  useEffect(()=>{
    let active=true;void Promise.all([client.request('/discovery',discoveryStateSchema),client.request(`/calendars/alternates?start=${start}&timezone=${encodeURIComponent(timezone)}`,z.array(alternateCalendarSchema))]).then(([sources,results])=>{
      if(!active)return;if(sources.ok)setProfiles(sources.value.profiles.filter(profile=>profile.purpose==='meeting'&&!profile.accountId&&!profile.callId));else setError(sources.error.message);if(results.ok)setResults(results.value);else setError(results.error.message);
    });return()=>{active=false;};
  },[start,timezone]);
  async function read(){
    const profile=profiles.find(profile=>profile.id===profileId);if(!profile)return;setBusy(true);setError('');
    const result=await client.run({runId:crypto.randomUUID(),threadId:crypto.randomUUID(),prompt:'Read only this explicitly selected alternate calendar week with observed self participation.',connectorIds:[],workflow:'calendar-alternate',alternateCalendar:{profileId:profile.id,expectedVersion:profile.version,start,timezone}});
    setBusy(false);if(!result.ok){setError(result.error.message);return;}
    const loaded=await client.request(`/calendars/alternates?start=${start}&timezone=${encodeURIComponent(timezone)}`,z.array(alternateCalendarSchema));if(loaded.ok)setResults(loaded.value);else setError(loaded.error.message);
  }
  return <section className="panel panel-padding"><h3>Explicit alternate calendar source</h3><p className="help">Use an independently reviewed API/MCP meeting source when native calendar access is unavailable or not selected. This is a separate read-only source, never automatic retry after a native/API failure. It does not authorize focus writes or invitation responses.</p><a href="/?view=discovery">Configure a reviewed meeting source without customer/call overrides</a>{error&&<p role="alert" className="form-error">{error}</p>}<label>Reviewed alternate calendar profile<select value={profileId} onChange={event=>setProfileId(event.target.value)}><option value="">Choose an explicit read-only meeting source</option>{profiles.map(profile=><option key={profile.id} value={profile.id}>{profile.name}</option>)}</select></label><p>Selected scope: {start} / {timezone}. Every admitted meeting must explicitly include your authenticated email; source aliases are not guessed.</p><button type="button" className="button secondary" disabled={busy||!profileId} onClick={()=>{void read();}}>Read this alternate week with exact approval</button>
    {results.map(result=><article className="panel panel-padding" key={result.profileId}><h4>{result.sourceLabel} / {result.start} / {result.timezone}</h4><p className="help">{result.coverage}</p>{result.events.map(event=><p key={event.sourceId}><strong>{event.title}</strong><br/>{event.start} to {event.end}</p>)}{!result.events.length&&<p>No original self-participant meeting was returned in this bounded source window. This is not proof of complete calendar availability.</p>}</article>)}
  </section>;
}
