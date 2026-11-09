import { createServer } from 'node:http';
import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto';

export async function identityFixture(){
  const {publicKey,privateKey}=generateKeyPairSync('rsa',{modulusLength:2048});
  const kid='synthetic-key';
  const jwk={...publicKey.export({format:'jwk'}),kid,use:'sig',alg:'RS256'};
  const grants=new Map<string,{nonce:string;challenge:string;email:string;subject:string;badNonce:boolean}>();
  let origin='';
  let invalidNonce=false;
  const server=createServer((request,response)=>{
    void(async()=>{
      response.setHeader('Content-Type','application/json');
      if(request.url==='/.well-known/openid-configuration'){
        response.end(JSON.stringify({issuer:origin,authorization_endpoint:`${origin}/authorize`,token_endpoint:`${origin}/token`,jwks_uri:`${origin}/jwks`,response_types_supported:['code'],grant_types_supported:['authorization_code'],subject_types_supported:['public'],id_token_signing_alg_values_supported:['RS256'],token_endpoint_auth_methods_supported:['client_secret_post'],code_challenge_methods_supported:['S256']}));return;
      }
      if(request.url==='/jwks'){response.end(JSON.stringify({keys:[jwk]}));return;}
      if(request.url==='/token'&&request.method==='POST'){
        const chunks:Buffer[]=[];for await(const chunk of request)chunks.push(Buffer.from(chunk));
        const form=new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
        const code=form.get('code')??'';const grant=grants.get(code);grants.delete(code);
        const challenge=createHash('sha256').update(form.get('code_verifier')??'').digest('base64url');
        if(!grant||grant.challenge!==challenge||form.get('client_secret')!=='synthetic-client-secret'||form.get('client_id')!=='synthetic-client'){
          response.statusCode=400;response.end(JSON.stringify({error:'invalid_grant'}));return;
        }
        const now=Math.floor(Date.now()/1000);
        const header=Buffer.from(JSON.stringify({alg:'RS256',kid})).toString('base64url');
        const payload=Buffer.from(JSON.stringify({iss:origin,aud:'synthetic-client',sub:grant.subject,iat:now,exp:now+300,nonce:grant.badNonce?'invalid-synthetic-nonce':grant.nonce,email:grant.email,email_verified:true,name:'Synthetic SSO member'})).toString('base64url');
        const signature=sign('RSA-SHA256',Buffer.from(`${header}.${payload}`),privateKey).toString('base64url');
        response.end(JSON.stringify({access_token:'synthetic-identity-access',token_type:'Bearer',expires_in:300,id_token:`${header}.${payload}.${signature}`}));return;
      }
      response.statusCode=404;response.end(JSON.stringify({error:'not_found'}));
    })().catch(()=>{response.statusCode=500;response.end();});
  });
  await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  const address=server.address();if(!address||typeof address==='string')throw new Error('Identity fixture port missing');
  origin=`http://127.0.0.1:${address.port}`;
  return{
    origin,
    callback(authorizationUrl:string,email='owner@example.test',subject=`synthetic-subject:${email}`){
      const url=new URL(authorizationUrl);
      const nonce=url.searchParams.get('nonce');const challenge=url.searchParams.get('code_challenge');const callback=url.searchParams.get('redirect_uri');
      if(!nonce||!challenge||!callback||url.searchParams.get('code_challenge_method')!=='S256')throw new Error('OIDC did not request nonce and S256 PKCE');
      const code=randomUUID();grants.set(code,{nonce,challenge,email,subject,badNonce:invalidNonce});
      const target=new URL(callback);target.searchParams.set('code',code);target.searchParams.set('state',url.searchParams.get('state')??'');
      return`${target.pathname}${target.search}`;
    },
    setInvalidNonce(value:boolean){invalidNonce=value;},
    async close(){server.closeAllConnections();await new Promise<void>((resolve)=>server.close(()=>resolve()));},
  };
}
