import {beforeAll,afterAll,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {testServer,TestClient,testRepository} from '../support/server';

describe('source-backed competitor review and feedback associations',()=>{
  let server:Awaited<ReturnType<typeof testServer>>,client:TestClient;
  const accountId=randomUUID(),competitorId=randomUUID();
  beforeAll(async()=>{
    server=await testServer();client=new TestClient(server.origin);await client.login();
    await client.request('/api/v1/catalog/records','POST',{id:competitorId,kind:'competitor',data:{name:'Synthetic competitor',category:'Tools',aliases:['Exact Synthetic Alias']}});
    await client.request('/api/v1/workspace/mutations','POST',{type:'save-account',id:accountId,name:'Synthetic observed account',industry:'',website:'',notes:'We compared Exact Synthetic Alias in the recorded evaluation.'});
  });
  afterAll(async()=>{await server.close();});
  it('applies only currently quoted exact competitors and rejects changed source snapshots',async()=>{
    const detected=(await(await client.request(`/api/v1/accounts/${accountId}/competitor-matches`)).json()).value;
    expect(detected.matches[0].id).toBe(competitorId);
    expect((await client.request(`/api/v1/accounts/${accountId}/competitor-reviews`,'POST',{sourceHash:detected.sourceHash,competitorIds:[competitorId]})).status).toBe(200);
    expect((await client.request(`/api/v1/accounts/${accountId}/competitor-reviews`,'POST',{sourceHash:detected.sourceHash,competitorIds:[competitorId]})).status).toBe(409);
  });
  it('groups distinct customer feedback tentatively and validates saved issue URL editing',async()=>{
    const repo=await testRepository(server,client),feedbackIds:string[]=[];
    for(let index=0;index<2;index++){
      const customer=index===0?accountId:randomUUID(),callId=randomUUID(),transcriptId=randomUUID(),feedbackId=randomUUID();feedbackIds.push(feedbackId);
      if(index)await client.request('/api/v1/workspace/mutations','POST',{type:'save-account',id:customer,name:'Synthetic second trend account',industry:'',website:'',notes:''});
      await client.request('/api/v1/workspace/mutations','POST',{type:'save-engagement',id:callId,accountId:customer,title:'Synthetic feedback source',kind:'demo',date:'2026-11-03',notes:''});
      await repo.transaction(async connection=>{
        await connection.query("INSERT INTO call_transcripts(workspace_id,id,call_id,account_id,content,content_hash,source_type,created_by) VALUES($1,$2,$3,$4,$5,$6,'manual',$7)",[client.workspaceId,transcriptId,callId,customer,'The synthetic product needs a shared capability.',randomUUID(),repo.principal.user.id]);
        await connection.query('INSERT INTO customer_feedback(workspace_id,id,account_id,call_id,transcript_id,body,source_quote,source_fingerprint,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',[client.workspaceId,feedbackId,customer,callId,transcriptId,{type:'feature-request',title:'Synthetic shared capability request',detail:'Recorded synthetic request.',status:'draft'},'The synthetic product needs a shared capability.',randomUUID(),repo.principal.user.id]);
      });
    }
    const trends=(await(await client.request('/api/v1/feedback/trends')).json()).value;expect(trends[0].accountIds).toHaveLength(2);expect(trends[0].tentative).toBe(true);
    expect((await client.request(`/api/v1/feedback/${feedbackIds[0]}`,'PATCH',{expectedVersion:1,status:'linked',issueUrl:'https://example.test/issues/1'})).status).toBe(200);
    expect((await client.request(`/api/v1/feedback/${feedbackIds[0]}`,'PATCH',{expectedVersion:2,status:'linked',issueUrl:'javascript:alert(1)'})).status).toBe(400);
  });
});
