import {afterEach,beforeEach,describe,expect,it} from 'vitest';
import {unzipSync,strFromU8} from 'fflate';
import {playbooks} from '@ofe/contracts/playbooks';
import {TestClient,testServer} from '../support/server';

describe('portable neutral workflows and private legacy memory administration',()=>{
  let server:Awaited<ReturnType<typeof testServer>>,client:TestClient;
  beforeEach(async()=>{server=await testServer();client=new TestClient(server.origin);await client.login();});
  afterEach(async()=>{await server.close();});
  async function upload(file:unknown){const result=await client.request('/api/v1/private-imports','POST',{file,confirmOwnedData:true});expect(result.status,JSON.stringify(await result.clone().json())).toBe(201);return(await result.json()).value[0];}
  const legacy=(content='Synthetic user-owned legacy preference.',purposeHint='unknown')=>({format:'ofe-legacy-memory',schemaVersion:1,entries:[{content,purposeHint,kind:'preference'}]});
  it('exports complete portable Agent Skills from the same independent runtime playbook catalog',async()=>{
    const catalog=(await(await client.request('/api/v1/workflow-skills')).json()).value;expect(catalog.skills).toHaveLength(playbooks.length);
    const current=(await(await client.request('/api/v1/customization')).json()).value;
    await client.request('/api/v1/customization','PUT',{expectedVersion:current.version,settings:{...current.settings,prompts:{research:'SYNTHETIC_PRIVATE_PORTABLE_MARKER'}}});
    const exported=(await(await client.request('/api/v1/workflow-skills/exports','POST',{names:catalog.skills.map((skill:{name:string})=>skill.name)})).json()).value;
    const files=unzipSync(Buffer.from(exported.base64,'base64'));
    for(const playbook of playbooks){
      const text=strFromU8(files[`skills/ofe-${playbook.id}/SKILL.md`]!);
      expect(text).toContain(`name: ofe-${playbook.id}`);expect(text).toContain('description:');expect(text).toContain(playbook.instruction);expect(text).not.toContain('SYNTHETIC_PRIVATE_PORTABLE_MARKER');expect(text.split('\n').length).toBeLessThan(500);
    }
    expect(strFromU8(files['workflow-manifest.json']!)).not.toContain('provider');
    expect((await client.request('/api/v1/workflow-skills/exports','POST',{names:['ofe-discovery'],includePrivateInstructions:true})).status).toBe(409);
    const explicit=(await(await client.request('/api/v1/workflow-skills/exports','POST',{names:['ofe-discovery'],includePrivateInstructions:true,confirmedPrivateExport:true})).json()).value;
    expect(strFromU8(unzipSync(Buffer.from(explicit.base64,'base64'))['workflow-manifest.json']!)).toContain('SYNTHETIC_PRIVATE_PORTABLE_MARKER');
  });
  it('quarantines legacy content, preserves Career privacy and requires explicit purpose/work-scope review',async()=>{
    const batch=await upload(legacy('Synthetic private Career-only evidence.','career'));
    expect((await(await client.request('/api/v1/memory?purpose=career&all=true')).json()).value).toEqual([]);
    expect((await client.request(`/api/v1/private-imports/${batch.id}/reviews`,'POST',{expectedVersion:batch.version,index:0,action:'memory',purpose:'work',confirmWorkScope:true,confirmed:true})).status).toBe(403);
    expect((await client.request(`/api/v1/private-imports/${batch.id}/reviews`,'POST',{expectedVersion:batch.version,index:0,action:'memory',purpose:'career',confirmed:true})).status).toBe(200);
    expect((await(await client.request('/api/v1/memory?purpose=career&all=true')).json()).value[0]).toMatchObject({sourceType:'manual',purpose:'career',content:'Synthetic private Career-only evidence.'});
    expect((await(await client.request('/api/v1/memory?purpose=work&all=true')).json()).value).toEqual([]);
    expect((await client.request(`/api/v1/private-imports/${batch.id}/reviews`,'POST',{expectedVersion:batch.version,index:0,action:'memory',purpose:'career',confirmed:true})).status).toBe(409);
  });
  it('deduplicates imported memories and does not silently resurrect deliberately forgotten content',async()=>{
    let batch=await upload(legacy('Synthetic reviewed work preference.','work'));
    let body={expectedVersion:batch.version,index:0,action:'memory',purpose:'work',confirmWorkScope:true,confirmed:true};
    expect((await client.request(`/api/v1/private-imports/${batch.id}/reviews`,'POST',body)).status).toBe(200);
    const memory=(await(await client.request('/api/v1/memory?purpose=work&all=true')).json()).value[0];
    batch=await upload(legacy('Synthetic reviewed work preference.','work'));body={...body,expectedVersion:batch.version};
    expect((await client.request(`/api/v1/private-imports/${batch.id}/reviews`,'POST',body)).status).toBe(409);
    await client.request(`/api/v1/memory/${memory.id}`,'DELETE',{expectedVersion:memory.version});
    expect((await client.request(`/api/v1/private-imports/${batch.id}/reviews`,'POST',body)).status).toBe(409);
    expect((await client.request(`/api/v1/private-imports/${batch.id}/reviews`,'POST',{...body,allowPreviouslyForgotten:true})).status).toBe(200);
  });
  it('imports only reviewed preference text with stale-customization protection, not host permissions',async()=>{
    const file={format:'ofe-portable-workflows',schemaVersion:1,skills:[{name:'synthetic-portable-workflow',description:'Synthetic imported writing guidance.',instructions:'Use concise synthetic source-backed headings.'}]};
    const batch=await upload(file),current=(await(await client.request('/api/v1/customization')).json()).value;
    const decision={expectedVersion:batch.version,index:0,action:'workflow',workflow:'research',mode:'append',expectedCustomizationVersion:current.version,confirmed:true};
    expect((await client.request(`/api/v1/private-imports/${batch.id}/reviews`,'POST',{...decision,expectedCustomizationVersion:current.version+1})).status).toBe(409);
    expect((await client.request(`/api/v1/private-imports/${batch.id}/reviews`,'POST',decision)).status).toBe(200);
    const updated=(await(await client.request('/api/v1/customization')).json()).value;expect(updated.settings.prompts.research).toContain('concise synthetic');expect(updated.settings.maxToolCalls).toBe(current.settings.maxToolCalls);expect(updated.settings.modelTiers).toEqual(current.settings.modelTiers);
    const invitation=(await(await client.request('/api/v1/invitations','POST',{email:'portability-peer@example.test',role:'member'})).json()).value,peer=new TestClient(server.origin);await peer.acceptInvitation(new URL(invitation.url).searchParams.get('invite')!,'Synthetic portability peer');
    expect((await(await peer.request('/api/v1/private-imports')).json()).value).toEqual([]);
    expect((await peer.request(`/api/v1/private-imports/${batch.id}/reviews`,'POST',decision)).status).toBe(409);
    expect((await client.request('/api/v1/private-imports','POST',{file:{...file,commands:['not-executed']},confirmOwnedData:true})).status).toBe(400);
  });
});
