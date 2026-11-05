import {afterEach,beforeEach,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {testServer,TestClient,testRepository} from '../support/server';
import {mcpFixture} from '../support/mcp';
import {Scheduler} from '../../apps/server/src/reminders';

describe('private reminders and persisted task schedules',()=>{
  let server:Awaited<ReturnType<typeof testServer>>;
  let remote:Awaited<ReturnType<typeof mcpFixture>>;
  let client:TestClient;
  beforeEach(async()=>{server=await testServer();remote=await mcpFixture();client=new TestClient(server.origin);await client.login();});
  afterEach(async()=>{await remote.close();await server.close();});
  async function reminder(title:string,priority='high',sourceRef?:string){
    const response=await client.request('/api/v1/reminders','POST',{title,description:'Synthetic personal work.',priority,status:'open',sourceRef});
    expect(response.status).toBe(201);return(await response.json()).value.find((row:{title:string})=>row.title===title);
  }
  it('keeps reminder priority/order/status and deletion tombstones private',async()=>{
    const first=await reminder('Synthetic first reminder','high','https://example.test/messages/one');
    const second=await reminder('Synthetic second reminder');
    await reminder('Synthetic urgent reminder','urgent');
    const moved=await client.request(`/api/v1/reminders/${second.id}/moves`,'POST',{direction:'up'});
    expect((await moved.json()).value.map((row:{title:string})=>row.title)).toEqual(['Synthetic urgent reminder','Synthetic second reminder','Synthetic first reminder']);
    const stale=await client.request('/api/v1/reminders','POST',{id:first.id,title:'Stale overwrite',description:'',priority:'high',status:'open',expectedVersion:first.version});
    expect(stale.status).toBe(409);
    const invite=await client.request('/api/v1/invitations','POST',{email:'reminder-reader@example.test',role:'admin'});
    const other=new TestClient(server.origin);await other.acceptInvitation(new URL((await invite.json()).value.url).searchParams.get('invite')!,'Synthetic reminder reader');
    expect((await(await other.request('/api/v1/reminders')).json()).value).toEqual([]);
    const saved=(await(await client.request('/api/v1/reminders')).json()).value.find((row:{id:string})=>row.id===first.id);
    expect((await client.request(`/api/v1/reminders/${first.id}`,'DELETE',{expectedVersion:saved.version})).status).toBe(200);
    expect((await client.request('/api/v1/reminders','POST',{title:'Must not recreate',description:'',priority:'high',status:'open',sourceRef:first.sourceRef})).status).toBe(409);
  });
  it('admits safe saved workflow templates and rejects unvalidated or external-write schedules',async()=>{
    const providerId=randomUUID();const accountId=randomUUID();
    await client.request('/api/v1/workspace/mutations','POST',{type:'save-account',id:accountId,name:'Synthetic scheduled account',industry:'',website:'',notes:''});
    await client.request(`/api/v1/providers/${providerId}`,'PUT',{config:{id:providerId,label:'Synthetic schedule provider',kind:'compatible',baseUrl:`${remote.url}/v1`,model:'fixture-model',keyMode:'none'}});
    const request={runId:randomUUID(),threadId:randomUUID(),providerId,accountId,prompt:'Prepare a synthetic summary.',connectorIds:[]};
    const saved=await client.request('/api/v1/schedules','POST',{name:'Synthetic daily review',intervalMinutes:1440,enabled:true,request});
    expect(saved.status).toBe(201);const schedule=(await saved.json()).value[0];
    const run=await client.request(`/api/v1/schedules/${schedule.id}/runs`,'POST');expect(run.status).toBe(202);
    const job=(await run.json()).value;
    await expect.poll(async()=>(await(await client.request(`/api/v1/jobs/${job.id}`)).json()).value.status,{timeout:10_000}).toBe('completed');
    expect((await client.request('/api/v1/schedules','POST',{name:'Missing provider',intervalMinutes:15,enabled:true,request:{...request,providerId:randomUUID()}})).status).toBe(404);
    expect((await client.request('/api/v1/schedules','POST',{name:'Interactive external action',intervalMinutes:15,enabled:true,request:{...request,workflow:'mcp-tool'}})).status).not.toBe(201);
    expect((await client.request('/api/v1/schedules','POST',{name:'Too frequent',intervalMinutes:1,enabled:true,request})).status).toBe(400);
  });
  it('recovers persisted admissions without a connected client and deduplicates concurrent workers',async()=>{
    const providerId=randomUUID();const accountId=randomUUID();
    await client.request('/api/v1/workspace/mutations','POST',{type:'save-account',id:accountId,name:'Synthetic recovered schedule',industry:'',website:'',notes:''});
    await client.request(`/api/v1/providers/${providerId}`,'PUT',{config:{id:providerId,label:'Synthetic worker model',kind:'compatible',baseUrl:`${remote.url}/v1`,model:'fixture-model',keyMode:'none'}});
    const request={runId:randomUUID(),threadId:randomUUID(),providerId,accountId,prompt:'Synthetic recovered task.',connectorIds:[]};
    const created=await client.request('/api/v1/schedules','POST',{name:'Recovered synthetic schedule',intervalMinutes:15,enabled:true,request});
    const schedule=(await created.json()).value[0];const repo=await testRepository(server,client);
    await repo.transaction(async(connection)=>{
      await connection.query("UPDATE task_schedules SET pending_request=$2,next_run_at=now()-interval '1 day' WHERE id=$1",[schedule.id,request]);
      await connection.query("INSERT INTO jobs(workspace_id,id,user_id,kind,status,request) VALUES($1,$2,$3,'assistant','queued',$4)",[client.workspaceId,request.runId,repo.principal.user.id,request]);
    });
    const competing=new Scheduler(server.application.auth,server.application.jobs);
    await Promise.all([server.application.scheduler.tick(),competing.tick()]);
    await expect.poll(async()=>(await(await client.request(`/api/v1/jobs/${request.runId}`)).json()).value.status,{timeout:10_000}).toBe('completed');
    expect(remote.modelRequests).toHaveLength(1);
    await server.application.scheduler.tick();expect(remote.modelRequests).toHaveLength(1);
    const rows=(await(await client.request('/api/v1/schedules')).json()).value;expect(rows[0].lastJobId).toBe(request.runId);
    expect((await client.request('/api/v1/jobs','POST',request)).status).toBe(202);
    expect(remote.modelRequests).toHaveLength(1);
    expect((await client.request(`/api/v1/schedules/${schedule.id}`,'PATCH',{enabled:false})).status).toBe(200);
    await server.application.database.pool.query('DELETE FROM memberships WHERE workspace_id=$1 AND user_id=$2',[client.workspaceId,repo.principal.user.id]);
    await server.application.scheduler.tick();expect(remote.modelRequests).toHaveLength(1);
  });
  it('bulk-clears private reminders without silently undoing deliberate source suppression',async()=>{
    await reminder('Synthetic bulk source','medium','https://example.test/source/bulk');await reminder('Synthetic bulk manual');
    expect((await client.request('/api/v1/reminders/bulk','POST',{action:'complete-all',confirm:true})).status).toBe(200);
    const removed=(await(await client.request('/api/v1/reminders/bulk','POST',{action:'clear-completed',confirm:true})).json()).value;expect(removed).toEqual([]);
    expect((await client.request('/api/v1/reminders','POST',{title:'Suppressed synthetic source',description:'',priority:'medium',status:'open',sourceRef:'https://example.test/source/bulk'})).status).toBe(409);
    expect((await client.request('/api/v1/reminders/bulk','POST',{action:'reset',confirm:true,allowRecapture:true})).status).toBe(200);
    expect((await client.request('/api/v1/reminders','POST',{title:'Explicitly restored synthetic source',description:'',priority:'medium',status:'open',sourceRef:'https://example.test/source/bulk'})).status).toBe(201);
  });
  it('persists start delay, one-shot mode and private workflow ordering',async()=>{
    const providerId=randomUUID();await client.request(`/api/v1/providers/${providerId}`,'PUT',{config:{id:providerId,label:'Synthetic timeline model',kind:'compatible',baseUrl:`${remote.url}/v1`,model:'fixture-model',keyMode:'none'}});
    const request={runId:randomUUID(),threadId:randomUUID(),providerId,prompt:'Synthetic timeline task.',connectorIds:[]};
    const first=(await(await client.request('/api/v1/schedules','POST',{name:'Synthetic first workflow',intervalMinutes:60,startDelayMinutes:120,runOnce:true,enabled:true,request})).json()).value[0];
    await client.request('/api/v1/schedules','POST',{name:'Synthetic second workflow',intervalMinutes:60,enabled:true,request:{...request,runId:randomUUID(),threadId:randomUUID()}});
    const all=(await(await client.request('/api/v1/schedules')).json()).value;expect(all[0].runOnce).toBe(true);expect(Date.parse(first.nextRunAt)-Date.now()).toBeGreaterThan(119*60_000);
    const moved=(await(await client.request(`/api/v1/schedules/${all[1].id}/moves`,'POST',{direction:'up'})).json()).value;expect(moved[0].name).toBe('Synthetic second workflow');
  });
});
