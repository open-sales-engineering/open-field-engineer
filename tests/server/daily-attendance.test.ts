import {afterEach,beforeEach,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {connectorConfigSchema} from '@ofe/contracts';
import {testServer,TestClient} from '../support/server';
import {gongFixture,seedGong} from '../support/gong';

describe('native actually attended daily wrap-up and original-note backfill',()=>{
  let server:Awaited<ReturnType<typeof testServer>>,client:TestClient,native:Awaited<ReturnType<typeof gongFixture>>,seed:Awaited<ReturnType<typeof seedGong>>;
  beforeEach(async()=>{server=await testServer();client=new TestClient(server.origin);await client.login();native=await gongFixture();seed=await seedGong(server,client,native);});
  afterEach(async()=>{await server.close();await native.close();});
  async function submit(date=native.date,timezone='UTC'){
    const id=randomUUID(),created=await client.request('/api/v1/jobs','POST',{runId:id,threadId:id,prompt:'Review actual native meeting attendance without fetching a transcript or guessing from invitations.',connectorIds:[],workflow:'daily-brief',daily:{kind:'wrap-up',date,timezone,weekdaysOnly:false,dueHour:0,leave:[],attendanceSources:[{sourceId:seed.source.id,sourceGeneration:seed.source.incarnation,expectedVersion:seed.source.version}]}});
    expect(created.status,JSON.stringify(await created.clone().json())).toBe(202);
    await expect.poll(async()=>(await(await client.request(`/api/v1/jobs/${id}`)).json()).value.status,{timeout:12_000}).toMatch(/completed|failed|cancelled/);
    return(await(await client.request(`/api/v1/jobs/${id}`)).json()).value;
  }
  async function runs(){return(await(await client.request('/api/v1/daily-runs')).json()).value;}
  it('proves an actually attended past scheduled meeting without reading or inventing a transcript',async()=>{
    expect((await client.request('/api/v1/workspace/mutations','POST',{type:'save-engagement',id:seed.callId,accountId:seed.accountId,title:seed.call.title,kind:seed.call.kind,date:native.date,notes:'',status:'scheduled',meetingUrl:native.meetingUrl})).status).toBe(200);
    expect((await submit()).status).toBe('completed');const daily=(await runs())[0];
    expect(daily.wrap).toHaveLength(1);expect(daily.wrap[0]).toMatchObject({callId:seed.callId,attendance:'native-confirmed',missingNotes:true,attendanceEvidence:{remoteCallId:native.remoteId,actorId:native.userId,trustedEmail:'owner@example.test'}});
    expect(native.api.requests.filter(request=>request.path==='/v2/calls/transcript')).toEqual([]);expect((await(await client.request(`/api/v1/calls/${seed.callId}/transcripts`)).json()).value).toEqual([]);
    expect((await(await client.request('/api/v1/state')).json()).value.workspace.engagements[0].status).toBe('scheduled');
  });
  it('does not convert invitees or private native calls into attendance, while retaining explicitly human-recorded completion',async()=>{
    native.setInviteOnly(true);expect((await submit()).status).toBe('completed');let daily=(await runs())[0];expect(daily.wrap[0].attendance).toBe('recorded');expect(daily.wrap[0].attendanceEvidence).toBeUndefined();
    native.setInviteOnly(false);native.setPrivate(true);expect((await submit()).status).toBe('completed');daily=(await runs())[0];expect(daily.wrap[0].attendance).toBe('recorded');expect(daily.sections[0].coverage).toContain('0 native-confirmed');
  },15_000);
  it('treats a pristine scaffold as missing original notes and atomically backfills that same document without clobbering later edits',async()=>{
    const scaffold=await client.request(`/api/v1/calls/${seed.callId}/note-scaffolds`,'POST',{expectedCallUpdatedAt:seed.call.updatedAt,confirm:true});expect(scaffold.status).toBe(201);
    const call=(await scaffold.json()).value.workspace.engagements.find((call:{id:string})=>call.id===seed.callId),id=call.notesDocumentId;
    expect((await submit()).status).toBe('completed');expect((await runs())[0].wrap[0].missingNotes).toBe(true);
    const saved=await client.request(`/api/v1/calls/${seed.callId}/wrap-up-notes`,'POST',{expectedCallUpdatedAt:call.updatedAt,content:'# Actual synthetic discussion\n\nThe customer reviewed explicit evaluation goals and next questions.'});expect(saved.status,JSON.stringify(await saved.clone().json())).toBe(200);
    expect((await saved.json()).value.workspace.engagements.find((call:{id:string})=>call.id===seed.callId).notesDocumentId).toBe(id);
    const docs=(await(await client.request('/api/v1/documents')).json()).value;expect(docs).toHaveLength(1);expect(docs[0].id).toBe(id);expect(docs[0].content).toContain('Actual synthetic discussion');expect(docs[0].projection).toBe('ready');
    const current=(await(await client.request('/api/v1/state')).json()).value.workspace.engagements[0];
    expect((await client.request(`/api/v1/calls/${seed.callId}/wrap-up-notes`,'POST',{expectedCallUpdatedAt:current.updatedAt,content:'Do not overwrite already reviewed notes.'})).status).toBe(409);
  },15_000);
  it('enforces the source call budget before native reads and marks the remainder unknown, not absent',async()=>{
    const changed=await client.request('/api/v1/gong/sources','POST',{id:seed.source.id,connectorId:seed.connectorId,label:seed.source.label,expectedVersion:seed.source.version,settings:{...seed.source.settings,maxCalls:1},nativeReadsConfirmed:true});expect(changed.status).toBe(201);seed.source=(await changed.json()).value.sources[0];
    const other='ffffffff-ffff-4fff-8fff-ffffffffffff';await client.request('/api/v1/workspace/mutations','POST',{type:'save-engagement',id:other,accountId:seed.accountId,title:'Synthetic unverified second meeting',kind:'evaluation',date:native.date,notes:'',status:'completed',meetingUrl:'https://meet.example.test/other'});
    expect((await submit()).status).toBe('completed');const daily=(await runs())[0];
    expect(daily.wrap.filter((call:{attendance:string})=>call.attendance==='native-confirmed')).toHaveLength(1);expect(daily.sections[0].items.some((item:string)=>item.includes('attendance is unknown, not absence'))).toBe(true);expect(native.api.requests.filter(request=>request.path==='/v2/calls/extensive')).toHaveLength(1);
  });
  it('fails an entirely failed metadata source even under saved partial policy rather than completing empty native evidence',async()=>{
    const changed=await client.request('/api/v1/gong/sources','POST',{id:seed.source.id,connectorId:seed.connectorId,label:seed.source.label,expectedVersion:seed.source.version,settings:{...seed.source.settings,allowPartial:true},nativeReadsConfirmed:true});seed.source=(await changed.json()).value.sources[0];native.setPartial(true);
    const job=await submit();expect(job.status).toBe('failed');expect(job.error.code).toBe('OFE_GONG_ATTENDANCE_EMPTY');expect(await runs()).toEqual([]);
  });
  it('uses the native instant in the review timezone instead of a different calendar’s saved date',async()=>{
    const day=new Date(Date.parse(native.started)+14*3600_000).toISOString().slice(0,10),end=new Date(Date.parse(native.started)+1800_000).toISOString();
    await seed.repository.transaction(db=>db.query('UPDATE entries SET body=body||$3::jsonb WHERE workspace_id=$1 AND id=$2',[client.workspaceId,seed.callId,JSON.stringify({calendarSource:{key:'a'.repeat(64),meetingIdentity:'synthetic-timezone-event',start:native.started,end,timezone:'UTC'}})]));
    expect(day).not.toBe(native.date);expect((await submit(day,'Pacific/Kiritimati')).status).toBe('completed');expect((await runs())[0].wrap[0]).toMatchObject({callId:seed.callId,attendance:'native-confirmed'});
  });
  it('pauses stale native daily schedules rather than repeatedly admitting an old credential/source scope',async()=>{
    const id=randomUUID(),saved=await client.request('/api/v1/schedules','POST',{id,name:'Synthetic native wrap-up schedule',intervalMinutes:15,enabled:true,request:{runId:randomUUID(),threadId:randomUUID(),prompt:'Run exact saved native attendance review.',connectorIds:[],workflow:'daily-brief',daily:{kind:'wrap-up',date:native.date,timezone:'UTC',attendanceSources:[{sourceId:seed.source.id,sourceGeneration:seed.source.incarnation,expectedVersion:seed.source.version}]}}});expect(saved.status).toBe(201);
    await seed.repository.saveConfig('connector',connectorConfigSchema.parse(seed.config),'synthetic-rotated-daily-gong-token');const before=native.api.requests.length;
    expect((await client.request(`/api/v1/schedules/${id}/runs`,'POST')).status).toBe(409);expect(native.api.requests).toHaveLength(before);
    expect((await(await client.request('/api/v1/schedules')).json()).value.find((schedule:{id:string})=>schedule.id===id).enabled).toBe(false);
  });
});
