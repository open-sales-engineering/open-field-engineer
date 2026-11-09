import {describe,expect,it,vi} from 'vitest';
import {randomUUID,createHash} from 'node:crypto';
import {NativeSessionGate,assertNativeSender} from '../../apps/desktop/src/native-session';

const hash=(text:string)=>createHash('sha256').update(text).digest('hex');
describe('native bridge trusted frame and actual authenticated owner boundaries',()=>{
  it('admits only the configured actual main frame, without blocking unrelated HTTPS SSO navigation',()=>{
    expect(()=>assertNativeSender('https://app.example.test',7,{contentsId:7,mainFrame:true,frameUrl:'https://app.example.test/?page=knowledge'})).not.toThrow();
    for(const input of[{contentsId:8,mainFrame:true,frameUrl:'https://app.example.test'},{contentsId:7,mainFrame:false,frameUrl:'https://app.example.test'},{contentsId:7,mainFrame:true,frameUrl:'https://login.example.test'},{contentsId:7,mainFrame:true,frameUrl:'data:text/html,untrusted'}])expect(()=>assertNativeSender('https://app.example.test',7,input)).toThrow(/Native operations/);
  });
  it('rechecks the real session, rejects workspace spoofing and fences a pending operation after forgetting',async()=>{
    const scope={userId:randomUUID(),workspaceId:randomUUID()},changed=vi.fn();let csrf='synthetic-original-session';
    const http=vi.fn<typeof fetch>().mockImplementation(async()=>Response.json({ok:true,value:{user:{id:scope.userId,email:'synthetic-native-owner@example.test',displayName:'Synthetic owner',isPlatformAdmin:false},workspaces:[{id:scope.workspaceId,name:'Synthetic workspace',role:'member'}],csrfToken:csrf}}));
    const gate=new NativeSessionGate('https://app.example.test',http,changed),authority=await gate.authority(scope);
    await expect(gate.authority({...scope,workspaceId:randomUUID()})).rejects.toMatchObject({code:'OFE_NATIVE_SCOPE'});
    csrf='synthetic-new-session';await expect(authority.verify()).rejects.toMatchObject({code:'OFE_NATIVE_STALE'});expect(changed).toHaveBeenCalledOnce();
    const current=await gate.authority(scope);gate.forget();await expect(current.verify()).rejects.toMatchObject({code:'OFE_NATIVE_STALE'});
    expect(JSON.stringify(authority)).not.toContain('synthetic-original-session');expect(http.mock.calls.every(([url,init])=>String(url).startsWith('https://app.example.test/api/v1/')&&init?.redirect==='error')).toBe(true);
  });
  it('checks current remote source versions and content rather than trusting a renderer-supplied document',async()=>{
    const scope={userId:randomUUID(),workspaceId:randomUUID()},id=randomUUID(),content='# Synthetic remote document';let version=1;
    const http=vi.fn<typeof fetch>().mockImplementation(async input=>Response.json({ok:true,value:String(input).endsWith('/auth/session')?{user:{id:scope.userId,email:'synthetic-native-owner@example.test',displayName:'Synthetic owner',isPlatformAdmin:false},workspaces:[{id:scope.workspaceId,name:'Synthetic workspace',role:'member'}],csrfToken:'synthetic-session'}:{id,title:'Synthetic remote note',path:'knowledge/synthetic.md',content,contentHash:hash(content),kind:'knowledge',version,projection:'ready',updatedAt:'2026-01-05T12:00:00.000Z'}}));
    const authority=await new NativeSessionGate('https://app.example.test',http,()=>{}).authority(scope);
    expect((await authority.resource({kind:'document',id,version:1})).contentHash).toBe(hash(content));version=2;
    await expect(authority.resource({kind:'document',id,version:1})).rejects.toMatchObject({code:'OFE_NATIVE_STALE'});
    expect(new Headers(http.mock.calls.find(([url])=>String(url).endsWith(`/documents/${id}`))?.[1]?.headers).get('X-OFE-Workspace')).toBe(scope.workspaceId);
  });
  it('does not follow login redirects or expose server/native error bodies',async()=>{
    const scope={userId:randomUUID(),workspaceId:randomUUID()},http=vi.fn<typeof fetch>().mockResolvedValue(Response.json({private:'synthetic-private-error-body'},{status:401}));
    await expect(new NativeSessionGate('https://app.example.test',http,()=>{}).authority(scope)).rejects.toMatchObject({code:'OFE_NATIVE_AUTH'});
  });
  it('refuses native authority until an initial password has been changed',async()=>{
    const scope={userId:randomUUID(),workspaceId:randomUUID()},changed=vi.fn();
    const http=vi.fn<typeof fetch>().mockResolvedValue(Response.json({ok:true,value:{user:{id:scope.userId,email:'synthetic-initial@example.test',displayName:'Synthetic initial owner',isPlatformAdmin:true,passwordChangeRequired:true},workspaces:[{id:scope.workspaceId,name:'Synthetic workspace',role:'owner'}],csrfToken:'synthetic-initial-session'}}));
    await expect(new NativeSessionGate('https://app.example.test',http,changed).authority(scope)).rejects.toMatchObject({code:'OFE_NATIVE_PASSWORD_CHANGE'});
    expect(changed).toHaveBeenCalledOnce();
  });
});
