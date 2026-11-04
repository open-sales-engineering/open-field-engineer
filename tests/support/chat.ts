import {randomUUID} from 'node:crypto';
import {apiFixture} from './api';
import {testRepository,type testServer,type TestClient} from './server';

export async function slackChatFixture(){
  const api=await apiFixture(),self='USELF1',customer='UCUST1',peer='UPEER1',team='TSYNTHETIC',publicId='CPUBLIC1',privateId='DPRIVATE1';
  let bot=false,incomplete=false,unknownPrivacy=false,unavailable=false;
  const ts=(index:number)=>`${Math.floor(Date.now()/1000)-1000+index*10}.000001`;
  const message=(index:number,text:string,user=customer,extra:Record<string,unknown>={})=>({type:'message',user,ts:ts(index),text,...extra});
  const messages=new Map<string,unknown[]>([[publicId,[message(1,`<@${self}> Please share the synthetic evaluation plan.`),message(2,`<@${self}> Could you review my internal technical checklist?`,peer),message(3,`> <@${self}> Please send this copied request.`),message(4,`Please send a request not addressed to the native user.`),message(5,`<@${self}> Please send automated output.`,customer,{bot_id:'BSYNTHETIC'})]],[privateId,[message(6,'Please share the synthetic private evaluation checklist.')]]]);
  const profiles:Record<string,{email:string;team:string}>={[self]:{email:'owner@business.example.test',team},[customer]:{email:'requester@customer.example.test',team:'TEXTERNAL'},[peer]:{email:'peer@business.example.test',team}};
  api.setHandler(request=>{
    const url=new URL(request.path,api.url);
    if(unavailable)return{status:429,value:{ok:false,error:'ratelimited'}};
    if(url.pathname==='/auth.test')return{value:{ok:true,user_id:self,team_id:team,url:'https://synthetic-workspace.slack.com/',...(bot?{bot_id:'BSYNTHETIC'}:{})}};
    if(url.pathname==='/users.info'){const id=url.searchParams.get('user')??'',profile=profiles[id];return profile?{value:{ok:true,user:{id,team_id:profile.team,is_bot:false,profile:{email:profile.email}}}}:{value:{ok:false,error:'user_not_found'}};}
    if(url.pathname==='/conversations.list')return{value:{ok:true,channels:[{id:publicId}],response_metadata:{next_cursor:incomplete?'synthetic-next':''}}};
    if(url.pathname==='/conversations.info'){const id=url.searchParams.get('channel');return{value:{ok:true,channel:{id,name:id===publicId?'synthetic-customer-channel':undefined,is_im:id===privateId,is_mpim:false,...(unknownPrivacy?{}:{is_private:id===privateId}),is_member:true,context_team_id:team}}};}
    if(url.pathname==='/conversations.members')return{value:{ok:true,members:[self,customer,peer]}};
    if(url.pathname==='/conversations.history')return{value:{ok:true,messages:messages.get(url.searchParams.get('channel')??'')??[],has_more:incomplete,response_metadata:{next_cursor:incomplete?'synthetic-next':''}}};
    if(url.pathname==='/conversations.replies')return{value:{ok:true,messages:[message(9,`<@${self}> Please share the synthetic thread-specific follow-up.`,customer,{thread_ts:url.searchParams.get('ts')})],has_more:false}};
    return{status:404,value:{ok:false,error:'unsupported_synthetic_method'}};
  });
  return{api,self,customer,peer,team,publicId,privateId,messages,message,ts,setBot(value:boolean){bot=value;},setIncomplete(value:boolean){incomplete=value;},setUnknownPrivacy(value:boolean){unknownPrivacy=value;},setUnavailable(value:boolean){unavailable=value;},close:()=>api.close()};
}
export async function seedSlackSource(client:TestClient,fixture:Awaited<ReturnType<typeof slackChatFixture>>,settings:Record<string,unknown>={},label='Synthetic native Slack requests'){
  const connectorId=randomUUID(),accountId=randomUUID(),config={id:connectorId,label:'Synthetic Slack user API',kind:'api',url:fixture.api.url,authMode:'token',keyMode:'stored',enabled:false,allowedTools:[] as string[],api:{service:'slack',authentication:'bearer'}};
  await client.request('/api/v1/workspace/mutations','POST',{type:'save-account',id:accountId,name:'Synthetic native chat customer',industry:'',website:'',notes:'',emailDomains:['customer.example.test']});
  if((await client.request(`/api/v1/connectors/${connectorId}`,'PUT',{config,apiKey:'synthetic-slack-user-token'})).status!==200)throw new Error('Synthetic native Slack configuration rejected.');
  await client.request(`/api/v1/connectors/${connectorId}/discoveries`,'POST');await client.request(`/api/v1/connectors/${connectorId}`,'PUT',{config:{...config,enabled:true,allowedTools:['channel_history']}});
  const response=await client.request('/api/v1/chat-sources','POST',{provider:'slack',connectorId,label,settings:{conversationIds:[fixture.publicId],discoverConversations:false,...settings},nativeReadsConfirmed:true,privateReadsConfirmed:settings.allowPrivate===true});
  if(response.status!==201)throw new Error(`Synthetic native chat source rejected: ${JSON.stringify(await response.json())}`);
  const data=(await response.json()).value;return{source:data.connections.find((row:{id:string})=>row.id===connectorId),connectorId,accountId,config:{...config,enabled:true,allowedTools:['channel_history']}};
}
export function teamsChatFixture(){
  const previous=globalThis.fetch,self='00000000-0000-4000-8000-000000000101',customer='00000000-0000-4000-8000-000000000202',peer='00000000-0000-4000-8000-000000000303',tenant='00000000-0000-4000-8000-000000000401',otherTenant='00000000-0000-4000-8000-000000000402',chatId='19:synthetic-owned-chat@thread.v2';
  const requests:{method:string;url:string;authorization:string|null}[]=[];let group=false,missingSelf=false,incomplete=false;
  const message=(id:string,text:string,sender=customer,extra:Record<string,unknown>={})=>({id,createdDateTime:new Date(Date.now()-600_000).toISOString(),messageType:'message',from:{user:{id:sender}},body:{contentType:'html',content:text},mentions:[{id:0,mentioned:{user:{id:self}}}],...extra});
  let messages:unknown[]=[message('synthetic-teams-original','<p>Please share the synthetic Teams evaluation plan.</p>')];
  const chat=()=>({id:chatId,topic:'Synthetic private Teams chat',chatType:group?'group':'oneOnOne'});
  globalThis.fetch=async(input,init)=>{
    const url=new URL(typeof input==='string'?input:input instanceof URL?input:input.url);
    if(['127.0.0.1','localhost','[::1]'].includes(url.hostname))return previous(input,init);
    requests.push({method:init?.method??'GET',url:url.toString(),authorization:new Headers(init?.headers).get('authorization')});
    if(url.hostname==='login.microsoftonline.com'&&url.pathname.endsWith('/oauth2/v2.0/token'))return Response.json({access_token:'synthetic-teams-access-token',refresh_token:'synthetic-teams-refresh-token',token_type:'Bearer',expires_in:3600,scope:'User.Read Chat.Read offline_access'});
    if(url.hostname!=='graph.microsoft.com')throw new Error('Native Teams fixture forbids live external access.');
    if(init?.method&&init.method!=='GET')throw new Error('Native chat fixtures forbid external writes.');
    if(url.pathname==='/v1.0/me')return Response.json({id:self,mail:'owner@business.example.test',userPrincipalName:'owner@business.example.test'});
    if(url.pathname==='/v1.0/me/chats')return Response.json({value:[chat()],...(incomplete?{'@odata.nextLink':'https://graph.microsoft.com/v1.0/me/chats?synthetic=next'}:{})});
    if(url.pathname===`/v1.0/chats/${encodeURIComponent(chatId)}`)return Response.json(chat());
    if(url.pathname.endsWith('/members'))return Response.json({value:[...missingSelf?[]:[{id:'opaque-self-membership',userId:self,email:'owner@business.example.test',tenantId:tenant}],{id:'opaque-customer-membership',userId:customer,email:'requester@customer.example.test',tenantId:otherTenant},...group?[{id:'opaque-peer-membership',userId:peer,email:'peer@business.example.test',tenantId:tenant}]:[]]});
    if(url.pathname.endsWith('/messages'))return Response.json({value:messages,...incomplete?{'@odata.nextLink':'https://graph.microsoft.com/v1.0/me/chats/next/messages'}:{}});
    return Response.json({error:'Unsupported synthetic native Teams route'},{status:404});
  };
  return{self,customer,peer,tenant,otherTenant,chatId,requests,message,setMessages(value:unknown[]){messages=value;},setGroup(value:boolean){group=value;},setMissingSelf(value:boolean){missingSelf=value;},setIncomplete(value:boolean){incomplete=value;},close(){globalThis.fetch=previous;}};
}
export async function seedTeamsSource(server:Awaited<ReturnType<typeof testServer>>,client:TestClient,fixture:ReturnType<typeof teamsChatFixture>,settings:Record<string,unknown>={}){
  const accountId=randomUUID();await client.request('/api/v1/workspace/mutations','POST',{type:'save-account',id:accountId,name:'Synthetic Teams customer',industry:'',website:'',notes:'',emailDomains:['customer.example.test']});
  const response=await client.request('/api/v1/chat-sources','POST',{provider:'teams',label:'Synthetic Teams source',settings:{conversationIds:[fixture.chatId],discoverConversations:false,allowPrivate:true,...settings},nativeReadsConfirmed:true,privateReadsConfirmed:true});
  if(response.status!==201)throw new Error(`Synthetic Teams source rejected: ${JSON.stringify(await response.json())}`);
  const data=(await response.json()).value,id=data.createdConnectionId,repo=await testRepository(server,client);
  await repo.transaction(async db=>{await db.query('UPDATE chat_connections SET is_connected=true WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[client.workspaceId,repo.principal.user.id,id]);await repo.saveSecretWith(db,id,'chat-tokens',JSON.stringify({access_token:'synthetic-teams-access-token',expires_at:Date.now()+3600_000}));});
  return{source:(await(await client.request('/api/v1/chat-sources')).json()).value.connections.find((row:{id:string})=>row.id===id),id,repo,accountId};
}
