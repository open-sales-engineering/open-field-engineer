import {afterEach,beforeEach,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {testServer,TestClient,testRepository} from '../support/server';
import {invitationFixture,seedInvitation} from '../support/calendar-responses';
import {mcpFixture} from '../support/mcp';

describe('purpose-bound private Career evidence coordination',()=>{
  let server:Awaited<ReturnType<typeof testServer>>,client:TestClient,calendar:ReturnType<typeof invitationFixture>,remote:Awaited<ReturnType<typeof mcpFixture>>;
  beforeEach(async()=>{server=await testServer({OFE_GOOGLE_CLIENT_ID:'synthetic-career-source-client',OFE_GOOGLE_CLIENT_SECRET:'synthetic-career-source-secret'});client=new TestClient(server.origin);await client.login();calendar=invitationFixture('google');remote=await mcpFixture();});
  afterEach(async()=>{await server.close();calendar.close();await remote.close();});
  async function job(input:Record<string,unknown>){
    const id=randomUUID(),response=await client.request('/api/v1/jobs','POST',{runId:id,threadId:randomUUID(),connectorIds:[],prompt:'Gather/review synthetic private source evidence.',...input});expect(response.status,JSON.stringify(await response.clone().json())).toBe(202);
    await expect.poll(async()=>{const job=(await(await client.request(`/api/v1/jobs/${id}`)).json()).value;if(job.status==='waiting_approval'&&job.approval)await client.request(`/api/v1/jobs/${id}/decisions`,'POST',{callId:job.approval.callId,approved:true});return job.status;},{timeout:10_000}).toMatch(/completed|failed/);
    return(await(await client.request(`/api/v1/jobs/${id}`)).json()).value;
  }
  async function sourceProfile(){
    const connectorId=randomUUID(),id=randomUUID(),config={id:connectorId,label:'Synthetic private Career source',kind:'mcp',authMode:'none',keyMode:'none',url:`${remote.url}/mcp`,enabled:false,allowedTools:[] as string[]};
    await client.request(`/api/v1/connectors/${connectorId}`,'PUT',{config});await client.request(`/api/v1/connectors/${connectorId}/discoveries`,'POST');await client.request(`/api/v1/connectors/${connectorId}`,'PUT',{config:{...config,enabled:true,allowedTools:['fixture_read']}});
    await client.request('/api/v1/discovery/profiles','POST',{id,expectedVersion:0,name:'Synthetic approved private source',purpose:'career-evidence',connectorId,toolName:'fixture_read',mapping:{records:'records',id:'id',title:'title',content:'content',occurredAt:'occurredAt'},bindings:{query:'start',end:'end'},extraArguments:{}});
    return{id,version:1};
  }
  const gather=(overrides:Record<string,unknown>={})=>({workflow:'career-gather',careerGather:{from:'2031-03-24',through:'2031-03-30',timezone:'UTC',calendar:true,mailboxIds:[],profiles:[],allowPartial:false,confirmedPrivatePurpose:true,...overrides}});
  async function batch(){return(await(await client.request('/api/v1/career/evidence-batches')).json()).value[0];}
  it('keeps native context in private proposals until review and mirrors the source ledger without impact claims',async()=>{
    await seedInvitation(server,client,'google');expect((await job(gather())).status).toBe('completed');let preview=await batch();
    expect(preview.items).toHaveLength(1);expect(preview.items[0].limitations).toContain('not proof of attendance');
    expect((await(await client.request('/api/v1/career')).json()).value.records).toEqual([]);
    expect((await client.request(`/api/v1/career/evidence-batches/${preview.id}/reviews`,'POST',{expectedVersion:preview.version,itemId:preview.items[0].id,action:'apply',confirmed:true})).status).toBe(200);
    const state=(await(await client.request('/api/v1/career')).json()).value;expect(state.records.filter((row:{kind:string})=>row.kind==='brag')).toEqual([]);expect(state.records.find((row:{kind:string})=>row.kind==='source').data.provenance.sourceLabel).toBe('Native google calendar');
    const repo=await testRepository(server,client),file=join(repo.config.dataDirectory,'workspaces',client.workspaceId,'private',repo.principal.user.id,'career','evidence-ledger.md');expect(await readFile(file,'utf8')).toContain('not proof of attendance');
    const invitation=(await(await client.request('/api/v1/invitations','POST',{email:'career-source-peer@example.test',role:'admin'})).json()).value,peer=new TestClient(server.origin);await peer.acceptInvitation(new URL(invitation.url).searchParams.get('invite')!,'Synthetic source peer');
    expect((await(await peer.request('/api/v1/career/evidence-batches')).json()).value).toEqual([]);
    expect(JSON.stringify((await(await peer.request('/api/v1/state')).json()).value.workspace)).not.toContain('Calendar context:');
    preview=await batch();expect((await peer.request(`/api/v1/career/evidence-batches/${preview.id}/reviews`,'POST',{expectedVersion:preview.version,itemId:preview.items[0].id,action:'apply',confirmed:true})).status).toBe(409);
  });
  it('rejects changed native authority and preserves a manually edited private source against stale replacement',async()=>{
    const seeded=await seedInvitation(server,client,'google');await job(gather());let preview=await batch();
    await client.request(`/api/v1/career/evidence-batches/${preview.id}/reviews`,'POST',{expectedVersion:preview.version,itemId:preview.items[0].id,action:'apply',confirmed:true});
    await job(gather());preview=await batch();let source=(await(await client.request('/api/v1/career')).json()).value.records.find((row:{kind:string})=>row.kind==='source');
    expect((await client.request('/api/v1/career/records','POST',{id:source.id,expectedVersion:source.version,kind:'source',data:{...source.data,content:'User-edited synthetic private context.'}})).status).toBe(201);
    expect((await client.request(`/api/v1/career/evidence-batches/${preview.id}/reviews`,'POST',{expectedVersion:preview.version,itemId:preview.items[0].id,action:'apply',replaceExistingSource:true,confirmed:true})).status).toBe(409);
    source=(await(await client.request('/api/v1/career')).json()).value.records.find((row:{kind:string})=>row.kind==='source');expect(source.data.content).toBe('User-edited synthetic private context.');expect(source.data.provenance.userEdited).toBe(true);
    await job(gather());preview=await batch();await client.request(`/api/v1/calendars/connections/${seeded.id}/disconnections`,'POST');
    expect((await client.request(`/api/v1/career/evidence-batches/${preview.id}/reviews`,'POST',{expectedVersion:preview.version,itemId:preview.items[0].id,action:'apply',replaceExistingSource:true,confirmed:true})).status).toBe(409);
  });
  it('uses exact approved dated external evidence in the selected completed-week timezone and rejects insufficient claims',async()=>{
    const profile=await sourceProfile();remote.setToolReply(JSON.stringify({records:[{id:'synthetic-private-external-source',title:'Synthetic completed source work',content:'The user recorded a reviewed synthetic workshop outcome with explicit evaluation criteria.',occurredAt:'2026-03-16T15:00:00Z'}]}));
    const request=gather({calendar:false,profiles:[profile],from:'2026-03-16',through:'2026-03-22',timezone:'Europe/Rome'});expect((await job(request)).status).toBe('completed');const preview=await batch();
    await client.request(`/api/v1/career/evidence-batches/${preview.id}/reviews`,'POST',{expectedVersion:preview.version,itemId:preview.items[0].id,action:'apply',confirmed:true});
    const source=(await(await client.request('/api/v1/career')).json()).value.records.find((row:{kind:string})=>row.kind==='source'),providerId=randomUUID();await client.request(`/api/v1/providers/${providerId}`,'PUT',{config:{id:providerId,label:'Synthetic private evidence model',kind:'compatible',baseUrl:`${remote.url}/v1`,model:'fixture-model',keyMode:'none'}});
    remote.setModelReply(JSON.stringify({insufficientEvidence:'The supplied source cannot support five distinct impact claims.'}));
    const result=await job({workflow:'weekly-impact',providerId,career:{weekOf:'2026-03-16',timezone:'Europe/Rome',sourceIds:[source.id]}});expect(result.error.code).toBe('OFE_CAREER_EVIDENCE');
    expect(JSON.stringify(remote.modelRequests)).toContain('Europe/Rome');expect(JSON.stringify(remote.modelRequests)).toContain('never proof of attendance');
    expect((await(await client.request('/api/v1/career')).json()).value.records.some((row:{kind:string})=>row.kind==='weekly')).toBe(false);
  });
});
