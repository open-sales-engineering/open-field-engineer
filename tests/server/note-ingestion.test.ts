import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {customizationSchema,documentSchema} from '@ofe/contracts/domain';
import {testServer,TestClient,testRepository} from '../support/server';
import {mcpFixture} from '../support/mcp';

describe('scaffolded notes and source-bound periodic extraction',()=>{
  let server:Awaited<ReturnType<typeof testServer>>,remote:Awaited<ReturnType<typeof mcpFixture>>,client:TestClient,primary:z.infer<typeof documentSchema>;
  const accountId=randomUUID(),callId=randomUUID(),providerId=randomUUID(),quote='Please send the technical evaluation plan and confirm the next workshop.',feedbackQuote='We need a configurable retention policy for the evaluation.';
  beforeAll(async()=>{
    server=await testServer();remote=await mcpFixture();client=new TestClient(server.origin);await client.login();
    await client.request('/api/v1/workspace/mutations','POST',{type:'save-account',id:accountId,name:'Synthetic notes account',industry:'',website:'',notes:''});
    await createCall(callId);
    await client.request(`/api/v1/providers/${providerId}`,'PUT',{config:{id:providerId,label:'Synthetic note model',kind:'compatible',baseUrl:`${remote.url}/v1`,model:'fixture-model',keyMode:'none'}});
  },30_000);
  afterAll(async()=>{await remote.close();await server.close();});
  async function createCall(id:string){expect((await client.request('/api/v1/workspace/mutations','POST',{type:'save-engagement',id,accountId,title:'Synthetic completed note call',kind:'evaluation',date:'2026-01-05',notes:'',status:'completed'})).status).toBe(200);}
  async function notes(){return z.array(documentSchema).parse((await(await client.request('/api/v1/documents')).json()).value);}
  async function save(document:z.infer<typeof documentSchema>,content:string){const result=await client.request('/api/v1/documents','POST',{id:document.id,expectedVersion:document.version,accountId,title:document.title,path:document.path,content,kind:'call-notes'});expect(result.status).toBe(201);return documentSchema.parse((await result.json()).value);}
  async function admit(documentIds:string[],workflows:('followup-extract'|'feedback-extract')[],options:Record<string,unknown>={}){
    const runId=randomUUID();expect((await client.request('/api/v1/jobs','POST',{runId,threadId:runId,providerId,prompt:'Extract source-verified synthetic note requests.',connectorIds:[],workflow:'note-scan',noteScan:{documentIds,workflows,sync:false,continueOnSourceError:false,...options}})).status).toBe(202);return runId;
  }
  async function finish(id:string){await expect.poll(async()=>(await(await client.request(`/api/v1/jobs/${id}`)).json()).value.status,{timeout:10_000}).toMatch(/completed|failed|cancelled/);return(await(await client.request(`/api/v1/jobs/${id}`)).json()).value;}
  function followup(){remote.setModelReply(JSON.stringify({items:[{title:'Synthetic evaluation plan',body:'Reviewed source draft for the requested evaluation plan.',channel:'email',sourceQuote:quote,tasks:[{title:'Prepare the plan'}]}]}));}
  async function boundNote(content:string){
    const id=randomUUID();await createCall(id);
    const before=(await(await client.request('/api/v1/state')).json()).value.workspace.engagements.find((row:{id:string})=>row.id===id);
    expect((await client.request(`/api/v1/calls/${id}/note-scaffolds`,'POST',{expectedCallUpdatedAt:before.updatedAt,confirm:true})).status).toBe(201);
    return save((await notes()).find(row=>row.path===`call-notes/${id}.md`)!,content);
  }
  it('renders only supported template fields, attaches atomically and skips pristine scaffolds',async()=>{
    const before=(await(await client.request('/api/v1/customization')).json()).value,settings=customizationSchema.parse(before.settings);
    expect((await client.request('/api/v1/customization','PUT',{expectedVersion:before.version,settings:{...settings,noteTemplate:'# {{unsupported}}'}})).status).toBe(400);
    expect((await client.request('/api/v1/customization','PUT',{expectedVersion:before.version,settings:{...settings,noteTemplate:'# {{callTitle}}\nCustomer: {{customerName}}\nDate: {{callDate}}\n\n## Evidence\n\n## Follow-ups\n'}})).status).toBe(200);
    const call=(await(await client.request('/api/v1/state')).json()).value.workspace.engagements[0];
    expect((await client.request(`/api/v1/calls/${callId}/note-scaffolds`,'POST',{expectedCallUpdatedAt:call.updatedAt,confirm:true})).status).toBe(201);
    primary=(await notes())[0]!;expect(primary.content).toContain('Customer: Synthetic notes account');expect(primary.projection).toBe('ready');
    expect((await(await client.request('/api/v1/state')).json()).value.workspace.engagements[0].notesDocumentId).toBe(primary.id);
    expect((await client.request(`/api/v1/calls/${callId}/note-scaffolds`,'POST',{expectedCallUpdatedAt:call.updatedAt,confirm:true})).status).toBe(409);
    const beforeModels=remote.modelRequests.length,result=await finish(await admit([primary.id],['followup-extract']));
    expect(result.status).toBe('completed');expect(result.result.skipped[0].reason).toBe('Unedited scaffold');expect(remote.modelRequests).toHaveLength(beforeModels);
    expect((await(await client.request(`/api/v1/calls/${callId}/transcripts`)).json()).value).toEqual([]);
  });
  it('extracts independent note workflows with exact quotes, captured versions and retryable failures',async()=>{
    primary=await save(primary,`${primary.content}\nSynthetic customer: ${quote}\nSynthetic customer: ${feedbackQuote}`);
    followup();expect((await finish(await admit([primary.id],['followup-extract']))).status).toBe('completed');
    const first=(await(await client.request('/api/v1/follow-ups')).json()).value[0];expect(first).toMatchObject({documentId:primary.id,status:'pending',sourceQuote:quote,documentEvidence:{version:primary.version,contentHash:primary.contentHash}});expect(first.transcriptId).toBeUndefined();
    const calls=remote.modelRequests.length;expect((await finish(await admit([primary.id],['followup-extract']))).status).toBe('completed');expect(remote.modelRequests).toHaveLength(calls);
    primary=await save(primary,`${primary.content}\n\nExtra human context, without a new request.`);
    expect((await finish(await admit([primary.id],['followup-extract']))).status).toBe('completed');expect((await(await client.request('/api/v1/follow-ups')).json()).value).toHaveLength(1);
    remote.setModelReply(JSON.stringify({items:[{type:'feature-request',title:'Unverified feedback',detail:'Must not save.',sourceQuote:'This was never said in the saved source note.'}]}));
    expect((await finish(await admit([primary.id],['feedback-extract']))).error.code).toBe('OFE_EXTRACTION_EVIDENCE');
    remote.setModelReply(JSON.stringify({items:[{type:'feature-request',title:'Configurable retention policy',detail:'The synthetic customer explicitly requested retention controls.',sourceQuote:feedbackQuote}]}));
    expect((await finish(await admit([primary.id],['feedback-extract']))).status).toBe('completed');
    expect((await(await client.request('/api/v1/feedback')).json()).value[0]).toMatchObject({documentId:primary.id,sourceQuote:feedbackQuote,status:'draft'});expect((await(await client.request(`/api/v1/calls/${callId}/transcripts`)).json()).value).toEqual([]);
  });
  it('rejects late model results after a note changes without recording a processing receipt',async()=>{
    primary=await save(primary,`${primary.content}\nA new source revision for the stale-result check.`);followup();remote.setDelay(500);
    const count=remote.modelRequests.length,id=await admit([primary.id],['followup-extract']);
    await expect.poll(()=>remote.modelRequests.length).toBe(count+1);
    const captured=primary;primary=await save(primary,`${primary.content}\nAn edit while the model was running.`);
    const result=await finish(id);expect(result.status).toBe('failed');expect(result.error.code).toBe('OFE_NOTE_STALE');remote.setDelay(0);
    const repository=await testRepository(server,client);const ledger=await repository.transaction(client=>client.query('SELECT 1 FROM document_processing WHERE workspace_id=$1 AND document_id=$2 AND content_hash=$3',[repository.principal.workspaceId,captured.id,captured.contentHash]));expect(ledger.rowCount).toBe(0);
  });
  it('surfaces partial sources and continues past previously processed notes on bounded runs',async()=>{
    const bad=await boundNote('Synthetic source contains no matching customer request. It must not be ledgered on a fabricated quote.'),good=await boundNote(`Synthetic customer: ${quote}`);followup();
    const partial=await finish(await admit([bad.id,good.id],['followup-extract'],{continueOnSourceError:true}));
    expect(partial.status).toBe('completed');expect(partial.result.partial).toBe(true);expect(partial.result.failures).toHaveLength(1);expect(partial.result.recordIds).toHaveLength(1);
    expect((await(await client.request('/api/v1/notifications')).json()).value.some((row:{code:string;level:string})=>row.code==='OFE_NOTE_SCAN_PARTIAL'&&row.level==='warning')).toBe(true);
    await client.request(`/api/v1/documents/${bad.id}/archive`,'PATCH',{expectedVersion:bad.version,archived:true});
    const older=await boundNote(`Earlier source: ${quote}`),newer=await boundNote(`Later source: ${quote}`);
    const one=await finish(await admit([older.id,newer.id],['followup-extract'],{limit:1}));expect(one.result.remaining).toBe(true);
    const two=await finish(await admit([older.id,newer.id],['followup-extract'],{limit:1}));expect(two.result.remaining).toBe(false);expect(two.result.recordIds).toHaveLength(1);
    const repository=await testRepository(server,client);expect((await repository.transaction(client=>client.query('SELECT 1 FROM document_processing WHERE workspace_id=$1 AND document_id=ANY($2::uuid[])',[repository.principal.workspaceId,[older.id,newer.id]]))).rowCount).toBe(2);
  });
  it('admits a persisted unattended scanner while retaining pending/draft states',async()=>{
    const source=await boundNote(`Scheduled synthetic customer request: ${quote}`);followup();
    const response=await client.request('/api/v1/schedules','POST',{name:'Synthetic unattended note scan',intervalMinutes:15,enabled:true,startDelayMinutes:0,request:{runId:randomUUID(),threadId:randomUUID(),providerId,prompt:'Process only the selected bound note.',connectorIds:[],workflow:'note-scan',noteScan:{documentIds:[source.id],workflows:['followup-extract'],sync:true}}});expect(response.status).toBe(201);
    const schedule=(await response.json()).value.find((row:{name:string})=>row.name==='Synthetic unattended note scan'),admitted=await client.request(`/api/v1/schedules/${schedule.id}/runs`,'POST');expect(admitted.status).toBe(202);
    expect((await finish((await admitted.json()).value.id)).status).toBe('completed');
    expect((await(await client.request('/api/v1/follow-ups')).json()).value.find((row:{documentId:string})=>row.documentId===source.id).status).toBe('pending');
  });
  it('stops cancelled partial-source scans without consuming a receipt',async()=>{
    const source=await boundNote(`Cancelled synthetic source request: ${quote}`);followup();remote.setDelay(600);
    const count=remote.modelRequests.length,id=await admit([source.id],['followup-extract'],{continueOnSourceError:true});
    await expect.poll(()=>remote.modelRequests.length).toBe(count+1);expect((await client.request(`/api/v1/jobs/${id}/cancellations`,'POST')).status).toBe(200);
    expect((await finish(id)).status).toBe('cancelled');remote.setDelay(0);
    const repository=await testRepository(server,client);expect((await repository.transaction(client=>client.query('SELECT 1 FROM document_processing WHERE workspace_id=$1 AND document_id=$2',[repository.principal.workspaceId,source.id]))).rowCount).toBe(0);
  });
  it('prevents source-backed calls from changing customer even after detaching notes',async()=>{
    const current=(await(await client.request('/api/v1/state')).json()).value.workspace.engagements.find((row:{id:string})=>row.id===callId);
    expect((await client.request(`/api/v1/documents/${primary.id}/call-links`,'POST',{expectedVersion:primary.version,callId,expectedCallUpdatedAt:current.updatedAt,kind:'notes',action:'detach'})).status).toBe(200);
    const other=randomUUID();await client.request('/api/v1/workspace/mutations','POST',{type:'save-account',id:other,name:'Other synthetic source account',industry:'',website:'',notes:''});
    const changed=await client.request('/api/v1/workspace/mutations','POST',{type:'save-engagement',id:callId,accountId:other,title:current.title,kind:current.kind,date:current.date,notes:'',status:'completed'});expect(changed.status).toBe(409);expect((await changed.json()).error.code).toBe('OFE_CALL_BINDING');
    expect((await client.request('/api/v1/documents','POST',{id:primary.id,expectedVersion:primary.version,accountId:other,title:primary.title,path:primary.path,content:primary.content,kind:'call-notes'})).status).toBe(409);
  });
});
