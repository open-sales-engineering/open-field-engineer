import {randomUUID} from 'node:crypto';
import {apiFixture} from './api';
import type {TestClient} from './server';

export async function incidentFixture(){
  const api=await apiFixture(),now=new Date().toISOString(),started=new Date(Date.now()-3600_000).toISOString();
  let outage=false,componentId='synthetic-component',recent=true;
  const entry=()=>({id:'synthetic-incident',name:'Synthetic Service degradation',status:'monitoring',impact:'minor',created_at:started,started_at:started,updated_at:now,resolved_at:null,shortlink:'https://status.example.test/incidents/synthetic-incident',components:[{id:componentId,name:'Synthetic Service'}],incident_updates:[{id:'synthetic-update',status:'monitoring',body:'Synthetic mitigation is being monitored. Customer impact has not been established.',created_at:now}]});
  api.setHandler(request=>{
    if(outage)return{status:503,value:{error:'Synthetic public page unavailable'}};
    const page={id:'synthetic-public-page',url:api.url};
    if(request.path==='/api/v2/components.json')return{value:{page,components:[{id:'synthetic-component',name:'Synthetic Service'}]}};
    if(['/api/v2/incidents.json','/api/v2/incidents/unresolved.json'].includes(request.path))return{value:{page,incidents:recent?[entry()]:[]}};
    return{status:404,value:{error:'Unsupported synthetic public status read'}};
  });
  return{api,entry,setUnavailable(value:boolean){outage=value;},setComponent(value:string){componentId=value;},setRecent(value:boolean){recent=value;},close:()=>api.close()};
}
export async function seedIncident(client:TestClient,fixture:Awaited<ReturnType<typeof incidentFixture>>){
  const connectorId=randomUUID(),config={id:connectorId,label:'Synthetic public status API',kind:'api',url:fixture.api.url,enabled:false,allowedTools:[] as string[],keyMode:'none',authMode:'none',api:{service:'statuspage',authentication:'none'}};
  if((await client.request(`/api/v1/connectors/${connectorId}`,'PUT',{config})).status!==200)throw new Error('Synthetic public status API save failed.');
  await client.request(`/api/v1/connectors/${connectorId}/discoveries`,'POST');await client.request(`/api/v1/connectors/${connectorId}`,'PUT',{config:{...config,enabled:true,allowedTools:['list_components','recent_incidents','unresolved_incidents']}});
  const result=await client.request('/api/v1/incident-sources','POST',{connectorId,label:'Synthetic Service public incidents',expectedVersion:0,componentIds:['synthetic-component'],terms:['Synthetic Service'],publicReadsConfirmed:true});
  if(result.status!==201)throw new Error(`Synthetic public incident policy failed: ${JSON.stringify(await result.json())}`);
  const source=(await result.json()).value.find((source:{connectorId:string})=>source.connectorId===connectorId);
  return{source,connectorId,ref:{id:source.id,incarnation:source.incarnation,version:source.version}};
}
