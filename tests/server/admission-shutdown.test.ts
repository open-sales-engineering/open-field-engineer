import {expect,it,vi} from 'vitest';
import {testServer} from '../support/server';

it('refuses a request whose asynchronous admission finishes after runtime shutdown',async()=>{
  const server=await testServer(),entered=Promise.withResolvers<void>(),resume=Promise.withResolvers<void>();
  const admission=server.application.database.assertAdmission.bind(server.application.database);
  const blocked=vi.spyOn(server.application.database,'assertAdmission').mockImplementationOnce(async()=>{
    await admission();entered.resolve();await resume.promise;
  });
  try{
    const pending=fetch(`${server.origin}/api/v1/health`);
    await Promise.race([entered.promise,pending.then(()=>{throw new Error('The synthetic request did not pause at admission.');})]);
    await server.application.close();resume.resolve();
    const response=await pending,body=await response.json();
    expect(response.status).toBe(503);
    expect(body.error.code).toBe('OFE_SERVER_DRAINING');
    expect(body.error.requestId).toBe(response.headers.get('x-request-id'));
    expect(response.headers.get('cache-control')).toBe('no-store');
  }finally{resume.resolve();blocked.mockRestore();await server.close();}
},30_000);
