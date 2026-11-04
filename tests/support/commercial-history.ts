import {randomUUID} from 'node:crypto';
import {apiFixture} from './api';
import {testRepository,type testServer,type TestClient} from './server';
import {connectorConfigSchema} from '@ofe/contracts';

export async function commercialFixture(){
  const api=await apiFixture(),account='001000000000001',user='005000000000001',organization='00D000000000001';
  let amount=1500,currency:string|undefined='EUR',wrongParent=false,wrongActor=false,partial=false,lost=false,empty=false;
  api.setHandler(request=>{
    const url=new URL(request.path,api.url),q=url.searchParams.get('q')??'';
    if(url.pathname==='/services/oauth2/userinfo')return{value:{user_id:wrongActor?'005000000000002':user,organization_id:organization,email:'synthetic-commercial-owner@example.test'}};
    if(url.pathname==='/services/data/v66.0/query'){
      const rows=q.includes('FROM Opportunity')?empty?[]:[{Id:'006000000000001',AccountId:wrongParent?'001000000000002':account,Amount:amount,CurrencyIsoCode:currency,IsClosed:lost,IsWon:false}]:[{Id:account}];
      return{value:{done:!partial,totalSize:partial?rows.length+1:rows.length,records:rows,...partial?{nextRecordsUrl:'/services/data/v66.0/query/synthetic-next'}:{}}};
    }
    return{status:404,value:{error:'Unsupported synthetic native commercial source operation'}};
  });
  return{api,account,user,organization,setAmount(value:number){amount=value;},setCurrency(value:string|undefined){currency=value;},setWrongParent(value:boolean){wrongParent=value;},setWrongActor(value:boolean){wrongActor=value;},setPartial(value:boolean){partial=value;},setLost(value:boolean){lost=value;},setEmpty(value:boolean){empty=value;},close:()=>api.close()};
}
export async function seedCommercialHistory(server:Awaited<ReturnType<typeof testServer>>,client:TestClient,native:Awaited<ReturnType<typeof commercialFixture>>){
  const connectorId=randomUUID(),accountId=randomUUID(),config=connectorConfigSchema.parse({id:connectorId,label:'Synthetic live commercial API',kind:'api',url:native.api.url,enabled:false,allowedTools:[],keyMode:'stored',authMode:'token',api:{service:'salesforce',authentication:'bearer',version:'v66.0'}});
  await client.request(`/api/v1/connectors/${connectorId}`,'PUT',{config,apiKey:'synthetic-live-commercial-token'});await client.request(`/api/v1/connectors/${connectorId}/discoveries`,'POST');await client.request(`/api/v1/connectors/${connectorId}`,'PUT',{config:{...config,enabled:true,allowedTools:['current_user','query']}});
  await client.request('/api/v1/workspace/mutations','POST',{type:'save-account',id:accountId,name:'Synthetic observed commercial customer',industry:'',website:'',notes:''});
  const repository=await testRepository(server,client);await repository.transaction(db=>db.query("UPDATE accounts SET body=body||$3::jsonb WHERE workspace_id=$1 AND id=$2",[client.workspaceId,accountId,JSON.stringify({crm:{connectorId,accountId:native.account,verifiedAt:new Date().toISOString()}})]));
  const saved=await client.request('/api/v1/commercial-history/sources','POST',{connectorId,label:'Synthetic observed native opportunity portfolio',expectedVersion:0,accountIds:[accountId],nativeReadsConfirmed:true});
  if(saved.status!==201)throw new Error(`Synthetic native commercial source failed: ${JSON.stringify(await saved.json())}`);
  const source=(await saved.json()).value.sources[0];
  return{source,config:{...config,enabled:true,allowedTools:['current_user','query']},connectorId,accountId,repository,ref:{sourceId:source.id,sourceGeneration:source.incarnation,expectedVersion:source.version}};
}
