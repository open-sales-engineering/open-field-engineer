import {describe,expect,it} from 'vitest';
import {connectorAuthSchema,connectorConfigSchema,connectorSaveSchema,oauthParametersSchema,tokenHeader} from '@ofe/contracts';

const base={id:'11111111-1111-4111-8111-111111111111',label:'Synthetic',kind:'mcp',url:'https://mcp.example.test/mcp',enabled:false,allowedTools:[]};

describe('configurable connector authentication',()=>{
  it('presents a token as a bearer credential unless the connection says otherwise',()=>{
    expect(tokenHeader(undefined,'synthetic-key')).toEqual(['Authorization','Bearer synthetic-key']);
    expect(tokenHeader({tokenHeader:'X-Api-Key'},'synthetic-key')).toEqual(['X-Api-Key','synthetic-key']);
    expect(tokenHeader({tokenHeader:'X-Api-Key',tokenScheme:'Key'},'synthetic-key')).toEqual(['X-Api-Key','Key synthetic-key']);
    expect(tokenHeader({tokenScheme:'Token'},'synthetic-key')).toEqual(['Authorization','Token synthetic-key']);
    expect(tokenHeader({tokenScheme:''},'synthetic-key')).toEqual(['Authorization','synthetic-key']);
  });
  it('accepts additional and secret headers and refuses headers the connection owns',()=>{
    expect(connectorAuthSchema.safeParse({tokenHeader:'X-Api-Key',tokenScheme:'',headers:{'X-Workspace-Id':'synthetic'},secretHeaders:['X-Second-Key']}).success).toBe(true);
    for(const auth of[
      {headers:{Host:'attacker.example.test'}},{headers:{Cookie:'synthetic=1'}},{headers:{authorization:'Bearer synthetic'}},{headers:{'Mcp-Session-Id':'synthetic'}},
      {headers:{'X-Line':'one\ntwo'}},{headers:{'Bad Name':'synthetic'}},{secretHeaders:['Content-Type']},{tokenHeader:'Accept'},{tokenScheme:'two words'},
      {headers:{'X-Key':'synthetic'},secretHeaders:['x-key']},{tokenHeader:'X-Key',headers:{'x-key':'synthetic'}},{unknown:true},
      {headers:Object.fromEntries(Array.from({length:11},(_,index)=>[`X-Header-${index}`,'synthetic']))},
    ])expect(connectorAuthSchema.safeParse(auth).success,JSON.stringify(auth)).toBe(false);
  });
  it('lets a sign-in add parameters but never replace the ones that secure it',()=>{
    expect(oauthParametersSchema.safeParse({access_type:'offline',prompt:'consent',audience:'https://api.example.test'}).success).toBe(true);
    for(const name of['client_id','redirect_uri','state','code_challenge','scope','resource','response_type'])expect(oauthParametersSchema.safeParse({[name]:'synthetic'}).success,name).toBe(false);
    expect(oauthParametersSchema.safeParse({'bad name':'synthetic'}).success).toBe(false);
  });
  it('ties each option to the authentication mode it belongs to',()=>{
    expect(connectorConfigSchema.safeParse({...base,authMode:'token',keyMode:'stored',auth:{tokenHeader:'X-Api-Key'}}).success).toBe(true);
    expect(connectorConfigSchema.safeParse({...base,authMode:'none',keyMode:'none',auth:{headers:{'X-Workspace-Id':'synthetic'}}}).success).toBe(true);
    expect(connectorConfigSchema.safeParse({...base,authMode:'none',keyMode:'none',auth:{tokenHeader:'X-Api-Key'}}).success).toBe(false);
    expect(connectorConfigSchema.safeParse({...base,authMode:'oauth',keyMode:'none',oauth:{registration:'dynamic',scopes:[]},auth:{tokenScheme:'Token'}}).success).toBe(false);
    expect(connectorConfigSchema.safeParse({...base,authMode:'oauth',keyMode:'none',oauth:{registration:'dynamic',scopes:[],clientAuthentication:'client_secret_basic',authorizationParameters:{access_type:'offline'},resourceIndicator:false},auth:{secretHeaders:['X-Tenant-Key']}}).success).toBe(true);
    expect(connectorConfigSchema.safeParse({...base,authMode:'oauth',keyMode:'none',oauth:{registration:'dynamic',scopes:[],clientAuthentication:'private_key_jwt'}}).success).toBe(false);
    expect(connectorConfigSchema.safeParse({...base,kind:'issues',repository:'example/synthetic',keyMode:'none',auth:{headers:{'X-Workspace-Id':'synthetic'}}}).success).toBe(false);
  });
  it('carries secret header values only on save',()=>{
    const config={...base,authMode:'token',keyMode:'stored',auth:{secretHeaders:['X-Second-Key']}};
    expect(connectorSaveSchema.safeParse({config,apiKey:'synthetic-key',secretHeaders:{'X-Second-Key':'synthetic-second-key'}}).success).toBe(true);
    expect(connectorSaveSchema.safeParse({config,secretHeaders:{'X-Second-Key':'line\nbreak'}}).success).toBe(false);
    expect(connectorConfigSchema.safeParse({...config,auth:{secretHeaders:{'X-Second-Key':'synthetic-second-key'}}}).success).toBe(false);
  });
});
