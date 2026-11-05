import {useState,type FormEvent} from 'react';
import {apiSettingsSchema,connectorConfigSchema,type AppState,type ConnectorConfig,type ConnectorSave,type ConnectorSummary,type Result} from '@ofe/contracts';
import {Modal} from './Modal';
import {CredentialFields} from './CredentialFields';

type Service=NonNullable<ConnectorConfig['api']>['service'];
const services={slack:{label:'Slack',url:'https://slack.com/api'},github:{label:'GitHub',url:'https://api.github.com'},zendesk:{label:'Zendesk',url:''},salesforce:{label:'Salesforce',url:''},gong:{label:'Gong',url:''},statuspage:{label:'Public Statuspage',url:''},generic:{label:'Generic JSON REST',url:''}};
const example=[{name:'read_record',description:'Read a record by its explicit ID.',method:'GET',path:'/records/{id}',readOnly:true,inputSchema:{type:'object',properties:{id:{type:'string',minLength:1,maxLength:200}},required:['id'],additionalProperties:false},bindings:[{argument:'id',location:'path',key:'id'}]}];

export default function ApiIntegrationEditor({connector,service:initialService,secure,onSave,onClose}:{
  connector?:ConnectorSummary;service?:Service;secure:boolean;onSave(input:ConnectorSave):Promise<Result<AppState>>;onClose():void;
}){
  const [service,setService]=useState<Service>(connector?.api?.service??initialService??'generic');
  const [label,setLabel]=useState(connector?.label??`${services[initialService??'generic'].label} API`);
  const [url,setUrl]=useState(connector?.url??services[initialService??'generic'].url);
  const [repository,setRepository]=useState(connector?.repository??'');
  const [authentication,setAuthentication]=useState<NonNullable<ConnectorConfig['api']>['authentication']>(connector?.api?.authentication??(initialService==='statuspage'?'none':initialService==='zendesk'||initialService==='gong'?'basic':'bearer'));
  const [username,setUsername]=useState(connector?.api?.username??'');
  const [headerName,setHeaderName]=useState(connector?.api?.headerName??'X-API-Key');
  const [keyMode,setKeyMode]=useState<ConnectorConfig['keyMode']>(connector?.keyMode??'stored');
  const [keyEnv,setKeyEnv]=useState(connector?.keyEnv??'OFE_SHARED_PROVIDER_INTEGRATION');
  const [apiKey,setApiKey]=useState('');
  const [operations,setOperations]=useState(JSON.stringify(connector?.api?.operations??example,null,2));
  const [version,setVersion]=useState(connector?.api?.version??'');
  const [busy,setBusy]=useState(false);const [error,setError]=useState('');
  async function save(event:FormEvent<HTMLFormElement>){
    event.preventDefault();setError('');
    let definitions:unknown;
    if(service==='generic'){try{definitions=JSON.parse(operations);}catch{setError('API operations must be a JSON array.');return;}}
    const parsed=connectorConfigSchema.safeParse({
      id:connector?.id??crypto.randomUUID(),label,kind:'api',url,repository:service==='github'?repository:undefined,
      enabled:false,allowedTools:[],keyMode:authentication==='none'?'none':keyMode==='none'?'stored':keyMode,keyEnv:keyMode==='environment'?keyEnv:undefined,
      authMode:authentication==='none'?'none':'token',
      api:{service,authentication,username:authentication==='basic'?username:undefined,headerName:authentication==='header'?headerName:undefined,operations:definitions,version:service==='salesforce'?version:undefined},
    });
    if(!parsed.success){setError(parsed.error.issues.map(issue=>issue.message).join(' '));return;}
    setBusy(true);const secret=apiKey.trim();setApiKey('');
    const result=await onSave({config:parsed.data,apiKey:authentication!=='none'&&parsed.data.keyMode==='stored'&&secret?secret:undefined});
    setBusy(false);if(result.ok)onClose();else setError(result.error.message);
  }
  return<Modal title={connector?'Edit API connection':'Add API connection'} onClose={onClose} busy={busy} wide>
    <form className="form-stack" onSubmit={event=>{void save(event);}}>
      {error&&<p className="form-error" role="alert">{error}</p>}
      <p className="help">API and MCP connections coexist. Pair equivalent operations on an MCP connection to prefer API automatically. Every call still requires approval of the actual transport and request. API errors never trigger a second MCP attempt.</p>
      <div className="form-row"><label>API service<select value={service} disabled={busy} onChange={event=>{
        const next=apiSettingsSchema.shape.service.parse(event.target.value);setService(next);setUrl(services[next].url);setLabel(`${services[next].label} API`);setAuthentication(next==='statuspage'?'none':next==='zendesk'||next==='gong'?'basic':'bearer');
      }}>{Object.entries(services).map(([id,value])=><option value={id} key={id}>{value.label}</option>)}</select></label><label>Display name<input value={label} onChange={event=>setLabel(event.target.value)} required maxLength={200} disabled={busy}/></label></div>
      <label>API base URL<input type="url" required value={url} onChange={event=>setUrl(event.target.value)} disabled={busy} placeholder={service==='zendesk'?'https://your-team.zendesk.com':'https://api.your-service.example/v1'}/></label>
      {service==='statuspage'&&<p className="help">Use the actual public status-page origin, without an extra API path, query, fragment or private/admin credential. Native incident policies are configured separately in Source discovery; generic tool calls still require exact approval.</p>}
      {service==='salesforce'&&<label>Instance REST API version<input required value={version} onChange={event=>setVersion(event.target.value)} placeholder="v66.0" pattern="v[1-9][0-9]{1,2}[.]0"/><span className="help">Use your instance origin as the base URL and its supported REST version. Native identity, fixed account/opportunity/team query grammar and observed role choices are used; no organization-specific fields or role recipes are seeded.</span></label>}
      {service==='github'&&<label>Repository<input required value={repository} onChange={event=>setRepository(event.target.value)} disabled={busy} placeholder="your-org/your-repo"/><span className="help">Native GitHub operations remain bound to this repository. No organization or repository is preconfigured.</span></label>}
      <label>API authentication<select value={authentication} onChange={event=>setAuthentication(apiSettingsSchema.shape.authentication.parse(event.target.value))} disabled={busy}><option value="bearer">Bearer / OAuth access token</option><option value="basic">Basic / Zendesk API token</option><option value="header">Dedicated API-key header</option><option value="none">No authentication</option></select></label>
      {authentication==='basic'&&<label>API username<input required value={username} onChange={event=>setUsername(event.target.value)} disabled={busy} maxLength={500}/><span className="help">{service==='gong'?'Use the Gong Access Key as username and its Access Key Secret in the encrypted key field. Enter the actual API base origin shown by your Gong account.':service==='zendesk'?'Zendesk API-token authentication uses your agent email followed by /token. The API token goes in the encrypted key field.':'Use the API account username and store its secret only in the encrypted key field.'}</span></label>}
      {authentication==='header'&&<label>API-key header name<input required value={headerName} onChange={event=>setHeaderName(event.target.value)} disabled={busy} maxLength={100}/></label>}
      {authentication!=='none'&&<CredentialFields mode={keyMode==='none'?'stored':keyMode} setMode={setKeyMode} environment={keyEnv} setEnvironment={setKeyEnv} apiKey={apiKey} setApiKey={setApiKey} stored={Boolean(connector?.hasKey&&connector.keyMode==='stored')} secure={secure} busy={busy} allowNone={false}/>}
      {service==='generic'&&<><label>REST operations (JSON)<textarea value={operations} onChange={event=>setOperations(event.target.value)} rows={18} maxLength={100000} disabled={busy} spellCheck={false}/></label><p className="help">Declare method/path, readOnly, an object inputSchema with additionalProperties: false, and bindings from arguments to path/query/body fields. Optional body supplies static JSON parents. Paths are relative to the base URL; no executable templates, external schema references or credentials belong here.</p></>}
      <p className="help">Saving starts or resets this API connection disabled with no allowed operations. Review its operation catalog, choose permissions, then enable it. Catalog review validates definitions; it does not prove live credentials or vendor scopes work. Google/Outlook OAuth and calendar confirmations remain in Work Week.</p>
      <footer className="modal-footer"><button className="button secondary" type="button" disabled={busy} onClick={onClose}>Cancel</button><button className="button" type="submit" disabled={busy}>{busy?'Saving...':'Save API connection'}</button></footer>
    </form>
  </Modal>;
}
