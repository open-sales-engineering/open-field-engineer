import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {testRepository,type testServer,type TestClient} from './server';
import {appStateSchema} from '@ofe/contracts/runtime';
import {z} from 'zod';

export function preparationFixture(count=1,domain='customer.example.test'){
  const previous=globalThis.fetch,requests:{url:string;method:string}[]=[],start=Date.now()+2*3600_000;let revision=1,cancelled=false,wrongCustomer=false,unavailable=false;
  const native=(index:number)=>({id:`synthetic-upcoming-${index}`,iCalUID:`synthetic-upcoming-${index}@example.test`,summary:`Synthetic upcoming evaluation ${index}`,etag:`"synthetic-v${revision}"`,status:cancelled?'cancelled':'confirmed',start:{dateTime:new Date(start+index*600_000).toISOString()},end:{dateTime:new Date(start+index*600_000+1800_000).toISOString()},organizer:{email:'owner@example.test',self:true},attendees:[{email:'owner@example.test',self:true,responseStatus:'accepted'},{email:wrongCustomer?'guest@unrelated.example.test':`guest@${domain}`,responseStatus:'accepted'}],hangoutLink:`https://meet.example.test/synthetic-upcoming-${index}`});
  globalThis.fetch=async(input,init)=>{
    const url=new URL(typeof input==='string'?input:input instanceof URL?input:input.url);
    if(['127.0.0.1','localhost','[::1]'].includes(url.hostname))return previous(input,init);
    if(url.hostname!=='www.googleapis.com')throw new Error('Synthetic preparation fixture forbids live external access.');
    requests.push({url:url.toString(),method:init?.method??'GET'});if(init?.method&&init.method!=='GET')throw new Error('Automatic preparation must never write to a native calendar.');
    if(unavailable)return Response.json({error:'Synthetic calendar source unavailable'},{status:503});
    if(url.pathname==='/calendar/v3/calendars/primary')return Response.json({id:'owner@example.test'});
    if(url.pathname==='/calendar/v3/calendars/primary/events'){
      const from=Date.parse(url.searchParams.get('timeMin')??''),through=Date.parse(url.searchParams.get('timeMax')??'');
      return Response.json({items:Array.from({length:count},(_,index)=>native(index+1)).filter(event=>Date.parse(event.start.dateTime)>=from&&Date.parse(event.start.dateTime)<through)});
    }
    return Response.json({error:'Unsupported synthetic preparation calendar route'},{status:404});
  };
  return{domain,requests,date:new Date(start).toISOString().slice(0,10),native,change(){revision++;},setCancelled(value:boolean){cancelled=value;},setWrongCustomer(value:boolean){wrongCustomer=value;},setUnavailable(value:boolean){unavailable=value;},close(){globalThis.fetch=previous;}};
}
export async function finishSyntheticJob(client:TestClient,id:string){
  for(let tries=0;tries<200;tries++){
    const job=(await(await client.request(`/api/v1/jobs/${id}`)).json()).value;
    if(['completed','failed','cancelled'].includes(job.status))return job;
    await delay(25);
  }
  throw new Error('Synthetic preparation job did not finish within its fixture deadline.');
}
export async function seedPreparation(server:Awaited<ReturnType<typeof testServer>>,client:TestClient,fixture:ReturnType<typeof preparationFixture>,modelUrl:string){
  const accountId=randomUUID(),providerId=randomUUID();
  await client.request('/api/v1/workspace/mutations','POST',{type:'save-account',id:accountId,name:'Synthetic proactive customer',industry:'',website:'',notes:'Recorded evaluation goals only.',emailDomains:[fixture.domain]});
  await client.request(`/api/v1/providers/${providerId}`,'PUT',{config:{id:providerId,label:'Synthetic proactive model',kind:'compatible',baseUrl:`${modelUrl}/v1`,model:'fixture-model',keyMode:'none'}});
  const before=(await(await client.request('/api/v1/calendars/connections')).json()).value,created=await client.request('/api/v1/calendars/connections','POST',{provider:'google',label:'Synthetic proactive calendar',writeEnabled:false}),connection=(await created.json()).value.find((row:{id:string})=>!before.some((old:{id:string})=>old.id===row.id));
  if(!connection)throw new Error('Synthetic proactive calendar was not created.');
  const repository=await testRepository(server,client);await repository.transaction(async db=>{
    await db.query('UPDATE calendar_connections SET is_connected=true WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[client.workspaceId,repository.principal.user.id,connection.id]);
    await repository.saveSecretWith(db,connection.id,'calendar-tokens',JSON.stringify({access_token:'synthetic-preparation-calendar-token',expires_at:Date.now()+3600_000}));
  });
  const id=randomUUID(),scan=await client.request('/api/v1/jobs','POST',{runId:id,threadId:id,prompt:'Discover actual synthetic upcoming calendar meetings for explicit review.',connectorIds:[],workflow:'meeting-inventory',inventory:{start:fixture.date,timezone:'UTC'}});
  if(scan.status!==202||(await finishSyntheticJob(client,id)).status!=='completed')throw new Error('Synthetic proactive meeting inventory failed.');
  const inventory=(await(await client.request('/api/v1/calls/inventories')).json()).value[0];
  for(const row of inventory.rows){
    const imported=await client.request(`/api/v1/calls/inventories/${inventory.id}/imports`,'POST',{sourceKey:row.sourceKey,kind:'evaluation',topic:'',allowSameDay:true,customer:{type:'existing',id:accountId}});
    if(imported.status!==200)throw new Error(`Synthetic proactive meeting import failed: ${JSON.stringify(await imported.json())}`);
  }
  const state=appStateSchema.parse((await(await client.request('/api/v1/state')).json()).value);
  return{accountId,providerId,calendarId:z.uuid().parse(connection.id),repository,calls:state.workspace.engagements.filter(call=>call.accountId===accountId)};
}
