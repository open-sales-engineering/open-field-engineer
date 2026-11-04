import {afterEach,beforeEach,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {testServer,TestClient} from '../support/server';
import {mcpFixture} from '../support/mcp';

describe('reviewed evidence-backed RFI/RFP answers',()=>{
  let server:Awaited<ReturnType<typeof testServer>>;let remote:Awaited<ReturnType<typeof mcpFixture>>;let client:TestClient;
  const providerId=randomUUID();const accountId=randomUUID();
  beforeEach(async()=>{
    server=await testServer();remote=await mcpFixture();client=new TestClient(server.origin);await client.login();
    await client.request('/api/v1/workspace/mutations','POST',{type:'save-account',id:accountId,name:'Synthetic RFI customer',industry:'',website:'',notes:''});
    await client.request(`/api/v1/providers/${providerId}`,'PUT',{config:{id:providerId,label:'Synthetic RFI model',kind:'compatible',baseUrl:`${remote.url}/v1`,model:'fixture-model',keyMode:'none'}});
  });
  afterEach(async()=>{await remote.close();await server.close();});
  async function seed(){
    const saved=await client.request('/api/v1/rfi/documents','POST',{title:'Synthetic requirements',accountId,description:'Synthetic test-only RFI.'});
    expect(saved.status).toBe(201);const document=(await saved.json()).value.documents[0];
    const added=await client.request('/api/v1/rfi/questions','POST',{documentId:document.id,question:'Does the synthetic product support data export?',category:'Data',answer:'',status:'unanswered'});
    const question=(await added.json()).value.questions[0];
    const quote='The synthetic product exports records as portable JSON files.';
    const evidence=await client.request('/api/v1/rfi/sources','POST',{documentId:document.id,title:'Synthetic capability reference',content:quote,url:'https://example.test/evidence'});
    return{document,question,source:(await evidence.json()).value.sources[0],quote};
  }
  async function generate(context:Awaited<ReturnType<typeof seed>>,citations=[{sourceId:context.source.id,quote:context.quote}]){
    remote.setModelReply(JSON.stringify({answer:'The recorded synthetic reference supports JSON export.',citations}));
    const id=randomUUID();const response=await client.request('/api/v1/jobs','POST',{runId:id,threadId:randomUUID(),providerId,accountId,workflow:'rfi-answer',prompt:'Answer this synthetic requirement.',connectorIds:[],rfi:{documentId:context.document.id,questionId:context.question.id,sourceIds:[context.source.id]}});
    expect(response.status).toBe(202);
    await expect.poll(async()=>(await(await client.request(`/api/v1/jobs/${id}`)).json()).value.status,{timeout:10_000}).toMatch(/completed|failed/);
    return(await(await client.request(`/api/v1/jobs/${id}`)).json()).value;
  }
  it('requires exact source quotes and human review before committing an answer',async()=>{
    const context=await seed();expect((await generate(context)).status).toBe('completed');
    const before=(await(await client.request('/api/v1/rfi')).json()).value;
    expect(before.questions[0].answer).toBe('');expect(before.proposals).toHaveLength(1);
    const proposal=before.proposals[0];
    const applied=await client.request(`/api/v1/rfi/proposals/${proposal.id}/reviews`,'POST',{expectedVersion:proposal.version,action:'apply',answer:'Human-reviewed synthetic answer.'});
    expect(applied.status).toBe(200);expect((await applied.json()).value.questions[0]).toMatchObject({answer:'Human-reviewed synthetic answer.',status:'reviewed',sourceIds:[context.source.id]});
    expect((await client.request(`/api/v1/rfi/proposals/${proposal.id}/reviews`,'POST',{expectedVersion:proposal.version,action:'apply'})).status).toBe(409);
  });
  it('rejects invented quotations and stale answer overwrites',async()=>{
    const context=await seed();
    expect((await generate(context,[{sourceId:context.source.id,quote:'This invented evidence does not exist in the source.'}])).status).toBe('failed');
    expect((await(await client.request('/api/v1/rfi')).json()).value.proposals).toEqual([]);
    expect((await generate(context)).status).toBe('completed');
    const proposal=(await(await client.request('/api/v1/rfi')).json()).value.proposals[0];
    await client.request('/api/v1/rfi/questions','POST',{...context.question,question:context.question.question,answer:'Newer human answer',status:'reviewed',expectedVersion:context.question.version,sourceIds:undefined,version:undefined});
    const reviewed=await client.request(`/api/v1/rfi/proposals/${proposal.id}/reviews`,'POST',{expectedVersion:proposal.version,action:'apply'});
    expect(reviewed.status).toBe(409);
  });
  it('deduplicates CSV question imports and escapes spreadsheet formulas on export',async()=>{
    const context=await seed();
    const request={documentId:context.document.id,mode:'questions',filename:'synthetic.csv',base64:Buffer.from('Question,Category,Answer\n=Fixture question,Synthetic,"Draft, not reviewed"\n').toString('base64')};
    expect((await client.request('/api/v1/rfi/imports','POST',request)).status).toBe(201);
    const repeated=await client.request('/api/v1/rfi/imports','POST',request);
    expect((await repeated.json()).value.questions).toHaveLength(2);
    const exported=await client.request(`/api/v1/rfi/documents/${context.document.id}/exports`);
    expect((await exported.json()).value.csv).toContain(`"'=Fixture question"`);
  });
  it('manages source/question deletion and resets answers when scope is explicitly reassigned',async()=>{
    const context=await seed();await generate(context);
    const proposal=(await(await client.request('/api/v1/rfi')).json()).value.proposals[0];
    await client.request(`/api/v1/rfi/proposals/${proposal.id}/reviews`,'POST',{expectedVersion:proposal.version,action:'apply',answer:'Reviewed synthetic answer with bound source.'});
    const removed=await client.request(`/api/v1/rfi/sources/${context.source.id}`,'DELETE',{expectedVersion:context.source.version});
    expect(removed.status).toBe(200);const after=(await removed.json()).value;expect(after.questions[0].answer).toBe('');expect(after.questions[0].status).toBe('unanswered');
    const moved=await client.request(`/api/v1/rfi/documents/${context.document.id}/reassignments`,'POST',{expectedVersion:context.document.version,approvedSourceIds:[],confirm:true});
    expect(moved.status).toBe(200);const movedState=(await moved.json()).value;expect(movedState.documents[0].accountId).toBeUndefined();expect(movedState.questions[0].id).not.toBe(context.question.id);
    expect((await client.request(`/api/v1/rfi/questions/${movedState.questions[0].id}`,'DELETE',{expectedVersion:movedState.questions[0].version})).status).toBe(200);
  });
});
