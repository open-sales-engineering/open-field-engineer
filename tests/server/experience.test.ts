import {beforeAll,afterAll,describe,expect,it} from 'vitest';
import {testServer,TestClient,testRepository} from '../support/server';
import {uiPreferencesSchema,featureDefinitions} from '@ofe/contracts/domain';
import {ExperienceService} from '../../apps/server/src/experience';

describe('private UX preferences and durable notification groups',()=>{
  let server:Awaited<ReturnType<typeof testServer>>,owner:TestClient,peer:TestClient;
  beforeAll(async()=>{
    server=await testServer();owner=new TestClient(server.origin);await owner.login();
    const invitation=(await(await owner.request('/api/v1/invitations','POST',{email:'peer@example.test',role:'admin'})).json()).value;
    peer=new TestClient(server.origin);await peer.acceptInvitation(new URL(invitation.url).searchParams.get('invite')!,'Synthetic peer');
  });
  afterAll(async()=>{await server.close();});
  it('versions personal navigation and rejects inaccessible, conflicting or reserved controls',async()=>{
    const settings=uiPreferencesSchema.parse({navigation:{items:{accounts:{label:'My synthetic accounts',order:2,hidden:false}}},shortcuts:{assistant:'Shift+Alt+C'}});
    expect(settings.shortcuts.assistant).toBe('Alt+Shift+C');
    const saved=await owner.request('/api/v1/experience','PUT',{settings,expectedVersion:0});expect(saved.status).toBe(200);
    expect((await owner.request('/api/v1/experience','PUT',{settings,expectedVersion:0})).status).toBe(409);
    expect((await(await peer.request('/api/v1/experience')).json()).value.version).toBe(0);
    expect((await owner.request('/api/v1/experience','PUT',{settings:{...settings,shortcuts:{accounts:'Ctrl+Q'}},expectedVersion:1})).status).toBe(400);
    expect((await owner.request('/api/v1/experience','PUT',{settings:{...settings,navigation:{items:{settings:{hidden:true}}}},expectedVersion:1})).status).toBe(400);
  });
  it('groups repeated errors, preserves dismissed history and isolates other workspace members',async()=>{
    const body={code:'OFE_SYNTHETIC_ERROR',level:'error',message:'Synthetic source failed without private data.',view:'runs'};
    expect((await owner.request('/api/v1/notifications','POST',body)).status).toBe(201);await owner.request('/api/v1/notifications','POST',body);
    const records=(await(await owner.request('/api/v1/notifications')).json()).value;expect(records).toHaveLength(1);expect(records[0].count).toBe(2);
    expect((await(await peer.request('/api/v1/notifications')).json()).value).toEqual([]);
    expect((await peer.request('/api/v1/notifications','PATCH',{id:records[0].id,action:'dismiss'})).status).toBe(404);
    const updated=(await(await owner.request('/api/v1/notifications','PATCH',{id:records[0].id,action:'dismiss'})).json()).value;
    expect(updated[0].dismissed).toBe(true);
    expect((await(await owner.request('/api/v1/notifications')).json()).value[0].count).toBe(2);
  });
  it('versions feature adoption privately and preserves it when older clients omit the new controls',async()=>{
    const before=(await(await owner.request('/api/v1/experience')).json()).value;
    const response=await owner.request('/api/v1/experience','PUT',{settings:{enableAllFeatures:true},expectedVersion:before.version});
    expect(response.status).toBe(200);
    const enabled=(await response.json()).value;
    expect(enabled.settings.enableAllFeatures).toBe(true);
    expect(enabled.settings.experimentalFeatures).toEqual([]);
    expect((await(await peer.request('/api/v1/experience')).json()).value.settings.enableAllFeatures).toBe(false);
    expect((await owner.request('/api/v1/experience','PUT',{settings:{enableAllFeatures:false},expectedVersion:before.version})).status).toBe(409);
    const legacy={...enabled.settings};delete legacy.enableAllFeatures;delete legacy.experimentalFeatures;
    const saved=await owner.request('/api/v1/experience','PUT',{settings:legacy,expectedVersion:enabled.version});
    expect(saved.status).toBe(200);
    expect((await saved.json()).value.settings.enableAllFeatures).toBe(true);
  });
  it('stores the role privately, rejects unknown roles and keeps it when older clients omit it',async()=>{
    const before=(await(await owner.request('/api/v1/experience')).json()).value;
    expect(before.settings.persona).toBe('field-engineer');
    expect((await owner.request('/api/v1/experience','PUT',{settings:{persona:'account-executive'},expectedVersion:before.version})).status).toBe(400);
    const chosen=(await(await owner.request('/api/v1/experience','PUT',{settings:{persona:'support-engineer'},expectedVersion:before.version})).json()).value;
    expect(chosen.settings.persona).toBe('support-engineer');
    expect((await(await peer.request('/api/v1/experience')).json()).value.settings.persona).toBe('field-engineer');
    const legacy={...chosen.settings};delete legacy.persona;
    const saved=(await(await owner.request('/api/v1/experience','PUT',{settings:legacy,expectedVersion:chosen.version})).json()).value;
    expect(saved.settings.persona).toBe('support-engineer');
    const state=(await(await owner.request('/api/v1/state')).json()).value;
    expect(state.experience.settings.persona).toBe('support-engineer');
  });
  it('requires explicit experimental consent at a server feature entrypoint even with enable-all',async()=>{
    const original=featureDefinitions.accounts;
    featureDefinitions.accounts={maturity:'experimental',enabledByDefault:true};
    try{
      const service=new ExperienceService(await testRepository(server,owner));
      await expect(service.requireFeature('accounts')).rejects.toMatchObject({code:'OFE_FEATURE_DISABLED'});
      const current=(await(await owner.request('/api/v1/experience')).json()).value;
      expect((await owner.request('/api/v1/experience','PUT',{settings:{experimentalFeatures:['accounts']},expectedVersion:current.version})).status).toBe(200);
      await expect(service.requireFeature('accounts')).resolves.toBeUndefined();
    }finally{featureDefinitions.accounts=original;}
  });
});
