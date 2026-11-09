import {afterEach,beforeEach,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {appendFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {testServer,TestClient,testRepository} from '../support/server';
import {mcpFixture} from '../support/mcp';

describe('private source-safe diagnostic downloads and non-replaying recovery',()=>{
  let server:Awaited<ReturnType<typeof testServer>>,client:TestClient;
  beforeEach(async()=>{server=await testServer();client=new TestClient(server.origin);await client.login();});
  afterEach(async()=>{await server.close();});
  it('exports only real admitted owner/workspace failures and exact correlation IDs',async()=>{
    const failure=await client.request(`/api/v1/calls/${randomUUID()}`),requestId=failure.headers.get('x-request-id');
    const invitation=(await(await client.request('/api/v1/invitations','POST',{email:'synthetic-log-peer@example.test',role:'member'})).json()).value,peer=new TestClient(server.origin);await peer.acceptInvitation(new URL(invitation.url).searchParams.get('invite')!,'Synthetic diagnostic peer');
    const other=await peer.request(`/api/v1/calls/${randomUUID()}`),otherId=other.headers.get('x-request-id');
    const response=await client.request(`/api/v1/operations/logs?requestId=${requestId}`),logs=(await response.json()).value;
    expect(response.status).toBe(200);expect(logs.events).toHaveLength(1);expect(logs.events[0]).toMatchObject({event:'http.failed',code:'OFE_NOT_FOUND',requestId});expect(JSON.stringify(logs)).not.toContain(otherId);
    const diagnostics=(await(await client.request('/api/v1/operations')).json()).value;expect(diagnostics.logging.state).toBe('ready');expect(diagnostics.runtime.runtimeId).toBe(logs.runtimeId);
    expect((await client.request(`/api/v1/operations/logs?userId=${randomUUID()}`)).status).toBe(400);
  });
  it('logs failed durable work without persisting prompts or provider responses',async()=>{
    const remote=await mcpFixture();try{
      const providerId=randomUUID();remote.setModelReply('');
      await client.request(`/api/v1/providers/${providerId}`,'PUT',{config:{id:providerId,label:'Synthetic diagnostic model',kind:'compatible',baseUrl:`${remote.url}/v1`,model:'fixture-model',keyMode:'none'}});
      const id=randomUUID();await client.request('/api/v1/jobs','POST',{runId:id,threadId:id,providerId,prompt:'synthetic-private-job-prompt',workflow:'chat',connectorIds:[]});
      await expect.poll(async()=>(await(await client.request(`/api/v1/jobs/${id}`)).json()).value.status).toBe('failed');
      const logs=(await(await client.request(`/api/v1/operations/logs?requestId=${id}`)).json()).value;expect(logs.events.some((event:{event:string;jobId:string})=>event.event==='job.failed'&&event.jobId===id)).toBe(true);expect(JSON.stringify(logs)).not.toContain('synthetic-private-job-prompt');expect(JSON.stringify(logs)).not.toContain(remote.url);
    }finally{await remote.close();}
  });
  it('reconciles exactly expired owned leases without launching queued tasks or replaying effects',async()=>{
    const repo=await testRepository(server,client),expired=randomUUID(),queued=randomUUID(),providerId=randomUUID(),remote=await mcpFixture();
    try{
      await client.request(`/api/v1/providers/${providerId}`,'PUT',{config:{id:providerId,label:'Synthetic recovery model',kind:'compatible',baseUrl:`${remote.url}/v1`,model:'fixture-model',keyMode:'none'}});
      for(const[id,status]of[[expired,'running'],[queued,'queued']]as const)await repo.transaction(db=>db.query("INSERT INTO jobs(workspace_id,user_id,id,kind,status,request,lease_owner,lease_expires_at) VALUES($1,$2,$3,'chat',$4,$5,$6,now()-interval '5 seconds')",[client.workspaceId,repo.principal.user.id,id,status,{runId:id,threadId:id,providerId,prompt:'Synthetic unreplayed pending action',connectorIds:[],workflow:'chat'},randomUUID()]));
      expect((await client.request('/api/v1/operations/recoveries','POST',{})).status).toBe(400);
      const response=await client.request('/api/v1/operations/recoveries','POST',{confirm:true}),value=(await response.json()).value;expect(response.status).toBe(200);expect(value.interrupted).toBe(1);
      expect((await(await client.request(`/api/v1/jobs/${expired}`)).json()).value.status).toBe('failed');expect((await(await client.request(`/api/v1/jobs/${queued}`)).json()).value.status).toBe('queued');expect(remote.modelRequests).toEqual([]);
    }finally{await remote.close();}
  });
  it('reports corrupt/degraded log storage explicitly instead of downloading an empty success',async()=>{
    await appendFile(join(server.application.config.dataDirectory,'logs','app.log'),'{"private":"synthetic-corrupt-marker"}\n');
    const response=await client.request('/api/v1/operations/logs');expect(response.status).toBe(503);expect(JSON.stringify(await response.json())).not.toContain('synthetic-corrupt-marker');
    expect((await(await client.request('/api/v1/operations')).json()).value.logging.state).toBe('degraded');
    expect((await client.request('/api/v1/operations/recoveries','POST',{confirm:true})).status).toBe(503);
    await server.application.database.operationalLog?.flush();
    await rm(join(server.application.config.dataDirectory,'logs','app.log'));
    expect((await client.request('/api/v1/operations/recoveries','POST',{confirm:true})).status).toBe(200);
    expect((await(await client.request('/api/v1/operations')).json()).value.logging.state).toBe('ready');
  });
});
