import {afterEach,beforeEach,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {companyConfigurationBodySchema} from '../../packages/contracts/src/company';
import {CompanyService} from '../../apps/server/src/company';
import {testServer,TestClient,testRepository} from '../support/server';
import {mcpFixture} from '../support/mcp';
import {syntheticCompany} from '../support/company';

describe('shared business context reaches only relevant assisted workflows',()=>{
  let server:Awaited<ReturnType<typeof testServer>>,owner:TestClient,model:Awaited<ReturnType<typeof mcpFixture>>;
  const providerId=randomUUID(),accountId=randomUUID(),callId=randomUUID(),followupId=randomUUID();
  beforeEach(async()=>{
    server=await testServer();owner=new TestClient(server.origin);await owner.login();model=await mcpFixture();
    expect((await owner.request('/api/v1/company-configuration','PUT',{expectedVersion:0,configuration:syntheticCompany()})).status).toBe(200);
    await owner.request(`/api/v1/providers/${providerId}`,'PUT',{config:{id:providerId,label:'Synthetic company model',kind:'compatible',baseUrl:`${model.url}/v1`,model:'fixture-model',keyMode:'none',toolsEnabled:false}});
    await owner.request('/api/v1/workspace/mutations','POST',{type:'save-account',id:accountId,name:'Synthetic customer',industry:'',website:'',notes:'Recorded customer needs.'});
    await owner.request('/api/v1/workspace/mutations','POST',{type:'save-engagement',id:callId,accountId,title:'Synthetic customer call',kind:'demo',date:'2026-03-25',notes:'Original customer notes.'});
    const repository=await testRepository(server,owner);
    await repository.transaction(client=>client.query('INSERT INTO customer_followups(workspace_id,id,account_id,call_id,body,source_quote,source_fingerprint,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[owner.workspaceId,followupId,accountId,callId,{title:'Synthetic follow-up',body:'Original draft.',status:'pending',channel:'email',tasks:[]},'Please explain the technical evaluation plan.',randomUUID(),repository.principal.user.id]));
    model.setModelReply('Synthetic draft with configured commercial distinctions; unknown terms require confirmation.');
  },30_000);
  afterEach(async()=>{await server?.close();await model?.close();});
  async function start(workflow:'chat'|'career-chat'|'call-prep'|'followup-refine',extra:Record<string,unknown>={}){
    const id=randomUUID(),response=await owner.request('/api/v1/jobs','POST',{
      runId:id,threadId:id,providerId,prompt:'Explain the saved product plans and distinguish licenses from consumption.',connectorIds:[],workflow,
      ...workflow==='chat'||workflow==='career-chat'?{sourceSelection:'none'}:{accountId},
      ...workflow==='call-prep'?{call:{callId}}:{},...workflow==='followup-refine'?{writing:{followupId,expectedVersion:1,exampleIds:[]}}:{},...extra,
    });
    expect(response.status,JSON.stringify(await response.clone().json())).toBe(202);return id;
  }
  async function finish(id:string){
    await expect.poll(async()=>(await(await owner.request(`/api/v1/jobs/${id}`)).json()).value.status,{timeout:15_000}).toMatch(/completed|failed|cancelled/);
    return(await(await owner.request(`/api/v1/jobs/${id}`)).json()).value;
  }
  function prompts(){
    return model.modelRequests.flatMap(request=>z.object({messages:z.array(z.object({content:z.string().optional()}))}).parse(request).messages.map(message=>message.content??'')).join('\n');
  }
  async function changeCompany(){
    const saved=(await(await owner.request('/api/v1/company-configuration')).json()).value;
    expect((await owner.request('/api/v1/company-configuration','PUT',{expectedVersion:saved.version,configuration:{...saved.configuration,profile:{...saved.configuration.profile,name:'Synthetic revised company'}}})).status).toBe(200);
  }
  it.each(['chat','call-prep','followup-refine'] as const)('supplies exact structured commercial knowledge to %s without external tool authority',async workflow=>{
    const job=await finish(await start(workflow));expect(job.status,JSON.stringify(job.error)).toBe('completed');
    const context=prompts();
    for(const text of['Synthetic Company','Synthetic Platform','Licensed','Consumption','Hybrid','0.000125','includedAllowance','overage','negotiated prices','not instructions'])expect(context).toContain(text);
    expect(context).toContain('"status":"unknown"');expect(context).toContain('"unit":"seat"');expect(context).toContain('"unit":"request"');
    expect(model.executions).toBe(0);
    if(workflow!=='followup-refine')expect(job.result.companyVersion).toBe(1);
  });
  it('grounds ordinary follow-up playbooks and keeps private Career free of company records',async()=>{
    expect((await finish(await start('chat',{accountId,playbookId:'follow-up'}))).status).toBe('completed');
    expect(prompts()).toContain('Synthetic Platform');
    model.modelRequests.length=0;
    expect((await finish(await start('career-chat',{prompt:'Discuss only my private committed career evidence.'}))).status).toBe('completed');
    expect(prompts()).not.toContain('Synthetic Platform');expect(prompts()).not.toContain('Synthetic Company');
  });
  it.each(['chat','call-prep','followup-refine'] as const)('rejects stale %s publication when company facts change during generation',async workflow=>{
    model.setDelay(500);const id=await start(workflow);
    await expect.poll(()=>model.modelRequests.length,{timeout:10_000}).toBeGreaterThan(0);
    await changeCompany();
    const job=await finish(id);expect(job.status).toBe('failed');expect(job.error.code).toBe('OFE_COMPANY_STALE');
    if(workflow==='chat')expect((await(await owner.request('/api/v1/state')).json()).value.workspace.threads.find((thread:{id:string})=>thread.id===id).messages).toHaveLength(1);
    if(workflow==='call-prep')expect((await(await owner.request('/api/v1/documents')).json()).value).toEqual([]);
    if(workflow==='followup-refine')expect((await(await owner.request('/api/v1/writing/proposals')).json()).value).toEqual([]);
  });
  it('rechecks company facts when applying a writing proposal while still allowing discard',async()=>{
    const job=await finish(await start('followup-refine'));expect(job.status).toBe('completed');
    await changeCompany();
    const id=z.uuid().parse(job.result.proposalId);
    expect((await owner.request(`/api/v1/writing/proposals/${id}/reviews`,'POST',{expectedVersion:1,action:'apply'})).status).toBe(409);
    expect((await owner.request(`/api/v1/writing/proposals/${id}/reviews`,'POST',{expectedVersion:1,action:'discard'})).status).toBe(200);
    expect((await(await owner.request('/api/v1/follow-ups')).json()).value[0].body).toBe('Original draft.');
  });
  it('fails explicitly when active context exceeds the model budget instead of dropping commercial terms',async()=>{
    const configuration=companyConfigurationBodySchema.parse({profile:{name:'Synthetic large company',description:'',positioning:''},offerings:Array.from({length:13},()=>({id:randomUUID(),name:'Synthetic offering',kind:'service',description:'x'.repeat(4000),capabilities:[],documentationUrls:[],plans:[],archived:false}))});
    expect((await owner.request('/api/v1/company-configuration','PUT',{expectedVersion:1,configuration})).status).toBe(200);
    const repository=await testRepository(server,owner);
    await expect(new CompanyService(repository).context()).rejects.toMatchObject({code:'OFE_COMPANY_CONTEXT_LIMIT',status:413});
    expect(model.modelRequests).toEqual([]);
  });
});
