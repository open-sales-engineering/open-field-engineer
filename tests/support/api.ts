import {createServer} from 'node:http';

export async function apiFixture(){
  const requests:{method:string;path:string;authorization:string|undefined;apiKey:string|undefined;body:unknown}[]=[];
  let status=200;let reply:unknown={records:[{id:'synthetic-1',name:'Synthetic API record'}]};let delay=0;
  const server=createServer((request,response)=>{
    void(async()=>{
      const chunks:Buffer[]=[];for await(const chunk of request)chunks.push(Buffer.from(chunk));
      const text=Buffer.concat(chunks).toString('utf8');
      requests.push({method:request.method??'',path:request.url??'',authorization:request.headers.authorization,apiKey:typeof request.headers['x-api-key']==='string'?request.headers['x-api-key']:undefined,body:text?JSON.parse(text):undefined});
      const send=()=>{response.statusCode=status;response.setHeader('Content-Type','application/json');response.end(status===204?'':JSON.stringify(reply));};
      if(delay){const timer=setTimeout(send,delay);response.once('close',()=>clearTimeout(timer));}else send();
    })().catch(()=>{response.statusCode=500;response.end();});
  });
  await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  const address=server.address();if(!address||typeof address==='string')throw new Error('Synthetic API port missing.');
  return{
    url:`http://127.0.0.1:${address.port}`,requests,
    setReply(value:unknown,code=200){reply=value;status=code;},
    setDelay(value:number){delay=value;},
    async close(){server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));},
  };
}
