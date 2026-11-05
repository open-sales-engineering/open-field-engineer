import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {companyConfigurationStateSchema} from '../../packages/contracts/src/company';
import {testServer,TestClient,testRepository} from '../support/server';
import {syntheticCompany} from '../support/company';
import {CompanyService} from '../../apps/server/src/company';
import {randomUUID} from 'node:crypto';

describe('workspace company configuration',()=>{
  let server:Awaited<ReturnType<typeof testServer>>,owner:TestClient;
  beforeAll(async()=>{server=await testServer();owner=new TestClient(server.origin);await owner.login();},30_000);
  afterAll(async()=>{await server?.close();});
  async function current(){return companyConfigurationStateSchema.parse((await(await owner.request('/api/v1/company-configuration')).json()).value);}
  async function invite(role:'admin'|'member'|'viewer'){
    const reply=await(await owner.request('/api/v1/invitations','POST',{email:`company-${role}@example.test`,role})).json();
    const token=new URL(reply.value.url).searchParams.get('invite');if(!token)throw new Error('Missing fixture invitation.');
    const client=new TestClient(server.origin);await client.acceptInvitation(token,`Synthetic ${role}`);return client;
  }
  it('starts empty and persists a revisioned shared catalog, rejecting stale edits',async()=>{
    expect(await current()).toEqual({version:0,configuration:{profile:{name:'',description:'',positioning:''},offerings:[]}});
    const configuration=syntheticCompany();
    const response=await owner.request('/api/v1/company-configuration','PUT',{expectedVersion:0,configuration});
    expect(response.status).toBe(200);
    const state=(await response.json()).value;
    expect(state.company).toEqual({version:1,configuration});expect(state.workspace.revision).toBeGreaterThan(0);
    expect(await current()).toEqual(state.company);
    expect((await owner.request('/api/v1/company-configuration','PUT',{expectedVersion:0,configuration})).status).toBe(409);
    expect((await owner.request('/api/v1/company-configuration','PUT',{configuration})).status).toBe(400);
    expect((await owner.request('/api/v1/state')).status).toBe(200);
  });
  it('allows shared reading but only current owners/admins can write, including through RLS',async()=>{
    const member=await invite('member'),viewer=await invite('viewer'),admin=await invite('admin');
    for(const client of[member,viewer,admin])expect((await client.request('/api/v1/company-configuration')).status).toBe(200);
    const saved=await current();
    for(const client of[member,viewer])expect((await client.request('/api/v1/company-configuration','PUT',{expectedVersion:saved.version,configuration:saved.configuration})).status).toBe(403);
    expect((await admin.request('/api/v1/company-configuration','PUT',{expectedVersion:saved.version,configuration:saved.configuration})).status).toBe(200);
    const repository=await testRepository(server,member,'company-member@example.test');
    await expect(repository.transaction(client=>client.query('UPDATE workspace_company_configurations SET version=version+1 WHERE workspace_id=$1 RETURNING workspace_id',[member.workspaceId]))).resolves.toMatchObject({rowCount:0});
  });
  it('rejects anonymous, forged-origin and invalid configuration writes',async()=>{
    const anonymous=new TestClient(server.origin);anonymous.workspaceId=owner.workspaceId;
    expect((await anonymous.request('/api/v1/company-configuration')).status).toBe(401);
    const saved=await current(),body={expectedVersion:saved.version,configuration:saved.configuration};
    expect((await owner.request('/api/v1/company-configuration','PUT',body,{Origin:'https://untrusted.example.test'})).status).toBe(403);
    expect((await owner.request('/api/v1/company-configuration','PUT',{...body,configuration:{profile:{name:'Synthetic'},offerings:[]}})).status).toBe(400);
  });
  it('isolates company knowledge and topic identities between two workspaces even for a member of both',async()=>{
    const repository=await testRepository(server,owner),first=owner.workspaceId,second=randomUUID(),before=await current();
    await repository.transaction(async client=>{
      await client.query('INSERT INTO workspaces(id,name) VALUES($1,$2)',[second,'Synthetic second workspace']);
      await client.query("INSERT INTO memberships(workspace_id,user_id,role) VALUES($1,$2,'owner')",[second,repository.principal.user.id]);
    });
    const topicState=(await(await owner.request('/api/v1/catalog/records','POST',{kind:'topic',data:{name:'Synthetic first-workspace topic',description:''}})).json()).value;
    const topic=topicState.catalog.find((row:{kind:string})=>row.kind==='topic');
    owner.workspaceId=second;
    try{
      expect(await current()).toEqual({version:0,configuration:{profile:{name:'',description:'',positioning:''},offerings:[]}});
      const configuration=syntheticCompany();configuration.profile.name='Synthetic second company';
      expect((await owner.request('/api/v1/company-configuration','PUT',{expectedVersion:0,configuration})).status).toBe(200);
      const accountId=randomUUID();
      await owner.request('/api/v1/workspace/mutations','POST',{type:'save-account',id:accountId,name:'Synthetic second customer',industry:'',website:'',notes:''});
      expect((await owner.request('/api/v1/workspace/mutations','POST',{type:'save-engagement',accountId,title:'Must not share a topic identity',kind:'demo',date:'2026-03-25',notes:'',topicId:topic.id,topicVersion:topic.version})).status).toBe(409);
      expect((await owner.request(`/api/v1/analytics?topicKey=configured:${topic.id}`)).status).toBe(404);
      expect((await current()).configuration.profile.name).toBe('Synthetic second company');
    }finally{owner.workspaceId=first;}
    expect(await current()).toEqual(before);
    const rows=await repository.transaction(client=>client.query('SELECT workspace_id FROM workspace_company_configurations'));
    expect(rows.rows).toEqual([{workspace_id:first}]);
    owner.workspaceId=randomUUID();
    try{
      const denied=await owner.request('/api/v1/company-configuration');expect(denied.status).toBe(404);
      expect((await denied.json()).error.code).toBe('OFE_NOT_FOUND');
    }
    finally{owner.workspaceId=first;}
  });
  it('refreshes a previously privileged principal before saving and rejects revoked membership',async()=>{
    const admin=new TestClient(server.origin);await admin.login('company-admin@example.test','Synthetic-invited-password-42!');
    const stale=await testRepository(server,admin,'company-admin@example.test'),repository=await testRepository(server,owner);
    expect(stale.principal.role).toBe('admin');
    await repository.transaction(client=>client.query("UPDATE memberships SET role='member' WHERE workspace_id=$1 AND user_id=$2",[owner.workspaceId,stale.principal.user.id]));
    const saved=await current();
    await expect(new CompanyService(stale).save({expectedVersion:saved.version,configuration:saved.configuration})).rejects.toMatchObject({code:'OFE_FORBIDDEN',status:403});
    await repository.transaction(client=>client.query('DELETE FROM memberships WHERE workspace_id=$1 AND user_id=$2',[owner.workspaceId,stale.principal.user.id]));
    const denied=await admin.request('/api/v1/company-configuration');expect(denied.status).toBe(404);
    expect((await denied.json()).error.code).toBe('OFE_NOT_FOUND');
  });
});
