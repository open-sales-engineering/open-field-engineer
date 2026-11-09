import {describe,expect,it,vi} from 'vitest';
import {testServer,TestClient} from '../support/server';

describe('development-only initial administrator password',()=>{
  it('restricts initial sessions, requires a strong changed password and revokes older sessions',async()=>{
    const server=await testServer({NODE_ENV:'development',OFE_BOOTSTRAP_EMAIL:'admin@example.test',OFE_BOOTSTRAP_PASSWORD:'admin'});
    try{
      const owner=new TestClient(server.origin);await owner.login('admin','admin');
      expect((await(await owner.request('/api/v1/auth/options')).json()).value).toMatchObject({developmentLogin:true,initialPasswordChangeRequired:true});
      const pending=(await(await owner.request('/api/v1/auth/session')).json()).value;
      expect(pending.user.passwordChangeRequired).toBe(true);
      for(const path of['/api/v1/state','/api/v1/experience'])expect((await owner.request(path)).status).toBe(403);
      expect((await owner.request('/api/v1/demo-workspaces','POST')).status).toBe(403);
      const older=new TestClient(server.origin);await older.login('admin','admin');
      const path='/api/v1/auth/password/changes',newPassword='Synthetic-replacement-password-42!';
      expect((await owner.request(path,'POST',{currentPassword:'admin',newPassword:'short',confirmPassword:'short'})).status).toBe(400);
      expect((await owner.request(path,'POST',{currentPassword:'wrong',newPassword,confirmPassword:newPassword})).status).toBe(400);
      expect((await owner.request(path,'POST',{currentPassword:'admin',newPassword,confirmPassword:newPassword},{'X-OFE-CSRF':''})).status).toBe(403);
      expect((await owner.request(path,'POST',{currentPassword:'admin',newPassword,confirmPassword:newPassword},{Origin:'https://synthetic-untrusted.example.test'})).status).toBe(403);
      expect((await owner.request(path,'POST',{currentPassword:'admin',newPassword,confirmPassword:'Different-synthetic-password-42!'})).status).toBe(400);
      const ready=Promise.withResolvers<void>(),finish=Promise.withResolvers<void>(),original=server.application.auth.createSession.bind(server.application.auth);
      const creation=vi.spyOn(server.application.auth,'createSession').mockImplementation(async(user,client)=>{
        const result=await original(user,client);
        if(user.passwordChangeRequired===false){ready.resolve();await finish.promise;}
        return result;
      });
      const changing=owner.request(path,'POST',{currentPassword:'admin',newPassword,confirmPassword:newPassword});
      let staleLogin:Promise<Response>|undefined;
      try{
        await Promise.race([ready.promise,changing.then(()=>{throw new Error('Password rotation ended before the synthetic concurrency barrier.');})]);
        staleLogin=new TestClient(server.origin).request('/api/v1/auth/login','POST',{email:'admin',password:'admin'});
        await expect.poll(async()=>Number((await server.application.database.pool.query("SELECT count(*) AS count FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND wait_event_type='Lock'")).rows[0].count)).toBeGreaterThan(0);
      }finally{finish.resolve();}
      const changed=await changing;
      if(!staleLogin)throw new Error('The synthetic overlapping login did not start.');
      expect((await staleLogin).status).toBe(401);creation.mockRestore();
      expect(changed.status).toBe(200);
      const session=(await changed.json()).value;
      expect(session.user.passwordChangeRequired).toBe(false);expect(session.csrfToken).not.toBe(pending.csrfToken);
      expect((await(await owner.request('/api/v1/auth/options')).json()).value.initialPasswordChangeRequired).toBe(false);
      expect((await owner.request('/api/v1/state')).status).toBe(200);
      expect((await older.request('/api/v1/auth/session')).status).toBe(401);
      expect((await new TestClient(server.origin).request('/api/v1/auth/login','POST',{email:'admin',password:'admin'})).status).toBe(401);
      await server.application.auth.initialize();
      const returning=new TestClient(server.origin);await returning.login('admin',newPassword);
      expect((await returning.request('/api/v1/state')).status).toBe(200);
    }finally{await server.close();}
  },30_000);
});
