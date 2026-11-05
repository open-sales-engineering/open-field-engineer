import {createServer} from 'node:http';

export async function apiFixture(){
  type Request={method:string;path:string;authorization:string|undefined;apiKey:string|undefined;body:unknown};
  const requests:Request[]=[];
  let handler:((request:Request)=>{value:unknown;status?:number})|undefined;
  let status=200;let reply:unknown={records:[{id:'synthetic-1',name:'Synthetic API record'}]};let delay=0;
  const server=createServer((request,response)=>{
    void(async()=>{
      const chunks:Buffer[]=[];for await(const chunk of request)chunks.push(Buffer.from(chunk));
      const text=Buffer.concat(chunks).toString('utf8');
      const observed={method:request.method??'',path:request.url??'',authorization:request.headers.authorization,apiKey:typeof request.headers['x-api-key']==='string'?request.headers['x-api-key']:undefined,body:text?JSON.parse(text):undefined};requests.push(observed);
      const specific=handler?.(observed),code=specific?.status??status,value=specific?specific.value:reply;
      const send=()=>{response.statusCode=code;response.setHeader('Content-Type','application/json');response.end(code===204?'':JSON.stringify(value));};
      if(delay){const timer=setTimeout(send,delay);response.once('close',()=>clearTimeout(timer));}else send();
    })().catch(()=>{response.statusCode=500;response.end();});
  });
  await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  const address=server.address();if(!address||typeof address==='string')throw new Error('Synthetic API port missing.');
  return{
    url:`http://127.0.0.1:${address.port}`,requests,
    setReply(value:unknown,code=200){reply=value;status=code;},
    setHandler(value:(request:Request)=>{value:unknown;status?:number}){handler=value;},
    setDelay(value:number){delay=value;},
    async close(){server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));},
  };
}
