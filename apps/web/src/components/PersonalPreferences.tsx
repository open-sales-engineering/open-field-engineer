import {useState,type FormEvent} from 'react';
import {uiExperienceSchema,uiPreferencesSchema,shortcutActions,featureDefinitions,type UiExperience} from '@ofe/contracts/domain';
import {navigation,navigationGroups} from '../navigation';
import {client} from '../api';
import {personaHides,personaView} from '../personas';
import {PersonaPicker} from './PersonaPicker';

export function PersonalPreferences({experience,onChange,onSetup,onTour}:{experience:UiExperience;onChange(experience:UiExperience):void;onSetup():void;onTour():void}){
  const [draft,setDraft]=useState(experience.settings),[busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('');
  const [baseVersion,setBaseVersion]=useState(experience.version);
  async function save(event:FormEvent){
    event.preventDefault();setBusy(true);setError('');setMessage('');
    const result=await client.request('/experience',uiExperienceSchema,'PUT',{settings:draft,expectedVersion:baseVersion});
    setBusy(false);if(result.ok){onChange(result.value);setDraft(result.value.settings);setBaseVersion(result.value.version);setMessage('Personal navigation and shortcuts saved.');}else setError(result.error.message);
  }
  async function reload(){
    const result=await client.request('/experience',uiExperienceSchema);if(result.ok){onChange(result.value);setDraft(result.value.settings);setBaseVersion(result.value.version);setError('');}else setError(result.error.message);
  }
  const groups=[...navigationGroups.map((group,index)=>({...group,order:index})),...draft.navigation.groups.filter(group=>!navigationGroups.some(defaultGroup=>defaultGroup.id===group.id))];
  const experiments=navigation.filter(page=>featureDefinitions[page.id].maturity==='experimental');
  const persona=personaView(draft);
  function roleVisibility(){
    setDraft(value=>{
      const items={...value.navigation.items};
      for(const page of navigation){const item=items[page.id];if(item?.hidden!==undefined)items[page.id]={...item,hidden:undefined};}
      return{...value,navigation:{...value.navigation,items}};
    });
  }
  return <section className="panel" id="settings-personal"><div className="panel-heading"><h3>Your role, navigation, keyboard and onboarding</h3><span className="tag">Owner-private</span></div><form className="form-stack" onSubmit={event=>{void save(event);}}>
    {error&&<p role="alert" className="form-error">{error}</p>}{message&&<p role="status">{message}</p>}
    <PersonaPicker legend="Your role" value={draft.persona} disabled={busy} onChange={value=>setDraft(current=>({...current,persona:value}))}/>
    <div className="row-actions"><button type="button" className="text-button" disabled={busy} onClick={roleVisibility}>Show and hide destinations by role defaults</button><span className="help">Clears your individual show/hide choices. Labels, order and groups stay as you set them.</span></div>
    <fieldset className="commercial-fields"><legend>Feature releases</legend>
      <label className="check-label"><input type="checkbox" role="switch" checked={draft.enableAllFeatures} disabled={busy} onChange={event=>setDraft(value=>({...value,enableAllFeatures:event.target.checked}))}/>Enable all features by default</label>
      <p className="help">Automatically enable current and future graduated features. Experimental features require their own explicit opt-in. Navigation customizations, permissions, credentials and execution approvals do not change.</p>
      {experiments.map(page=><label className="check-label" key={page.id}><input type="checkbox" checked={draft.experimentalFeatures.includes(page.id)} disabled={busy} onChange={event=>setDraft(value=>({...value,experimentalFeatures:event.target.checked?[...value.experimentalFeatures,page.id]:value.experimentalFeatures.filter(id=>id!==page.id)}))}/>Enable experimental {page.label}</label>)}
      {!experiments.length&&<p className="help">No experimental features are currently offered. Existing features are graduated and remain available.</p>}
    </fieldset>
    <div className="row-actions"><button type="button" className="button secondary" onClick={onSetup}>Resume guided setup</button><button type="button" className="button secondary" onClick={onTour}>Replay product tour</button><button type="button" className="text-button" onClick={()=>{void reload();}}>Reload saved preferences</button><button type="button" className="text-button" onClick={()=>setDraft(uiPreferencesSchema.parse({}))}>Reset draft to defaults</button></div>
    <details><summary>Rename/reorder navigation groups</summary>{groups.map(group=>{const current=draft.navigation.groups.find(row=>row.id===group.id)??group;return <div className="form-row" key={group.id}><label>{group.id} group name<input maxLength={80} value={current.label} onChange={event=>setDraft(value=>({...value,navigation:{...value.navigation,groups:[...value.navigation.groups.filter(row=>row.id!==group.id),{...current,label:event.target.value}]}}))}/></label><label>{group.id} group order<input type="number" min={0} max={1000} value={current.order} onChange={event=>setDraft(value=>({...value,navigation:{...value.navigation,groups:[...value.navigation.groups.filter(row=>row.id!==group.id),{...current,order:Number(event.target.value)}]}}))}/></label></div>;})}<button type="button" className="button secondary" onClick={()=>setDraft(value=>({...value,navigation:{...value.navigation,groups:[...value.navigation.groups,{id:`group-${value.navigation.groups.length+1}`,label:'New group',order:groups.length}]}}))}>Add navigation group</button></details>
    <details><summary>Rename, reorder, hide and regroup destinations</summary>{navigation.map((page,index)=>{const item=draft.navigation.items[page.id]??{};const label=persona.defaultLabel(page.id),hidden=personaHides(page.id,draft);const set=(change:Partial<typeof item>)=>setDraft(value=>({...value,navigation:{...value.navigation,items:{...value.navigation.items,[page.id]:{...item,...change}}}}));return <fieldset className="form-row" key={page.id}><legend>{label}</legend><label>Navigation label for {label}<input maxLength={80} value={item.label??''} placeholder={label} onChange={event=>set({label:event.target.value})}/></label><label>Order for {label}<input type="number" min={0} max={1000} value={item.order??index} onChange={event=>set({order:Number(event.target.value)})}/></label><label>Group for {label}<select value={item.group??('section'in page?page.section:'')} disabled={page.id==='overview'||page.id==='assistant'} onChange={event=>set({group:event.target.value})}><option value="">Ungrouped</option>{groups.map(group=><option key={group.id} value={group.id}>{draft.navigation.groups.find(row=>row.id===group.id)?.label??group.label}</option>)}</select></label><label className="check-label"><input type="checkbox" checked={hidden} disabled={['overview','assistant','settings'].includes(page.id)} onChange={event=>set({hidden:event.target.checked})}/>Hide {label}{item.hidden===undefined&&hidden&&<span className="help"> (role default)</span>}</label></fieldset>;})}</details>
    <details><summary>Application keyboard shortcuts</summary><p className="help">Navigation only, never external writes. Inputs and open dialogs are ignored. Reserved browser/OS shortcuts are rejected. Use a modified combination such as Alt+Shift+C.</p>{shortcutActions.map(action=><label key={action}>Shortcut for {action}<input maxLength={80} value={draft.shortcuts[action]??''} placeholder="Disabled" onChange={event=>setDraft(value=>({...value,shortcuts:{...value.shortcuts,[action]:event.target.value}}))}/></label>)}</details>
    <label>Toast countdown (seconds, 0 keeps it visible)<input type="number" min={0} max={120} value={draft.toastSeconds} onChange={event=>setDraft(value=>({...value,toastSeconds:Number(event.target.value)}))}/></label>
    <p className="help">Changing navigation or shortcuts does not change workspace permissions. Dashboard widget/layout customization is not part of these controls.</p><button type="submit" className="button" disabled={busy}>{busy?'Saving...':'Save personal preferences'}</button>
  </form></section>;
}
