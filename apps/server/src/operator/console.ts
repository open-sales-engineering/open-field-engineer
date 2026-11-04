import {createServer} from 'node:http';
import {randomBytes,createHash,timingSafeEqual} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import express from 'express';
import helmet from 'helmet';
import {parseCookie} from 'cookie';
import {z} from 'zod';
import {StorageError} from '../../../../packages/platform/src/protected-storage.js';
import type {OperatorService} from './service.js';

const hash=(value:string)=>createHash('sha256').update(value).digest();
const same=(first:string,second:string)=>timingSafeEqual(hash(first),hash(second));
export async function startOperatorConsole(service:OperatorService,assets:URL,options:{port?:number;token?:string}={}){
  const app=express(),server=createServer(app);
  let tokenHash=Buffer.alloc(32),expires=0,tokenConsumed=false,session:{cookie:string;csrf:string;expires:number}|undefined,origin='',attempts:number[]=[];
  function issueTerminalToken(value=randomBytes(32).toString('base64url')){tokenHash.fill(0);tokenHash=hash(value);expires=Date.now()+600_000;tokenConsumed=false;return value;}
  const token=issueTerminalToken(options.token);
  app.disable('x-powered-by');
  app.use(helmet({contentSecurityPolicy:{directives:{defaultSrc:["'self'"],scriptSrc:["'self'"],styleSrc:["'self'"],connectSrc:["'self'"],objectSrc:["'none'"],frameAncestors:["'none'"],baseUri:["'none'"],formAction:["'self'"],upgradeInsecureRequests:null}},strictTransportSecurity:false,referrerPolicy:{policy:'no-referrer'}}));
  app.use((request,response,next)=>{
    response.setHeader('Cache-Control','no-store');
    if(!origin||request.get('host')!==new URL(origin).host){next(new StorageError('OFE_OPERATOR_HOST','The local operator console only accepts its exact loopback host and port.'));return;}
    const site=request.get('sec-fetch-site');if(site&&site!=='same-origin'&&site!=='none'){next(new StorageError('OFE_OPERATOR_ORIGIN','Cross-site or cross-port operator requests are refused.'));return;}
    next();
  });
  app.use(express.json({limit:'16kb',strict:true}));
  function verifyOrigin(request:express.Request){
    if(request.get('origin')!==origin||!request.is('application/json'))throw new StorageError('OFE_OPERATOR_ORIGIN','Use an exact same-origin JSON operator request. No CORS or workspace-authentication fallback is available.');
  }
  function authenticated(request:express.Request,mutation=false){
    const cookie=parseCookie(request.headers.cookie??'').ofe_operator;
    if(!session||session.expires<=Date.now()||!cookie||!same(cookie,session.cookie))throw new StorageError('OFE_OPERATOR_AUTH','Sign in using the current one-time token from the trusted operator terminal.');
    if(mutation){verifyOrigin(request);if(!same(request.get('x-ofe-operator-csrf')??'',session.csrf))throw new StorageError('OFE_OPERATOR_CSRF','The exact operator session confirmation token is required.');}
    else if(request.get('sec-fetch-site')!=='same-origin'&&request.get('origin')!==origin&&!same(request.get('x-ofe-operator-csrf')??'',session.csrf))throw new StorageError('OFE_OPERATOR_ORIGIN','Sensitive operator reads require the exact same-origin session.');
    return session;
  }
  app.post('/operator/session',(request,response)=>{
    verifyOrigin(request);const input=z.object({token:z.string().min(32).max(200)}).strict().parse(request.body);
    attempts=attempts.filter(at=>at>Date.now()-60_000);if(attempts.length>=5)throw new StorageError('OFE_OPERATOR_RATE','Operator sign-in is limited to five attempts per minute.');attempts.push(Date.now());
    if(tokenConsumed||expires<=Date.now()||!timingSafeEqual(hash(input.token),tokenHash))throw new StorageError('OFE_OPERATOR_AUTH','The terminal token is invalid, expired or already used. No workspace credentials are accepted.');
    tokenConsumed=true;session={cookie:randomBytes(32).toString('base64url'),csrf:randomBytes(32).toString('base64url'),expires:Date.now()+1_200_000};
    response.cookie('ofe_operator',session.cookie,{httpOnly:true,sameSite:'strict',path:'/',maxAge:1_200_000});response.json({ok:true,value:{csrf:session.csrf}});
  });
  app.get('/operator/session',(request,response)=>{const current=authenticated(request);response.json({ok:true,value:{csrf:current.csrf}});});
  app.get('/operator/status',async(request,response)=>{authenticated(request);response.json({ok:true,value:await service.status()});});
  app.post('/operator/plans',async(request,response)=>{authenticated(request,true);response.json({ok:true,value:await service.plan(request.body)});});
  app.post('/operator/executions',async(request,response)=>{authenticated(request,true);response.json({ok:true,value:await service.execute(request.body)});});
  app.get('/operator/archives/:id',async(request,response)=>{
    authenticated(request);const archive=await service.archive(z.uuid().parse(request.params.id));
    response.setHeader('Content-Type','application/octet-stream');response.setHeader('Content-Disposition',`attachment; filename="${archive.backup.id}.ofebkp"`);response.setHeader('Content-Length',archive.backup.bytes);response.sendFile(archive.path);
  });
  app.get('/',(_request,response)=>{response.sendFile(fileURLToPath(new URL('index.html',assets)));});
  for(const name of['operator.js','operator.css'])app.get(`/${name}`,(_request,response)=>{response.sendFile(fileURLToPath(new URL(name,assets)));});
  app.use((_request,_response,next)=>next(new StorageError('OFE_OPERATOR_NOT_FOUND','This fixed operator route is unavailable.')));
  app.use((error:unknown,_request:express.Request,response:express.Response,next:express.NextFunction)=>{
    if(response.headersSent){next(error);return;}
    const code=error instanceof StorageError?error.code:error instanceof z.ZodError?'OFE_OPERATOR_INPUT':'OFE_OPERATOR_FAILED',message=error instanceof StorageError?error.message:error instanceof z.ZodError?'Operator input/state is invalid. No supplied values or private records were logged.':'The operator action failed. Inspect its consumed outcome and local storage/services; no automatic retry or privileged fallback occurred.';
    if(code!=='OFE_OPERATOR_AUTH')console.error(`[${code}] ${message}`);
    const status=code==='OFE_OPERATOR_AUTH'?401:code==='OFE_OPERATOR_RATE'?429:code==='OFE_OPERATOR_NOT_FOUND'?404:400;
    response.status(status).json({ok:false,error:{code,message}});
  });
  try{
    await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(options.port??service.config.consolePort,'127.0.0.1',resolve);});
    const address=server.address();if(!address||typeof address==='string')throw new StorageError('OFE_OPERATOR_BIND','The exact loopback operator listener could not be established.');
    origin=`http://127.0.0.1:${address.port}`;await service.status();
    return{origin,token,issueTerminalToken,close:async()=>{server.closeIdleConnections();await service.close();server.closeAllConnections();await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));}};
  }catch(error){server.closeAllConnections();server.close();await service.close();throw error;}
}
