import {randomUUID} from 'node:crypto';
import {test,expect} from './fixtures';
import {TestClient} from '../support/server';
import {incidentFixture,seedIncident} from '../support/incidents';

test('preparation acquires selected native incident context only after explicit shared-source confirmation',async({page,backend,remote})=>{
  const native=await incidentFixture();
  try{
    const owner=new TestClient(backend.origin);await owner.login();const accountId=randomUUID(),callId=randomUUID(),providerId=randomUUID();
    await owner.request('/api/v1/workspace/mutations','POST',{type:'save-account',id:accountId,name:'Synthetic preparation customer',industry:'',website:'',notes:'Evaluate Synthetic Service with this customer.'});
    await owner.request('/api/v1/workspace/mutations','POST',{type:'save-engagement',id:callId,accountId,title:'Synthetic upcoming preparation',kind:'evaluation',date:new Date().toISOString().slice(0,10),notes:'',status:'scheduled'});
    await owner.request(`/api/v1/providers/${providerId}`,'PUT',{config:{id:providerId,label:'Synthetic preparation model',kind:'compatible',baseUrl:`${remote.url}/v1`,model:'fixture-model',keyMode:'none'}});
    await seedIncident(owner,native);remote.setModelReply('# Synthetic briefing\n\nConfirm current goals. Public service overlap does not establish customer impact.');
    await page.goto(backend.origin);await page.getByLabel('Email',{exact:true}).fill('owner@example.test');await page.getByLabel('Password',{exact:true}).fill(backend.ownerPassword);await page.getByRole('button',{name:'Sign in',exact:true}).click();
    await page.getByRole('button',{name:'Engagements',exact:true}).click();await page.getByRole('button',{name:'Transcripts, prep and extraction',exact:true}).click();
    const dialog=page.getByRole('dialog',{name:'Call workspace: Synthetic upcoming preparation',exact:true});
    await dialog.getByRole('combobox',{name:'Model provider',exact:true}).selectOption(providerId);
    await dialog.getByText('External evidence for this drafting run',{exact:true}).click();
    await dialog.getByRole('checkbox',{name:/Synthetic Service public incidents/}).check();
    await dialog.getByRole('button',{name:'Prepare call from CRM + history',exact:true}).click();
    await expect(dialog.getByRole('alert')).toContainText('Confirm this exact shared-context selection');expect(native.api.requests).toEqual([]);
    await dialog.getByRole('checkbox',{name:/I confirm these exact 1 source selections/}).check();
    await dialog.getByRole('button',{name:'Prepare call from CRM + history',exact:true}).click();await expect(dialog.getByRole('status')).toContainText('Briefing saved in Note Vault');
    const docs=(await(await owner.request('/api/v1/documents')).json()).value;
    expect(docs[0].content).toContain('Acquired source coverage');expect(docs[0].content).toContain('Synthetic Service public incidents');
    expect(native.api.requests).toHaveLength(3);expect(JSON.stringify(remote.modelRequests)).toContain('Synthetic Service degradation');
  }finally{await page.goto('about:blank');await native.close();}
});
