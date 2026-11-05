import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {apiFixture} from './api';
import {testRepository,type testServer,type TestClient} from './server';
import {verifyCommercialSnapshot} from '../../apps/server/src/discovery';

export async function gongFixture(identity:{remoteId?:string;crmId?:string;meetingUrl?:string}={}){
  const api=await apiFixture(),userId='101',workspaceId='201',remoteId=identity.remoteId??'301',crmId=identity.crmId??'001000000000001',date=new Date(Date.now()-86400_000).toISOString().slice(0,10),started=`${date}T10:00:00Z`,meetingUrl=identity.meetingUrl??'https://meet.example.test/synthetic-one';
  let privateCall=false,wrongAccount=false,wrongIdentity=false,inviteOnly=false,partial=false,transcriptReads=0,transcriptLimit=Infinity;
  const native=()=>({metaData:{id:remoteId,url:`https://app.gong.io/call?id=${remoteId}`,title:'Synthetic native recorded evaluation',started,duration:1800,primaryUserId:userId,workspaceId,scope:'External',isPrivate:privateCall,meetingUrl},context:[{system:'Salesforce',objects:[{objectType:'Account',objectId:wrongAccount?'001000000000002':crmId}]}],parties:[{id:'401',userId,emailAddress:'owner@example.test',speakerId:inviteOnly?undefined:'501',affiliation:'Internal',methods:[inviteOnly?'Invitee':'Attendee']},{id:'402',emailAddress:'requester@customer.example.test',speakerId:inviteOnly?undefined:'502',affiliation:'External',methods:[inviteOnly?'Invitee':'Attendee']}]});
  api.setHandler(request=>{
    const url=new URL(request.path,api.url);
    if(url.pathname===`/v2/users/${userId}`)return{value:{requestId:'synthetic-user-request',user:{id:userId,emailAddress:'owner@example.test',trustedEmailAddress:wrongIdentity?'different@example.test':'owner@example.test',active:true,emailAliases:[]}}};
    if(url.pathname==='/v2/calls/extensive'){
      const body=z.object({filter:z.object({workspaceId:z.literal(workspaceId),callIds:z.array(z.string()).optional(),fromDateTime:z.string(),toDateTime:z.string()}).passthrough(),contentSelector:z.object({context:z.literal('Basic'),exposedFields:z.object({parties:z.literal(true),media:z.literal(false)})})}).passthrough().parse(request.body);
      const values=body.filter.callIds&&!body.filter.callIds.includes(remoteId)?[]:[native()];
      return{value:{requestId:'synthetic-call-request',records:{totalRecords:partial?values.length+1:values.length,currentPageSize:values.length,currentPageNumber:0,...partial?{cursor:'synthetic-next-page'}:{}},calls:values}};
    }
    if(url.pathname==='/v2/calls/transcript'){
      if(++transcriptReads>transcriptLimit)return{status:503,value:{error:'Synthetic later transcript unavailable'}};
      const body=z.object({filter:z.object({callIds:z.tuple([z.literal(remoteId)])})}).parse(request.body);void body;
      return{value:{requestId:'synthetic-transcript-request',records:{totalRecords:1,currentPageSize:1,currentPageNumber:0},callTranscripts:[{callId:remoteId,transcript:[{speakerId:'501',sentences:[{start:0,end:2000,text:'We reviewed the synthetic evaluation criteria.'}]},{speakerId:'502',sentences:[{start:2000,end:5000,text:'Please send the technical evaluation plan and confirm the next workshop.'}]}]}]}};
    }
    return{status:404,value:{error:'Unsupported synthetic native recorded-call read'}};
  });
  return{api,userId,workspaceId,remoteId,crmId,date,started,meetingUrl,native,setPrivate(value:boolean){privateCall=value;},setWrongAccount(value:boolean){wrongAccount=value;},setWrongIdentity(value:boolean){wrongIdentity=value;},setInviteOnly(value:boolean){inviteOnly=value;},setPartial(value:boolean){partial=value;},setTranscriptLimit(value:number){transcriptReads=0;transcriptLimit=value;},close:()=>api.close()};
}
export async function seedGong(server:Awaited<ReturnType<typeof testServer>>,client:TestClient,fixture:Awaited<ReturnType<typeof gongFixture>>,settings:Record<string,unknown>={}){
  const connectorId=randomUUID(),accountId=randomUUID(),callId=randomUUID(),config={id:connectorId,label:'Synthetic Gong native API',kind:'api',url:fixture.api.url,enabled:false,allowedTools:[] as string[],keyMode:'stored',authMode:'token',api:{service:'gong',authentication:'basic',username:'synthetic-access-key'}};
  if((await client.request(`/api/v1/connectors/${connectorId}`,'PUT',{config,apiKey:'synthetic-gong-secret'})).status!==200)throw new Error('Synthetic Gong API configuration failed.');
  await client.request(`/api/v1/connectors/${connectorId}/discoveries`,'POST');await client.request(`/api/v1/connectors/${connectorId}`,'PUT',{config:{...config,enabled:true,allowedTools:['get_user','call_details','call_transcripts']}});
  await client.request('/api/v1/workspace/mutations','POST',{type:'save-account',id:accountId,name:'Synthetic commercially scoped customer',industry:'',website:'',notes:'',emailDomains:['customer.example.test']});
  const repository=await testRepository(server,client);
  await repository.transaction(async db=>{
    const row=(await db.query('SELECT body FROM accounts WHERE workspace_id=$1 AND id=$2',[client.workspaceId,accountId])).rows[0];
    const commercial=verifyCommercialSnapshot({accountId:fixture.crmId,opportunities:[{id:'006000000000001',accountId:fixture.crmId,amount:1500,currency:'EUR',stage:'open'}]},fixture.crmId);
    await db.query('UPDATE accounts SET body=$3 WHERE workspace_id=$1 AND id=$2',[client.workspaceId,accountId,{...row.body,crm:{connectorId,accountId:fixture.crmId,verifiedAt:new Date().toISOString()},commercial}]);
  });
  await client.request('/api/v1/workspace/mutations','POST',{type:'save-engagement',id:callId,accountId,title:'Synthetic saved recorded call',kind:'evaluation',date:fixture.date,notes:'',status:'completed',meetingUrl:fixture.meetingUrl});
  const saved=await client.request('/api/v1/gong/sources','POST',{connectorId,label:'Synthetic native recorded-call source',expectedVersion:0,settings:{userId:fixture.userId,workspaceId:fixture.workspaceId,crmSystem:'Salesforce',timezone:'UTC',...settings},nativeReadsConfirmed:true,sharedImportConfirmed:settings.automaticImport===true,attendeeWindowConfirmed:settings.hostedOnly===false});
  if(saved.status!==201)throw new Error(`Synthetic native source policy failed: ${JSON.stringify(await saved.json())}`);
  const source=(await saved.json()).value.sources.find((source:{connectorId:string})=>source.connectorId===connectorId),state=(await(await client.request('/api/v1/state')).json()).value,call=state.workspace.engagements.find((call:{id:string})=>call.id===callId),account=state.workspace.accounts.find((account:{id:string})=>account.id===accountId);
  return{source,config:{...config,enabled:true,allowedTools:['get_user','call_details','call_transcripts']},connectorId,accountId,callId,call,account,repository};
}
