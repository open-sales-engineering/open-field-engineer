import {useEffect,useState} from 'react';
import {z} from 'zod';
import {apiAlternativeSchema,type ConnectorSave,type ConnectorSummary,type AppState,type DiscoveredTool,type Result} from '@ofe/contracts';
import {discoveredToolSchema} from '@ofe/contracts/runtime';
import {client} from '../api';
import {Modal} from './Modal';

export default function ApiRoutingEditor({connector,connectors,onSave,onClose}:{
  connector:ConnectorSummary;connectors:ConnectorSummary[];onSave(input:ConnectorSave):Promise<Result<AppState>>;onClose():void;
}){
  const initial=connector.allowedTools[0]??'';const existing=connector.apiAlternatives?.[initial]?.[0];
  const [toolName,setToolName]=useState(initial);const [apiId,setApiId]=useState(existing?.connectorId??'');
  const [routeIndex,setRouteIndex]=useState(0);
  const [operation,setOperation]=useState(existing?.toolName??'');
  const [argumentMap,setArgumentMap]=useState(JSON.stringify(existing?.argumentMap??{},null,2));
  const [responseMap,setResponseMap]=useState(JSON.stringify(existing?.responseMap??{},null,2));
  const [conditions,setConditions]=useState(JSON.stringify(existing?.conditions??{},null,2));
  const [tools,setTools]=useState<DiscoveredTool[]>([]);
  const [busy,setBusy]=useState(false);const [error,setError]=useState('');
  const apis=connectors.filter(row=>row.kind==='api'&&row.enabled&&row.allowedTools.length);
  const api=apis.find(row=>row.id===apiId);
  useEffect(()=>{
    if(!apiId)return;
    let alive=true;
    void client.request(`/connectors/${apiId}/tools`,z.array(discoveredToolSchema)).then(result=>{
      if(!alive)return;if(result.ok)setTools(result.value);else{setTools([]);setError(result.error.message);}
    });
    return()=>{alive=false;};
  },[apiId]);
  function choose(name:string,index=0){
    const saved=connector.apiAlternatives?.[name]?.[index];
    setToolName(name);setRouteIndex(index);setApiId(saved?.connectorId??'');setOperation(saved?.toolName??'');setArgumentMap(JSON.stringify(saved?.argumentMap??{},null,2));setResponseMap(JSON.stringify(saved?.responseMap??{},null,2));setConditions(JSON.stringify(saved?.conditions??{},null,2));setTools([]);setError('');
  }
  async function save(clear=false){
    setError('');const alternatives={...connector.apiAlternatives};
    const routes=[...(alternatives[toolName]??[])];
    if(clear)routes.splice(routeIndex,1);
    else{
      let args:unknown;let response:unknown;let selectors:unknown;
      try{args=JSON.parse(argumentMap);response=JSON.parse(responseMap);selectors=JSON.parse(conditions);}catch{setError('Argument, response and selector maps must be JSON objects.');return;}
      const parsed=apiAlternativeSchema.safeParse({connectorId:apiId,toolName:operation,argumentMap:args,responseMap:response,conditions:selectors});
      if(!parsed.success){setError(parsed.error.issues.map(issue=>issue.message).join(' '));return;}
      routes[routeIndex]={...parsed.data,responseMap:Object.keys(parsed.data.responseMap??{}).length?parsed.data.responseMap:undefined};
    }
    if(routes.length)alternatives[toolName]=routes;else delete alternatives[toolName];
    setBusy(true);const result=await onSave({config:{...connector,apiAlternatives:alternatives}});
    setBusy(false);if(result.ok)onClose();else setError(result.error.message);
  }
  return<Modal title={`API-first operations: ${connector.label}`} onClose={onClose} busy={busy} wide>
    <div className="form-stack">
      <p className="help">Pair only truly equivalent operations for the same vendor account/tenant. API and MCP schemas do not prove semantic equivalence. A paired permitted API is preferred when it accepts every mapped argument. MCP remains available for operations/argument variants the API cannot handle or when no enabled API counterpart is configured. Authentication, rate-limit and execution failures never trigger a retry through MCP.</p>
      {error&&<p className="form-error" role="alert">{error}</p>}
      <label>MCP operation<select value={toolName} onChange={event=>choose(event.target.value)} disabled={busy}>{connector.allowedTools.map(name=><option value={name} key={name}>{name}</option>)}</select></label>
      <label>API route variant<select value={routeIndex} onChange={event=>choose(toolName,Number(event.target.value))} disabled={busy}>{(connector.apiAlternatives?.[toolName]??[]).map((route,index)=><option value={index} key={index}>{index+1}: {route.toolName}</option>)}<option value={connector.apiAlternatives?.[toolName]?.length??0}>Add a route variant</option></select></label>
      <label>Consumed routing selectors (exact-match JSON)<textarea value={conditions} onChange={event=>setConditions(event.target.value)} rows={3} disabled={busy} maxLength={12000}/></label>
      <p className="help">Use selectors such as {'{"method":"get","owner":"your-org","repo":"your-repo"}'} to route a multi-operation MCP tool to one repository-bound API operation. Every selector must match exactly before it is consumed; other variants remain MCP-only or select another configured API route. The first compatible API route wins before any request.</p>
      <label>Equivalent API connection<select value={apiId} onChange={event=>{setApiId(event.target.value);setOperation('');setTools([]);}} disabled={busy}><option value="">Choose an enabled API connection</option>{apis.map(row=><option value={row.id} key={row.id}>{row.label}</option>)}</select></label>
      <label>Equivalent API operation<select value={operation} onChange={event=>setOperation(event.target.value)} disabled={busy}><option value="">Choose an explicitly allowed API operation</option>{tools.filter(tool=>api?.allowedTools.includes(tool.name)).map(tool=><option value={tool.name} key={tool.name}>{tool.name} / {tool.readOnlyHint?'read-only':'may write'}</option>)}</select></label>
      <label>Argument name map (MCP field to API field, JSON)<textarea value={argumentMap} onChange={event=>setArgumentMap(event.target.value)} rows={4} disabled={busy} maxLength={12000}/></label>
      <p className="help">Omitted names are passed unchanged. Every argument is preserved; incompatible argument sets use the MCP-only variant before any execution.</p>
      <label>Response map (output field to observed API dot-path, JSON)<textarea value={responseMap} onChange={event=>setResponseMap(event.target.value)} rows={4} disabled={busy} maxLength={12000}/></label>
      <p className="help">Leave empty to preserve the API JSON. To preserve an existing MCP consumer's array shape, a map such as {'{"tickets":"results"}'} copies only that observed API array. Missing paths fail explicitly.</p>
      {!apis.length&&<p className="help warning-text">Add, review and enable an API connection first. Existing MCP tools continue to work independently.</p>}
      <footer className="modal-footer"><button className="text-button" type="button" disabled={busy||!connector.apiAlternatives?.[toolName]?.[routeIndex]} onClick={()=>{void save(true);}}>Remove API pairing</button><button className="button secondary" type="button" disabled={busy} onClick={onClose}>Cancel</button><button className="button" type="button" disabled={busy||!toolName||!apiId||!operation} onClick={()=>{void save();}}>Save API-first pairing</button></footer>
    </div>
  </Modal>;
}
