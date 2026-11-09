import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import type {AuthSession} from '@ofe/contracts';
import {HttpClient} from '../../apps/web/src/api';

const signedOut=()=>Response.json({ok:false,error:{code:'OFE_AUTH_REQUIRED',message:'Sign in to continue.'}},{status:401});
const session=():AuthSession=>({user:{id:randomUUID(),email:'synthetic-session@example.test',displayName:'Synthetic owner',isPlatformAdmin:false},workspaces:[{id:randomUUID(),name:'Synthetic workspace',role:'owner'}],csrfToken:'synthetic-original-session'});
describe('HTTP client authentication and context fencing',()=>{
  beforeEach(()=>{
    vi.stubGlobal('window',new EventTarget());
    vi.stubGlobal('localStorage',{setItem:vi.fn()});
  });
  afterEach(()=>vi.unstubAllGlobals());
  it('keeps overlapping signed-out startup probes unauthenticated without expiring an absent session',async()=>{
    const first=Promise.withResolvers<Response>(),second=Promise.withResolvers<Response>();
    vi.stubGlobal('fetch',vi.fn<typeof fetch>().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise));
    const client=new HttpClient(),expired=vi.fn(()=>client.clear()),notifications=vi.fn();
    window.addEventListener('ofe:auth-required',expired);
    window.addEventListener('ofe:client-error',notifications);
    const firstProbe=client.getSession(),secondProbe=client.getSession();
    first.resolve(signedOut());const firstResult=await firstProbe;
    second.resolve(signedOut());const secondResult=await secondProbe;
    expect(firstResult).toMatchObject({ok:false,error:{code:'OFE_AUTH_REQUIRED'}});
    expect(secondResult).toMatchObject({ok:false,error:{code:'OFE_AUTH_REQUIRED'}});
    expect(expired).not.toHaveBeenCalled();expect(notifications).not.toHaveBeenCalled();
  });
  it('still expires a configured authenticated session on a current unauthorized response',async()=>{
    const authenticated=session(),client=new HttpClient(),expired=vi.fn(()=>client.clear());
    vi.stubGlobal('fetch',vi.fn<typeof fetch>().mockResolvedValue(signedOut()));
    window.addEventListener('ofe:auth-required',expired);
    client.configure(authenticated,authenticated.workspaces[0]!.id);
    await expect(client.load()).resolves.toMatchObject({ok:false,error:{code:'OFE_AUTH_REQUIRED'}});
    expect(expired).toHaveBeenCalledOnce();
  });
  it.each(['workspace','session','sign-out'] as const)('rejects a pending response after changing %s',async change=>{
    const authenticated=session(),client=new HttpClient(),reply=Promise.withResolvers<Response>(),expired=vi.fn();
    vi.stubGlobal('fetch',vi.fn<typeof fetch>().mockReturnValue(reply.promise));
    window.addEventListener('ofe:auth-required',expired);
    client.configure(authenticated,authenticated.workspaces[0]!.id);
    const pending=client.request('/synthetic-scope',z.string());
    if(change==='workspace'){
      const workspaceId=randomUUID();
      client.configure({...authenticated,workspaces:[{id:workspaceId,name:'Another synthetic workspace',role:'owner'}]},workspaceId);
    }
    else if(change==='session')client.configure({...authenticated,csrfToken:'synthetic-replacement-session'},authenticated.workspaces[0]!.id);
    else client.clear();
    reply.resolve(Response.json({ok:true,value:'Synthetic previous-context response'}));
    await expect(pending).resolves.toMatchObject({ok:false,error:{code:'OFE_CONTEXT_CHANGED'}});
    expect(expired).not.toHaveBeenCalled();
  });
  it('does not expire a new workspace when an older request later returns unauthorized',async()=>{
    const authenticated=session(),client=new HttpClient(),reply=Promise.withResolvers<Response>(),expired=vi.fn();
    vi.stubGlobal('fetch',vi.fn<typeof fetch>().mockReturnValue(reply.promise));
    window.addEventListener('ofe:auth-required',expired);
    client.configure(authenticated,authenticated.workspaces[0]!.id);
    const pending=client.load(),workspaceId=randomUUID();
    client.configure({...authenticated,workspaces:[{id:workspaceId,name:'New synthetic workspace',role:'owner'}]},workspaceId);
    reply.resolve(signedOut());
    await expect(pending).resolves.toMatchObject({ok:false,error:{code:'OFE_CONTEXT_CHANGED'}});
    expect(expired).not.toHaveBeenCalled();
  });
  it('can authenticate a workspace-less invitation request without replacing the saved workspace choice',async()=>{
    const authenticated={...session(),workspaces:[]},client=new HttpClient();
    const http=vi.fn<typeof fetch>().mockResolvedValue(Response.json({ok:true,value:'Synthetic invitation result'}));vi.stubGlobal('fetch',http);
    client.configure(authenticated);
    await expect(client.request('/auth/invitations/join',z.string(),'POST',{token:'synthetic-invitation-token'})).resolves.toMatchObject({ok:true});
    const headers=new Headers(http.mock.calls[0]?.[1]?.headers);
    expect(headers.get('X-OFE-CSRF')).toBe(authenticated.csrfToken);expect(headers.has('X-OFE-Workspace')).toBe(false);
    expect(localStorage.setItem).not.toHaveBeenCalled();
  });
});
