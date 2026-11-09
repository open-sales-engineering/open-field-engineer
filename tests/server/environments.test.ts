import {afterEach,describe,expect,it} from 'vitest';
import {testServer,TestClient} from '../support/server';

describe('development and production runtime isolation',()=>{
  const servers:Awaited<ReturnType<typeof testServer>>[]=[];
  afterEach(async()=>{for(const server of servers.splice(0))await server.close();});

  it('keeps separate database records and cookie namespaces on the same host',async()=>{
    const development=await testServer({NODE_ENV:'development'});servers.push(development);
    const production=await testServer({NODE_ENV:'production'});servers.push(production);
    const dev=new TestClient(development.origin),prod=new TestClient(production.origin);
    const devLogin=await dev.login(),prodLogin=await prod.login();
    expect(devLogin.headers.getSetCookie().some(cookie=>cookie.startsWith('ofe_dev_session='))).toBe(true);
    expect(prodLogin.headers.getSetCookie().some(cookie=>cookie.startsWith('ofe_session='))).toBe(true);
    expect(development.databaseName).not.toBe(production.databaseName);
    expect((await dev.request('/api/v1/workspace/mutations','POST',{type:'save-account',name:'Fictional development-only account',industry:'Testing',website:'',notes:'Must not appear in production.'})).status).toBe(200);
    expect((await(await prod.request('/api/v1/state')).json()).value.workspace.accounts).toEqual([]);
    const cookie=prodLogin.headers.getSetCookie().find(cookie=>cookie.startsWith('ofe_session='))!.split(';')[0]!;
    expect((await dev.request('/api/v1/auth/session','GET',undefined,{Cookie:cookie})).status).toBe(401);
  },15_000);
});
