import {describe,it,expect} from 'vitest';
import {randomBytes} from 'node:crypto';
import {operatorFixture} from '../support/operator';
import {startOperatorConsole} from '../../apps/server/src/operator/console';

describe('separate authenticated local operator console',()=>{
  it('requires its own single-use terminal identity, exact host/origin and session CSRF, never workspace cookies',async()=>{
    const fixture=await operatorFixture(),consoleServer=await startOperatorConsole(fixture.service,new URL('../../apps/server/operator/',import.meta.url),{port:0,token:randomBytes(32).toString('base64url')});
    try{
      const options={headers:{Origin:consoleServer.origin}};
      expect((await fetch(`${consoleServer.origin}/operator/status`,{headers:{...options.headers,Cookie:'ofe_session=synthetic-workspace-cookie'}})).status).toBe(401);
      expect((await fetch(`${consoleServer.origin}/operator/session`,{method:'POST',headers:{Origin:'https://unrelated.example.test','Content-Type':'application/json'},body:JSON.stringify({token:consoleServer.token})})).status).toBe(400);
      const signed=await fetch(`${consoleServer.origin}/operator/session`,{method:'POST',headers:{...options.headers,'Content-Type':'application/json'},body:JSON.stringify({token:consoleServer.token})}),session=await signed.json(),cookie=signed.headers.getSetCookie()[0]!.split(';')[0]!;
      expect(signed.status).toBe(200);expect(session.value.csrf).toBeTypeOf('string');
      expect((await fetch(`${consoleServer.origin}/operator/session`,{method:'POST',headers:{...options.headers,'Content-Type':'application/json'},body:JSON.stringify({token:consoleServer.token})})).status).toBe(401);
      const status=await fetch(`${consoleServer.origin}/operator/status`,{headers:{...options.headers,Cookie:cookie}});expect(status.status).toBe(200);const body=await status.json();
      expect(JSON.stringify(body)).not.toContain('DATABASE_URL');expect(JSON.stringify(body)).not.toContain('operator-key.pem');expect(JSON.stringify(body)).not.toContain('bootstrap password');
      const request={action:'initialize',expectedRevision:body.value.revision};
      expect((await fetch(`${consoleServer.origin}/operator/plans`,{method:'POST',headers:{...options.headers,'Content-Type':'application/json',Cookie:cookie},body:JSON.stringify(request)})).status).toBe(400);
      const plan=await fetch(`${consoleServer.origin}/operator/plans`,{method:'POST',headers:{...options.headers,'Content-Type':'application/json',Cookie:cookie,'X-OFE-Operator-CSRF':session.value.csrf},body:JSON.stringify(request)});expect(plan.status).toBe(200);
      expect((await fetch(`${consoleServer.origin}/operator/status`,{headers:{...options.headers,Cookie:cookie,'Sec-Fetch-Site':'same-site'}})).status).toBe(400);
      const renewed=consoleServer.issueTerminalToken();
      expect((await fetch(`${consoleServer.origin}/operator/session`,{method:'POST',headers:{...options.headers,'Content-Type':'application/json'},body:JSON.stringify({token:consoleServer.token})})).status).toBe(401);
      expect((await fetch(`${consoleServer.origin}/operator/session`,{method:'POST',headers:{...options.headers,'Content-Type':'application/json'},body:JSON.stringify({token:renewed})})).status).toBe(200);
      expect((await fixture.service.status()).initialized).toBe(false);
    }finally{await consoleServer.close();await fixture.close();}
  });
});
