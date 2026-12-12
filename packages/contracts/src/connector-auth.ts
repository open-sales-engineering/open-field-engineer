import {z} from 'zod';

const managedHeaders=/^(?:host|cookie|origin|content-length|content-type|connection|transfer-encoding|proxy-authorization|accept|user-agent|mcp-session-id|mcp-protocol-version|last-event-id)$/i;
const printable=/^[\x20-\x7E]+$/;
export const authHeaderName=z.string().regex(/^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,100}$/,'Use a valid HTTP header name.')
  .refine(name=>!managedHeaders.test(name),'This header is managed by the connection itself.');
const plainHeaderName=authHeaderName.refine(name=>name.toLowerCase()!=='authorization','Send credentials as the token or a secret header, never as a plain header.');
const headerValue=z.string().min(1,'Give every additional header a value, as Name: value.').max(2000).regex(printable,'Use one line of printable ASCII.');
// A record whose names are checked one by one, so a rejected name is reported with the reason it was rejected.
const named=(name:z.ZodType<string>,value:z.ZodType<string>,limit:number,subject:string)=>z.record(z.string(),value).superRefine((entries,context)=>{
  const names=Object.keys(entries);
  if(names.length>limit)context.addIssue({code:'custom',message:`Use at most ${limit} ${subject}.`});
  for(const key of names){
    const checked=name.safeParse(key);
    if(!checked.success)context.addIssue({code:'custom',path:[key],message:`${key||'(empty name)'}: ${checked.error.issues[0]?.message??'Use a valid name.'}`});
  }
});

// How a token connection presents its credential, and what else every request to the MCP endpoint carries.
export const connectorAuthSchema=z.object({
  tokenHeader:authHeaderName.optional(),
  tokenScheme:z.string().regex(/^[A-Za-z0-9._~+-]{0,40}$/,'Use a single word such as Bearer, or leave it empty to send the bare token.').optional(),
  headers:named(plainHeaderName,headerValue,10,'additional headers').optional(),
  secretHeaders:z.array(authHeaderName).max(5).optional(),
}).strict().superRefine((value,context)=>{
  const names=[...Object.keys(value.headers??{}),...value.secretHeaders??[],...value.tokenHeader?[value.tokenHeader]:[]].map(name=>name.toLowerCase());
  if(new Set(names).size!==names.length)context.addIssue({code:'custom',message:'Use each header name once across the token, additional and secret headers.'});
});
export type ConnectorAuth=z.infer<typeof connectorAuthSchema>;
export const secretHeaderValuesSchema=named(authHeaderName,z.string().min(1).max(4096).regex(printable,'Use one line of printable ASCII.'),5,'secret headers');

const managedParameters=/^(?:client_id|client_secret|client_assertion|client_assertion_type|redirect_uri|response_type|state|code|code_challenge|code_challenge_method|code_verifier|scope|resource|grant_type|refresh_token)$/;
export const oauthParametersSchema=named(
  z.string().regex(/^[A-Za-z0-9_.-]{1,60}$/,'Use a plain parameter name.').refine(name=>!managedParameters.test(name),'This OAuth parameter is set by the sign-in itself.'),
  z.string().min(1).max(500).regex(printable,'Use one line of printable ASCII.'),10,'additional sign-in parameters',
);
export const oauthClientAuthentications=['auto','none','client_secret_post','client_secret_basic'] as const;
export type OAuthClientAuthentication=typeof oauthClientAuthentications[number];

export const defaultTokenHeader='Authorization',defaultTokenScheme='Bearer';
export function tokenHeader(auth:ConnectorAuth|undefined,token:string):[string,string]{
  const scheme=auth?.tokenScheme??(auth?.tokenHeader&&auth.tokenHeader.toLowerCase()!=='authorization'?'':defaultTokenScheme);
  return[auth?.tokenHeader??defaultTokenHeader,scheme?`${scheme} ${token}`:token];
}
