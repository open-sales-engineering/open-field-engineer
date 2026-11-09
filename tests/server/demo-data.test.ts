import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';
import {z} from 'zod';
import {appStateSchema,jobSummarySchema} from '@ofe/contracts/runtime';
import {accountStatusSchema,engagementKindSchema,engagementStatusSchema,stageSchema,jobStatusSchema} from '@ofe/contracts';
import {
  careerStateSchema,documentSchema,transcriptSchema,followupSchema,feedbackSchema,rfiStateSchema,
  fieldEventSchema,reminderSchema,scheduleSchema,memoryEntrySchema,releaseSourceSchema,releaseSchema,
  discoveryStateSchema,dailyRunSchema,calendarWeekSchema,calendarAnalysisSchema,alternateCalendarSchema,
  mailboxWorkspaceSchema,mailboxDraftSchema,chatWorkspaceSchema,gongWorkspaceSchema,commercialHistoryWorkspaceSchema,
  preparationWorkspaceSchema,sourceAdmissionBatchSchema,writingProposalSchema,privateImportSchema,careerEvidenceBatchSchema,
  nativeActionSchema,githubWorkItemSchema,githubFeedbackCheckSchema,ticketWorkspaceSchema,notificationSchema,
  modelCapabilitiesSchema,
  careerFields,careerKindSchema,catalogKindSchema,demoListSchema,demoStatusSchema,pricingSchema,
} from '@ofe/contracts/domain';
import {demoSeededTables} from '../../apps/server/src/demo-data';
import {testServer,TestClient,testRepository} from '../support/server';
import {access} from 'node:fs/promises';
import {join} from 'node:path';

describe('complete fictional demo data',()=>{
  let server:Awaited<ReturnType<typeof testServer>>|undefined;
  let client:TestClient;
  beforeAll(async()=>{
    server=await testServer();client=new TestClient(server.origin);await client.login();
    const response=await client.request('/api/v1/demo-workspaces','POST');expect(response.status).toBe(201);
    client.workspaceId=(await response.json()).value.workspaceId;
  });
  afterAll(async()=>{vi.restoreAllMocks();await server?.close();});

  it('populates the real feature contracts without contacting any external service',async()=>{
    const fetch=globalThis.fetch,external:string[]=[];
    vi.spyOn(globalThis,'fetch').mockImplementation((input,init)=>{
      const url=input instanceof Request?input.url:String(input);
      if(new URL(url).origin!==server!.origin){external.push(url);throw new Error('A synthetic demo attempted an external request.');}
      return fetch(input,init);
    });
    async function read<T>(path:string,schema:z.ZodType<T>){
      const response=await client.request(`/api/v1${path}`);
      expect(response.status,path).toBe(200);
      return z.object({ok:z.literal(true),value:schema}).parse(await response.json()).value;
    }
    async function records<T>(path:string,schema:z.ZodType<T>,select:(value:T)=>unknown[]){
      const value=await read(path,schema);
      expect(select(value).length,`${path} needs meaningful demo records`).toBeGreaterThan(0);
      return value;
    }
    const state=await read('/state',appStateSchema);
    expect(state.providers.length).toBeGreaterThan(0);
    expect(state.connectors.every(connector=>!connector.enabled&&!connector.hasKey)).toBe(true);
    expect(state.allowedEnvironmentKeys).toEqual([]);
    const capability=await read(`/providers/${state.providers[0]!.id}/model-capabilities`,modelCapabilitiesSchema);
    expect(capability.snapshot?.coverage).toContain('Fictional');
    expect(capability.snapshot?.choices).toEqual([]);
    const career=await records('/career',careerStateSchema,value=>value.records);
    expect(new Set(career.records.map(record=>record.kind))).toEqual(new Set(careerKindSchema.options));
    await records('/documents',z.array(documentSchema),value=>value);
    await records(`/calls/${state.workspace.engagements.find(call=>call.status==='completed')!.id}/transcripts`,z.array(transcriptSchema),value=>value);
    await records('/follow-ups',z.array(followupSchema),value=>value);
    await records('/feedback',z.array(feedbackSchema),value=>value);
    const rfi=await read('/rfi',rfiStateSchema);
    for(const records of[rfi.documents,rfi.questions,rfi.sources,rfi.proposals])expect(records.length).toBeGreaterThan(0);
    await records('/field-events',z.array(fieldEventSchema),value=>value);
    await records('/reminders',z.array(reminderSchema),value=>value);
    const schedules=await records('/schedules',z.array(scheduleSchema),value=>value);
    expect(schedules.every(schedule=>!schedule.enabled)).toBe(true);
    await records('/memory?purpose=work',z.array(memoryEntrySchema),value=>value);
    await records('/memory?purpose=career',z.array(memoryEntrySchema),value=>value);
    const releases=await read('/releases',z.object({sources:z.array(releaseSourceSchema),releases:z.array(releaseSchema)}));
    expect(releases.sources.length).toBeGreaterThan(0);expect(releases.releases.length).toBeGreaterThan(0);
    expect(releases.sources.every(source=>!source.enabled)).toBe(true);
    const discovery=await read('/discovery',discoveryStateSchema);
    expect(discovery.profiles.length).toBeGreaterThan(0);expect(discovery.candidates.length).toBeGreaterThan(0);
    await records('/daily-runs',z.array(dailyRunSchema),value=>value);
    const monday=new Date(state.demo!.seededAt);monday.setUTCDate(monday.getUTCDate()-(monday.getUTCDay()+6)%7);
    await records(`/calendars/week?start=${monday.toISOString().slice(0,10)}&timezone=UTC`,calendarWeekSchema,value=>value.events);
    await records('/calendars/analyses',z.array(calendarAnalysisSchema),value=>value);
    await records(`/calendars/alternates?start=${monday.toISOString().slice(0,10)}&timezone=UTC`,z.array(alternateCalendarSchema),value=>value);
    const mailboxes=await read('/mailboxes',mailboxWorkspaceSchema);
    expect(mailboxes.connections.length).toBeGreaterThan(0);expect(mailboxes.messages.length).toBeGreaterThan(0);
    expect(mailboxes.connections.every(connection=>!connection.connected&&!connection.writeEnabled)).toBe(true);
    await records('/mailbox-drafts',z.array(mailboxDraftSchema),value=>value);
    const chats=await read('/chat-sources',chatWorkspaceSchema);
    expect(chats.connections.length).toBeGreaterThan(0);expect(chats.messages.length).toBeGreaterThan(0);
    expect(chats.connections.every(connection=>!connection.connected)).toBe(true);
    const recordings=await read('/gong',gongWorkspaceSchema);
    expect(recordings.sources.length).toBeGreaterThan(0);expect(recordings.evidence.length).toBeGreaterThan(0);
    const commercial=await read('/commercial-history',commercialHistoryWorkspaceSchema);
    expect(commercial.sources.length).toBeGreaterThan(0);expect(commercial.observations.length).toBeGreaterThan(0);
    const preparation=await read('/preparation-policies',preparationWorkspaceSchema);
    expect(preparation.policies.length).toBeGreaterThan(0);expect(preparation.admissions.length).toBeGreaterThan(0);
    expect(preparation.policies.every(policy=>!policy.settings.enabled)).toBe(true);
    await records('/source-admissions',z.array(sourceAdmissionBatchSchema),value=>value);
    await records('/writing/proposals',z.array(writingProposalSchema),value=>value);
    await records('/private-imports',z.array(privateImportSchema),value=>value);
    await records('/career/evidence-batches',z.array(careerEvidenceBatchSchema),value=>value);
    await records('/native-actions',z.array(nativeActionSchema),value=>value);
    await records('/github-work/items',z.array(githubWorkItemSchema),value=>value);
    await records('/github-work/feedback-checks',z.array(githubFeedbackCheckSchema),value=>value);
    const tickets=await read(`/accounts/${state.workspace.accounts.find(account=>account.name==='ACME Inc')!.id}/tickets`,ticketWorkspaceSchema);
    expect(tickets.source?.snapshot?.tickets.length).toBeGreaterThan(0);
    const jobs=await records('/jobs',z.array(jobSummarySchema),value=>value);
    expect(jobs.every(job=>['completed','failed','cancelled'].includes(job.status))).toBe(true);
    await records('/notifications',z.array(notificationSchema),value=>value);
    expect(external).toEqual([]);
  });

  it('seeds every declared table and every current contract kind or state',async()=>{
    const repository=await testRepository(server!,client);
    for(const table of demoSeededTables){
      const count=await repository.transaction(async db=>(await db.query(`SELECT count(*)::integer AS count FROM "${table}" WHERE workspace_id=$1`,[client.workspaceId])).rows[0].count);
      expect(count,`${table} must have real demo rows, not only a coverage declaration`).toBeGreaterThan(0);
    }
    const state=appStateSchema.parse((await(await client.request('/api/v1/state')).json()).value);
    expect(new Set(state.workspace.accounts.map(account=>account.status))).toEqual(new Set(accountStatusSchema.options));
    expect(new Set(state.workspace.engagements.map(call=>call.kind))).toEqual(new Set(engagementKindSchema.options));
    expect(new Set(state.workspace.engagements.map(call=>call.status))).toEqual(new Set(engagementStatusSchema.options));
    expect(new Set(state.workspace.opportunities.map(opportunity=>opportunity.stage))).toEqual(new Set(stageSchema.options));
    expect(new Set(state.catalog.map(record=>record.kind))).toEqual(new Set(catalogKindSchema.options));
    expect(new Set(state.company.configuration.offerings.flatMap(offering=>offering.plans.map(plan=>plan.pricing.model)))).toEqual(new Set(pricingSchema.options.map(option=>option.shape.model.value)));
    const demos=demoListSchema.parse((await(await client.request('/api/v1/demos')).json()).value);
    expect(new Set(demos.records.map(demo=>demo.status))).toEqual(new Set(demoStatusSchema.options));
    const career=careerStateSchema.parse((await(await client.request('/api/v1/career')).json()).value);
    expect(new Set(career.records.filter(record=>record.kind==='goal').map(record=>careerFields.goal.parse(record.data).status))).toEqual(new Set(careerFields.goal.shape.status.options));
    expect(new Set(state.jobs.map(job=>job.status))).toEqual(new Set(jobStatusSchema.options.filter(status=>!['queued','running','waiting_approval'].includes(status))));
    const nextWeek=new Date(state.demo!.seededAt);nextWeek.setUTCDate(nextWeek.getUTCDate()-(nextWeek.getUTCDay()+6)%7+7);
    const future=calendarWeekSchema.parse((await(await client.request(`/api/v1/calendars/week?start=${nextWeek.toISOString().slice(0,10)}&timezone=UTC`)).json()).value);
    expect(future.events.length).toBeGreaterThan(0);
  });

  it('supports local review of seeded RFI, Career and writing proposals',async()=>{
    const rfi=rfiStateSchema.parse((await(await client.request('/api/v1/rfi')).json()).value);
    const answer=rfi.proposals.find(proposal=>proposal.status==='pending')!;
    expect((await client.request(`/api/v1/rfi/proposals/${answer.id}/reviews`,'POST',{expectedVersion:answer.version,action:'apply'})).status).toBe(200);
    const career=careerStateSchema.parse((await(await client.request('/api/v1/career')).json()).value);
    const reflection=career.records.find(record=>record.kind==='proposal')!;
    expect((await client.request(`/api/v1/career/proposals/${reflection.id}/reviews`,'POST',{expectedVersion:reflection.version,action:'apply'})).status).toBe(200);
    const writing=z.array(writingProposalSchema).parse((await(await client.request('/api/v1/writing/proposals')).json()).value);
    const revision=writing.find(proposal=>proposal.status==='pending')!;
    expect((await client.request(`/api/v1/writing/proposals/${revision.id}/reviews`,'POST',{expectedVersion:revision.version,action:'apply'})).status).toBe(200);
  });

  it('clears isolated demo file generations and reseeds current import revisions on reset',async()=>{
    const repository=await testRepository(server!,client),directory=repository.dataDirectory;
    const documents=z.array(documentSchema).parse((await(await client.request('/api/v1/documents')).json()).value);
    const document=documents.find(document=>document.kind==='knowledge')!;
    expect((await client.request('/api/v1/documents','POST',{id:document.id,expectedVersion:document.version,title:document.title,path:document.path,kind:'knowledge',content:'# Fictional edited demo note\n\nDiscard this edit on demo reset.'})).status).toBe(201);
    await access(join(directory,'vault',document.path));
    const reset=await client.request(`/api/v1/demo-workspaces/${client.workspaceId}/resets`,'POST',{expectedGeneration:1,confirm:true});
    expect(reset.status).toBe(200);expect((await reset.json()).value.warning).toBeUndefined();
    await expect(access(directory)).rejects.toMatchObject({code:'ENOENT'});
    const state=appStateSchema.parse((await(await client.request('/api/v1/state')).json()).value);
    const imports=z.array(z.object({revision:z.number()})).parse((await(await client.request('/api/v1/customers/imports')).json()).value);
    expect(imports[0]!.revision).toBe(state.workspace.revision);
    const fresh=await testRepository(server!,client);
    expect(fresh.dataDirectory).not.toBe(directory);
  });
});
