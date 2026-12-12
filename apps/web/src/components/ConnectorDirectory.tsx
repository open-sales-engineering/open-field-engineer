import {useState} from 'react';
import {connectorCategories,connectorDirectory,connectorTiers,type ConnectorAuthentication,type ConnectorCategory,type ConnectorDirectoryId,type ConnectorSummary,type ConnectorTier} from '@ofe/contracts';

export const authenticationLabels:Record<ConnectorAuthentication,string>={
  dynamic:'OAuth sign-in, automatic registration',
  registered:'OAuth with your registered client',
  token:'Bearer token',
};
const tiers=Object.keys(connectorTiers).map(Number) as ConnectorTier[];
const categories=Object.keys(connectorCategories) as ConnectorCategory[];

export function ConnectorDirectory({connectors,disabled,onConnect}:{connectors:ConnectorSummary[];disabled:boolean;onConnect(id:ConnectorDirectoryId):void}){
  const [query,setQuery]=useState('');
  const [tier,setTier]=useState<ConnectorTier|0>(0);
  const [category,setCategory]=useState<ConnectorCategory|''>('');
  const words=query.toLowerCase().split(/\s+/).filter(Boolean);
  const visible=connectorDirectory.filter(entry=>(!tier||entry.tier===tier)&&(!category||entry.category===category)&&
    words.every(word=>`${entry.name} ${entry.description} ${connectorCategories[entry.category]}`.toLowerCase().includes(word)));
  const used=categories.filter(id=>connectorDirectory.some(entry=>entry.category===id));
  return <>
    <div className="directory-filters">
      <label>Search connectors<input type="search" value={query} placeholder="Name, purpose or category" onChange={event=>setQuery(event.target.value)}/></label>
      <label>Tier<select value={tier} onChange={event=>setTier(Number(event.target.value) as ConnectorTier|0)}><option value={0}>All tiers</option>{tiers.map(id=><option key={id} value={id}>{connectorTiers[id]}</option>)}</select></label>
      <label>Category<select value={category} onChange={event=>setCategory(event.target.value as ConnectorCategory|'')}><option value="">All categories</option>{used.map(id=><option key={id} value={id}>{connectorCategories[id]}</option>)}</select></label>
    </div>
    <p className="help" role="status">{visible.length} of {connectorDirectory.length} connectors. Each one is the vendor's own hosted MCP server. Nothing connects until you save, sign in and allow tools.</p>
    <div className="preset-grid directory-grid">
      {visible.map(entry=>{
        const existing=connectors.filter(connector=>connector.preset===entry.id).length;
        return <article className="preset-card" key={entry.id}>
          <h4>{entry.name}<span className="tag">{connectorTiers[entry.tier]}</span>{existing>0&&<span className="tag warning">{existing} added</span>}</h4>
          <p>{entry.description}</p>
          <small>{connectorCategories[entry.category]} / {authenticationLabels[entry.authentication[0]]}</small>
          <code>{entry.url}</code>
          <button className="button secondary" type="button" disabled={disabled} onClick={()=>onConnect(entry.id)}>Connect {entry.name}</button>
        </article>;
      })}
      {!visible.length&&<p className="settings-empty">No connector matches. Use Add connector for any other Streamable HTTP MCP server.</p>}
    </div>
  </>;
}
