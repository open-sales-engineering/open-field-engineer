import {z} from 'zod';
import {testRepository,type testServer,type TestClient} from './server';

export function invitationFixture(provider:'google'|'outlook'){
  const previous=globalThis.fetch,writes:{method:string;url:string;body:unknown}[]=[];
  let version=1,response='needsAction',uncertain=false,organizer=false;
  const native=()=>provider==='google'?{id:'synthetic-invitation',summary:'Synthetic customer invitation',etag:`"synthetic-v${version}"`,start:{dateTime:'2031-03-24T10:00:00Z'},end:{dateTime:'2031-03-24T10:45:00Z'},organizer:{email:organizer?'owner@example.test':'organizer@customer.example.test',self:organizer},attendees:[{email:'owner@example.test',self:true,responseStatus:response},{email:'guest@example.test',responseStatus:'accepted'}]}:{id:'synthetic-invitation',subject:'Synthetic customer invitation',changeKey:`synthetic-v${version}`,start:{dateTime:'2031-03-24T10:00:00',timeZone:'UTC'},end:{dateTime:'2031-03-24T10:45:00',timeZone:'UTC'},isOrganizer:organizer,organizer:{emailAddress:{address:organizer?'owner@example.test':'organizer@customer.example.test'}},responseStatus:{response:response==='needsAction'?'notResponded':response},attendees:[{emailAddress:{address:'owner@example.test'},type:'required'},{emailAddress:{address:'guest@example.test'},type:'required'}],showAs:'busy'};
  globalThis.fetch=async(input,init)=>{
    const url=new URL(typeof input==='string'?input:input instanceof URL?input:input.url);
    if(['127.0.0.1','localhost','[::1]'].includes(url.hostname))return previous(input,init);
    if(!['www.googleapis.com','graph.microsoft.com'].includes(url.hostname))throw new Error('Synthetic invitation fixture forbids live external access.');
    if(init?.method==='POST'||init?.method==='PATCH'){
      const body=z.record(z.string(),z.unknown()).parse(JSON.parse(String(init.body)));writes.push({method:init.method,url:url.toString(),body});
      if(provider==='google'){
        const change=z.object({attendees:z.tuple([z.object({email:z.literal('owner@example.test'),responseStatus:z.string()})]),attendeesOmitted:z.literal(true)}).parse(body);response=change.attendees[0].responseStatus;
      }else response=url.pathname.endsWith('/accept')?'accepted':url.pathname.endsWith('/tentativelyAccept')?'tentative':'declined';
      version++;if(uncertain)throw new TypeError('Synthetic interrupted invitation dispatch.');
      return provider==='google'?Response.json(native()):new Response(null,{status:202});
    }
    if(url.pathname==='/calendar/v3/calendars/primary')return Response.json({id:'owner@example.test'});
    if(url.pathname==='/v1.0/me')return Response.json({mail:'owner@example.test',userPrincipalName:'owner@example.test'});
    if(url.pathname.endsWith('/synthetic-invitation'))return Response.json(native());
    if(url.pathname.endsWith('/events')||url.pathname.endsWith('/calendarView'))return Response.json(provider==='google'?{items:[native()]}:{value:[native()]});
    return Response.json({error:'Unsupported synthetic invitation route'},{status:404});
  };
  return{writes,get response(){return response;},change(){version++;},setUncertain(value:boolean){uncertain=value;},setOrganizer(value:boolean){organizer=value;},close(){globalThis.fetch=previous;}};
}
export async function seedInvitation(server:Awaited<ReturnType<typeof testServer>>,client:TestClient,provider:'google'|'outlook'){
  const before=z.array(z.object({id:z.uuid()})).parse((await(await client.request('/api/v1/calendars/connections')).json()).value);
  const result=await client.request('/api/v1/calendars/connections','POST',{provider,label:`Synthetic ${provider} response calendar`,writeEnabled:true});if(result.status!==201)throw new Error('Synthetic invitation calendar setup failed.');
  const created=z.array(z.object({id:z.uuid()})).parse((await result.json()).value).filter(row=>!before.some(previous=>previous.id===row.id));
  if(created.length!==1)throw new Error('Synthetic invitation setup did not return one newly created connection.');
  const id=created[0]!.id,repo=await testRepository(server,client);
  await repo.transaction(async db=>{
    await db.query('UPDATE calendar_connections SET is_connected=true WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[client.workspaceId,repo.principal.user.id,id]);
    await repo.saveSecretWith(db,id,'calendar-tokens',JSON.stringify({access_token:'synthetic-invitation-token',expires_at:Date.now()+3600_000}));
  });
  const synced=await client.request('/api/v1/calendars/syncs','POST',{start:'2031-03-24',timezone:'UTC'});if(synced.status!==200)throw new Error('Synthetic invitation synchronization failed.');
  return{id,repo,event:(await synced.json()).value.events[0]};
}
