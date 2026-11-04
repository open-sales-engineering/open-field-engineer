import {z} from 'zod';
import {randomUUID} from 'node:crypto';
import {TestClient,testRepository,type testServer} from './server';

export function mailboxFixture(provider:'google'|'outlook'='outlook'){
  const previous=globalThis.fetch,requests:{url:string;method:string;body:unknown}[]=[];
  let messages:unknown[]=[],uncertain=false,partial=false;
  const drafts=new Map<string,Record<string,unknown>>();
  function message(id:string,text:string,options:{sender?:string;recipient?:string;threadId?:string;receivedAt?:string;automatic?:boolean}={}){
    const sender=options.sender??'requester@customer.example.test',recipient=options.recipient??'owner@example.test',thread=options.threadId??'synthetic-mail-thread',date=options.receivedAt??new Date(Date.now()-60_000).toISOString();
    return provider==='google'?{id,threadId:thread,internalDate:String(Date.parse(date)),labelIds:['INBOX'],payload:{mimeType:'text/plain',headers:[{name:'From',value:sender},{name:'To',value:recipient},{name:'Subject',value:'Synthetic original customer request'},...(options.automatic?[{name:'Auto-Submitted',value:'auto-replied'}]:[])],body:{data:Buffer.from(text).toString('base64url')}}}:{id,conversationId:thread,receivedDateTime:date,from:{emailAddress:{address:sender}},toRecipients:[{emailAddress:{address:recipient}}],subject:'Synthetic original customer request',body:{contentType:'text',content:text},internetMessageHeaders:options.automatic?[{name:'Auto-Submitted',value:'auto-replied'}]:[]};
  }
  globalThis.fetch=async(input,init)=>{
    const url=new URL(typeof input==='string'?input:input instanceof URL?input:input.url);
    if(['127.0.0.1','localhost','[::1]'].includes(url.hostname))return previous(input,init);
    if(!['gmail.googleapis.com','graph.microsoft.com'].includes(url.hostname))throw new Error('Synthetic native mailbox fixtures forbid live external requests.');
    const method=init?.method??'GET',body=typeof init?.body==='string'?JSON.parse(init.body) as unknown:undefined;requests.push({url:url.toString(),method,body});
    const respond=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json'}});
    if(url.pathname==='/gmail/v1/users/me/profile')return respond({emailAddress:'owner@example.test'});
    if(url.pathname==='/v1.0/me')return respond({id:'synthetic-native-mail-owner',mail:'owner@example.test'});
    if(method==='POST'&&(url.pathname==='/gmail/v1/users/me/drafts'||url.pathname==='/v1.0/me/messages')){
      const id=`synthetic-native-draft-${drafts.size+1}`;
      if(provider==='google'){
        const parsed=z.object({message:z.object({raw:z.string()})}).parse(body),mime=Buffer.from(parsed.message.raw,'base64url').toString('utf8');
        const [headers,...rest]=mime.split('\r\n\r\n'),values=new Map(headers!.split('\r\n').map(header=>{const index=header.indexOf(':');return[header.slice(0,index).toLowerCase(),header.slice(index+1).trim()];}));
        const subject=Buffer.from(values.get('subject')!.replace(/^=\?UTF-8\?B\?/,'').replace(/\?=$/,''),'base64').toString('utf8');
        const full={id:`${id}-message`,threadId:'synthetic-created-draft-thread',internalDate:String(Date.now()),labelIds:['DRAFT'],payload:{mimeType:'text/plain',headers:[{name:'From',value:values.get('from')},{name:'To',value:values.get('to')},{name:'Subject',value:subject},{name:'Message-ID',value:values.get('message-id')}],body:{data:Buffer.from(rest.join('\r\n\r\n'),'base64').toString('base64url')}}};
        drafts.set(id,{id,message:full});
      }else{
        const parsed=z.object({subject:z.string(),body:z.object({content:z.string()}),toRecipients:z.array(z.unknown()),internetMessageHeaders:z.array(z.unknown())}).parse(body);
        drafts.set(id,{...parsed,id,isDraft:true,conversationId:'synthetic-created-draft-thread',body:{contentType:'text',content:parsed.body.content}});
      }
      return uncertain?respond({error:'Synthetic dispatch ambiguity'},503):respond({id},201);
    }
    if(url.pathname==='/gmail/v1/users/me/drafts')return respond({drafts:[...drafts].map(([id])=>({id}))});
    if(url.pathname==='/v1.0/me/mailFolders/drafts/messages')return respond({value:[...drafts.values()]});
    const draftId=decodeURIComponent(url.pathname.split('/').at(-1)!);
    if(drafts.has(draftId))return respond(drafts.get(draftId));
    if(url.pathname==='/gmail/v1/users/me/messages')return respond({messages:messages.map(value=>({id:z.object({id:z.string()}).parse(value).id})),resultSizeEstimate:messages.length,...partial?{nextPageToken:'synthetic-next-page'}:{}});
    if(url.pathname==='/v1.0/me/mailFolders/inbox/messages')return respond({value:messages,...partial?{'@odata.nextLink':'https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages?$skiptoken=synthetic'}:{}});
    const found=messages.find(value=>z.object({id:z.string()}).parse(value).id===decodeURIComponent(url.pathname.split('/').at(-1)!));if(found)return respond(found);
    return respond({error:'Unsupported synthetic native mailbox route'},404);
  };
  return{provider,requests,drafts,message,setMessages(value:unknown[]){messages=value;},setUncertain(value:boolean){uncertain=value;},setPartial(value:boolean){partial=value;},close(){globalThis.fetch=previous;}};
}
export async function seedMailbox(server:Awaited<ReturnType<typeof testServer>>,client:TestClient,provider:'google'|'outlook',settings:Record<string,unknown>={}){
  const accountId=randomUUID();await client.request('/api/v1/workspace/mutations','POST',{type:'save-account',id:accountId,name:'Synthetic mailbox customer',industry:'',website:'',notes:'',emailDomains:['customer.example.test']});
  const result=await client.request('/api/v1/mailboxes','POST',{provider,label:`Synthetic ${provider} mailbox`,writeEnabled:true,settings});if(result.status!==201)throw new Error(`Synthetic native mailbox setup failed: ${JSON.stringify(await result.json())}`);
  const connection=(await result.json()).value.connections[0],repo=await testRepository(server,client);
  await repo.transaction(async db=>{
    await db.query('UPDATE mailbox_connections SET is_connected=true,authorization_generation=1 WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[client.workspaceId,repo.principal.user.id,connection.id]);
    await repo.saveSecretWith(db,connection.id,'mailbox-tokens',JSON.stringify({access_token:'synthetic-native-mail-token',expires_at:Date.now()+3600_000}));
  });
  return{accountId,connectionId:z.uuid().parse(connection.id),repo};
}
