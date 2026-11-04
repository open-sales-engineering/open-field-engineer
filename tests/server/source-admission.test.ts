import {afterEach,beforeEach,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {testServer,TestClient,testRepository} from '../support/server';
import {slackChatFixture,seedSlackSource} from '../support/chat';
import {githubWorkFixture,seedGitHubWork} from '../support/github-work';
import {mcpFixture} from '../support/mcp';

describe('durable owner-private multi-source reminder admission',()=>{
  let server:Awaited<ReturnType<typeof testServer>>,client:TestClient,slack:Awaited<ReturnType<typeof slackChatFixture>>,github:Awaited<ReturnType<typeof githubWorkFixture>>,mcp:Awaited<ReturnType<typeof mcpFixture>>;
  beforeEach(async()=>{server=await testServer();client=new TestClient(server.origin);await client.login();slack=await slackChatFixture();github=await githubWorkFixture();mcp=await mcpFixture();});
  afterEach(async()=>{await server.close();await slack.close();await github.close();await mcp.close();});
  async function batches(){return(await(await client.request('/api/v1/source-admissions')).json()).value;}
  async function finish(id:string){await expect.poll(async()=>(await batches()).find((batch:{id:string})=>batch.id===id)?.status,{timeout:10_000}).toMatch(/completed|partial|blocked|cancelled/);return(await batches()).find((batch:{id:string})=>batch.id===id);}
  async function native(){const chat=await seedSlackSource(client,slack),work=await seedGitHubWork(client,github);return{chat,work,sources:[{kind:'chat',id:chat.source.id,version:chat.source.version,sourceGeneration:chat.source.incarnation},{kind:'github',id:work.source.id,version:work.source.version}]};}
  it('creates real independent source tasks with idempotent admission, immutable provenance and visible outcomes',async()=>{
    const seed=await native(),id=randomUUID(),input={id,sources:seed.sources,lookbackDays:7,continueOnError:false};
    expect((await client.request('/api/v1/source-admissions','POST',input)).status).toBe(202);
    const done=await finish(id);expect(done.status).toBe('completed');expect(done.entries).toHaveLength(2);expect(done.entries.every((entry:{status:string;jobId?:string})=>entry.status==='completed'&&entry.jobId)).toBe(true);
    expect((await(await client.request('/api/v1/chat-sources')).json()).value.messages).toHaveLength(2);expect((await(await client.request('/api/v1/github-work/items')).json()).value.length).toBeGreaterThan(0);
    const firstIds=done.entries.map((entry:{scheduleId:string})=>entry.scheduleId);expect((await client.request('/api/v1/source-admissions','POST',input)).status).toBe(202);expect((await batches())[0].entries.map((entry:{scheduleId:string})=>entry.scheduleId)).toEqual(firstIds);
    expect((await client.request('/api/v1/source-admissions','POST',{...input,continueOnError:true})).status).toBe(409);
    const repository=await testRepository(server,client),row=(await repository.transaction(client=>client.query('SELECT body FROM source_admission_entries WHERE workspace_id=$1 AND user_id=$2 AND batch_id=$3 ORDER BY position LIMIT 1',[repository.principal.workspaceId,repository.principal.user.id,id]))).rows[0];
    const forged=await client.request('/api/v1/jobs','POST',{...row.body.request,runId:randomUUID(),threadId:randomUUID(),prompt:'Substitute a different unreviewed admission.'});expect(forged.status).toBe(403);expect((await forged.json()).error.code).toBe('OFE_SOURCE_BATCH_SCOPE');
  });
  it('blocks all admission unless partial-source operation was explicitly requested',async()=>{
    const chat=await seedSlackSource(client,slack),valid={kind:'chat',id:chat.source.id,version:chat.source.version,sourceGeneration:chat.source.incarnation},missing={kind:'github',id:randomUUID(),version:1},blocked=randomUUID();
    expect((await client.request('/api/v1/source-admissions','POST',{id:blocked,sources:[valid,missing],continueOnError:false})).status).toBe(202);const empty=await finish(blocked);expect(empty.status).toBe('blocked');expect(empty.entries.every((entry:{scheduleId?:string})=>!entry.scheduleId)).toBe(true);expect(slack.api.requests).toEqual([]);
    const partial=randomUUID();expect((await client.request('/api/v1/source-admissions','POST',{id:partial,sources:[valid,missing],continueOnError:true})).status).toBe(202);const result=await finish(partial);expect(result.status).toBe('partial');expect(result.entries.map((entry:{status:string})=>entry.status)).toEqual(['completed','blocked']);expect(result.entries[1].error.code).toBe('OFE_NOT_FOUND');
  });
  it('does not duplicate a live source/version and preserves explicit upstream partial coverage',async()=>{
    const seed=await native(),first=randomUUID();slack.api.setDelay(300);
    expect((await client.request('/api/v1/source-admissions','POST',{id:first,sources:[seed.sources[0]]})).status).toBe(202);
    const duplicate=randomUUID();expect((await client.request('/api/v1/source-admissions','POST',{id:duplicate,sources:[seed.sources[0]]})).status).toBe(202);expect((await finish(duplicate)).entries[0].error.code).toBe('OFE_SOURCE_BUSY');
    await client.request(`/api/v1/source-admissions/${first}/cancellations`,'POST');slack.api.setDelay(0);
    await expect.poll(async()=>(await(await client.request('/api/v1/jobs')).json()).value.filter((job:{status:string})=>['queued','running','waiting_approval'].includes(job.status)).length).toBe(0);
    github.setIncomplete(true);const partial=randomUUID();await client.request('/api/v1/source-admissions','POST',{id:partial,sources:[seed.sources[1]]});const done=await finish(partial);expect(done.status).toBe('partial');expect(done.entries[0].partial).toBe(true);expect(done.entries[0].diagnostics.length).toBeGreaterThan(0);
  });
  it('cancels paused/queued and active tasks durably, and prevents direct replay of cancelled batch requests',async()=>{
    const seed=await native(),id=randomUUID();slack.api.setDelay(500);github.api.setDelay(500);
    await client.request('/api/v1/source-admissions','POST',{id,sources:seed.sources});
    expect((await client.request(`/api/v1/source-admissions/${id}/cancellations`,'POST')).status).toBe(200);expect((await finish(id)).status).toBe('cancelled');
    await expect.poll(async()=>(await(await client.request('/api/v1/jobs')).json()).value.every((job:{status:string})=>['completed','failed','cancelled'].includes(job.status))).toBe(true);
    expect((await(await client.request('/api/v1/chat-sources')).json()).value.messages).toEqual([]);expect((await(await client.request('/api/v1/github-work/items')).json()).value).toEqual([]);
    const repository=await testRepository(server,client),row=(await repository.transaction(client=>client.query('SELECT body FROM source_admission_entries WHERE workspace_id=$1 AND user_id=$2 AND batch_id=$3 LIMIT 1',[repository.principal.workspaceId,repository.principal.user.id,id]))).rows[0];
    const replay=await client.request('/api/v1/jobs','POST',{...row.body.request,runId:randomUUID(),threadId:randomUUID()});expect(replay.status).toBe(409);expect((await replay.json()).error.code).toBe('OFE_SOURCE_BATCH_CANCELLED');
  });
  it('keeps mapped MCP-only source approvals exact and does not auto-accept private suggestions',async()=>{
    const connectorId=randomUUID(),profileId=randomUUID(),config={id:connectorId,label:'Synthetic mapped reminder MCP',kind:'mcp',authMode:'none',keyMode:'none',url:`${mcp.url}/mcp`,enabled:false,allowedTools:[] as string[]};
    await client.request(`/api/v1/connectors/${connectorId}`,'PUT',{config});await client.request(`/api/v1/connectors/${connectorId}/discoveries`,'POST');await client.request(`/api/v1/connectors/${connectorId}`,'PUT',{config:{...config,enabled:true,allowedTools:['fixture_read']}});
    await client.request('/api/v1/discovery/profiles','POST',{id:profileId,expectedVersion:0,name:'Synthetic original reminder profile',purpose:'reminder',connectorId,toolName:'fixture_read',mapping:{records:'records',id:'id',title:'title',content:'content',occurredAt:'occurredAt',requester:'requester',recipients:'recipients',actionable:'actionable'},bindings:{query:'start'},extraArguments:{}});
    mcp.setToolReply(JSON.stringify({records:[{id:'synthetic-mapped-reminder',title:'Synthetic original mapped reminder',content:'Please review the synthetic internal design checklist.',occurredAt:new Date(Date.now()-60_000).toISOString(),requester:'peer@example.test',recipients:['owner@example.test'],actionable:true}]}));
    const id=randomUUID();await client.request('/api/v1/source-admissions','POST',{id,sources:[{kind:'profile',id:profileId,version:1}]});
    await expect.poll(async()=>(await batches()).find((batch:{id:string})=>batch.id===id)?.entries[0].status).toBe('waiting_approval');expect(mcp.executions).toBe(0);
    const entry=(await batches()).find((batch:{id:string})=>batch.id===id).entries[0],job=(await(await client.request(`/api/v1/jobs/${entry.jobId}`)).json()).value;
    await client.request(`/api/v1/jobs/${job.id}/decisions`,'POST',{callId:job.approval.callId,approved:true});expect((await finish(id)).status).toBe('completed');expect(mcp.executions).toBe(1);
    expect((await(await client.request('/api/v1/discovery')).json()).value.candidates[0].status).toBe('pending');expect((await(await client.request('/api/v1/reminders?closed=true')).json()).value).toEqual([]);
  });
  it('keeps admission choices, histories and cancellation private to their owner',async()=>{
    const seed=await native(),id=randomUUID();await client.request('/api/v1/source-admissions','POST',{id,sources:seed.sources});await finish(id);
    const invitation=(await(await client.request('/api/v1/invitations','POST',{email:'admission-peer@example.test',role:'member'})).json()).value,peer=new TestClient(server.origin);await peer.acceptInvitation(new URL(invitation.url).searchParams.get('invite')!,'Synthetic source-admission peer');
    expect((await(await peer.request('/api/v1/source-admissions')).json()).value).toEqual([]);expect((await(await peer.request('/api/v1/source-admissions/catalog')).json()).value).toEqual([]);
    expect((await peer.request(`/api/v1/source-admissions/${id}/cancellations`,'POST')).status).toBe(404);
  });
  it('keeps capacity-blocked sources queued with the exact bounded retry and does not cancel unrelated work',async()=>{
    const seed=await seedSlackSource(client,slack),repository=await testRepository(server,client),busy=Array.from({length:3},()=>randomUUID());
    await repository.transaction(async client=>{
      for(const id of busy)await client.query("INSERT INTO jobs(workspace_id,user_id,id,kind,status,request,lease_expires_at) VALUES($1,$2,$3,'research','running',$4,now()+interval '10 minutes')",[repository.principal.workspaceId,repository.principal.user.id,id,{runId:id,threadId:id,prompt:'Synthetic unrelated active capacity fixture.',connectorIds:[],workflow:'research'}]);
    });
    const id=randomUUID();await client.request('/api/v1/source-admissions','POST',{id,sources:[{kind:'chat',id:seed.source.id,version:seed.source.version,sourceGeneration:seed.source.incarnation}]});
    const entry=(await batches())[0].entries[0];expect(entry.status).toBe('queued');expect(slack.api.requests).toEqual([]);
    expect((await client.request(`/api/v1/schedules/${entry.scheduleId}/runs`,'POST')).status).toBe(429);
    const schedule=(await(await client.request('/api/v1/schedules')).json()).value.find((schedule:{id:string})=>schedule.id===entry.scheduleId);
    const delay=Number((await repository.transaction(client=>client.query('SELECT extract(epoch FROM (next_run_at-now()))*1000 AS delay FROM task_schedules WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[repository.principal.workspaceId,repository.principal.user.id,entry.scheduleId]))).rows[0]?.delay);
    expect(schedule.enabled).toBe(true);expect(delay).toBeGreaterThan(50_000);expect(delay).toBeLessThanOrEqual(60_000);expect((await batches())[0].entries[0].status).toBe('queued');
    await client.request(`/api/v1/source-admissions/${id}/cancellations`,'POST');
    const stillRunning=await repository.transaction(client=>client.query('SELECT cancellation_requested FROM jobs WHERE workspace_id=$1 AND user_id=$2 AND id=ANY($3::uuid[])',[repository.principal.workspaceId,repository.principal.user.id,busy]));expect(stillRunning.rows.every(row=>!row.cancellation_requested)).toBe(true);
  });
});
