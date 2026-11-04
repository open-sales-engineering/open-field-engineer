import {afterEach,beforeEach,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {testServer,TestClient,testRepository} from '../support/server';
import {parseDocument} from '../../apps/server/src/document-parser';
import {CatalogService} from '../../apps/server/src/catalog';
import {csvCell} from '../../apps/server/src/spreadsheet';

describe('reviewed customer CSV, workbook and catalog workflows',()=>{
  let server:Awaited<ReturnType<typeof testServer>>,client:TestClient;
  const accountId=randomUUID();
  beforeEach(async()=>{
    server=await testServer();client=new TestClient(server.origin);await client.login();
    await client.request('/api/v1/workspace/mutations','POST',{type:'save-account',id:accountId,name:'Synthetic import account',industry:'Keep this value',website:'',notes:'Existing note',aliases:['Synthetic alias']});
  });
  afterEach(async()=>{await server.close();});
  const file=(content:string)=>({filename:'synthetic-customers.csv',base64:Buffer.from(content).toString('base64')});
  it('maps CSV columns and merges only the explicitly chosen exact candidate',async()=>{
    const upload=file('Customer,Context,Website\nSynthetic alias,Imported note,https://example.test\n');
    expect((await client.request('/api/v1/customers/imports/headers','POST',upload)).status).toBe(200);
    const response=await client.request('/api/v1/customers/imports/previews','POST',{file:upload,mapping:{name:'Customer',notes:'Context',website:'Website'}});
    expect(response.status).toBe(201);const preview=(await response.json()).value;
    expect(preview.rows[0].candidates).toEqual([{id:accountId,name:'Synthetic import account'}]);
    expect((await client.request(`/api/v1/customers/imports/${preview.id}/applications`,'POST',{mergeStrategy:'replace-mapped',rows:[{index:0,action:'create'}]})).status).toBe(409);
    const applied=await client.request(`/api/v1/customers/imports/${preview.id}/applications`,'POST',{mergeStrategy:'replace-mapped',rows:[{index:0,action:'merge',targetId:accountId}]});
    expect(applied.status).toBe(200);
    const account=(await applied.json()).value.workspace.accounts[0];expect(account.notes).toBe('Imported note');expect(account.industry).toBe('Keep this value');
    expect((await client.request(`/api/v1/customers/imports/${preview.id}/applications`,'POST',{mergeStrategy:'replace-mapped',rows:[{index:0,action:'skip'}]})).status).toBe(409);
  });
  it('rejects stale previews, duplicate headers and revenue without currency',async()=>{
    expect((await client.request('/api/v1/customers/imports/headers','POST',file('Name,Name\nSynthetic,A\n'))).status).toBe(400);
    expect((await client.request('/api/v1/customers/imports/previews','POST',{file:file('Name,Amount\nSynthetic new,12\n'),mapping:{name:'Name',annualRevenue:'Amount'}})).status).toBe(400);
    const preview=(await(await client.request('/api/v1/customers/imports/previews','POST',{file:file('Name\nSynthetic new\n'),mapping:{name:'Name'}})).json()).value;
    await client.request('/api/v1/workspace/mutations','POST',{type:'save-account',id:accountId,name:'Synthetic changed account',industry:'',website:'',notes:''});
    expect((await client.request(`/api/v1/customers/imports/${preview.id}/applications`,'POST',{mergeStrategy:'fill-empty',rows:[{index:0,action:'create'}]})).status).toBe(409);
  });
  it('exports four real worksheets and protects spreadsheet-like text without formulas',async()=>{
    await client.request('/api/v1/workspace/mutations','POST',{type:'save-account',id:accountId,name:'=SyntheticFormula()',industry:'',website:'',notes:'Quoted "synthetic" note'});
    const csv=(await(await client.request('/api/v1/customers/exports?format=csv')).json()).value;
    expect(Buffer.from(csv.base64,'base64').toString()).toContain("\"'=SyntheticFormula()\"");
    expect(csvCell('  =2+2')).toBe("\"'  =2+2\"");
    const exported=(await(await client.request('/api/v1/customers/exports?format=xlsx')).json()).value;
    const parsed=await parseDocument(exported.filename,Buffer.from(exported.base64,'base64'));
    expect(parsed.tables.map(row=>row.name)).toEqual(['Customers','Calls','Opportunities','Next steps']);
    expect(parsed.tables[0]?.rows[1]?.[1]).toBe('=SyntheticFormula()');
    expect(parsed.tables[0]?.rows[1]?.[9]).toBe('Quoted "synthetic" note');
  });
  it('supports configurable status semantics and independent competitor category responses',async()=>{
    const statusId=randomUUID(),competitorId=randomUUID();
    expect((await client.request('/api/v1/catalog/records','POST',{id:statusId,kind:'status',data:{name:'Synthetic complete',semanticStatus:'won'}})).status).toBe(201);
    await client.request('/api/v1/catalog/records','POST',{id:competitorId,kind:'competitor',data:{name:'Synthetic competitor',category:'Tools',aliases:['Synthetic alias product']}});
    let result=await client.request('/api/v1/workspace/mutations','POST',{type:'save-account',id:accountId,name:'Synthetic import account',industry:'',website:'',notes:'',customStatusId:statusId,competitorResponses:{Tools:{status:'selected',competitorIds:[competitorId]},Hosting:{status:'withheld'}}});
    expect(result.status).toBe(200);let account=(await result.json()).value.workspace.accounts[0];expect(account.status).toBe('won');expect(account.competitorIds).toEqual([competitorId]);
    result=await client.request('/api/v1/workspace/mutations','POST',{type:'save-account',id:accountId,name:'Synthetic import account',industry:'',website:'',notes:'',competitorResponses:{Tools:{status:'none'},Hosting:{status:'unknown'}}});
    account=(await result.json()).value.workspace.accounts[0];expect(account.competitorIds).toEqual([]);expect(account.competitorResponses.Hosting.status).toBe('unknown');
    expect((await client.request('/api/v1/workspace/mutations','POST',{type:'save-account',id:accountId,name:'Synthetic import account',industry:'',website:'',notes:'',competitorResponses:{Wrong:{status:'selected',competitorIds:[competitorId]}}})).status).toBe(409);
  });
  it('coalesces missed fiscal rollover and assigns activity to the matching year/half/quarter',async()=>{
    await client.request('/api/v1/catalog/fiscal-years','POST',{label:'Synthetic old FY',start:'2024-04-01',carryForward:false});
    const repo=await testRepository(server,client);const catalog=new CatalogService(repo);
    await catalog.rollover('2026-11-03');const first=await repo.snapshot();await catalog.rollover('2026-11-03');
    expect((await repo.snapshot()).revision).toBe(first.revision);
    const periods=(await catalog.list()).filter(row=>row.kind==='period');expect(periods).toHaveLength(14);
    await client.request('/api/v1/workspace/mutations','POST',{type:'save-engagement',accountId,title:'Synthetic fiscal activity',kind:'demo',date:'2026-11-03',notes:''});
    const account=(await repo.snapshot()).accounts.find(row=>row.id===accountId)!;
    const assigned=periods.filter(row=>account.periodIds?.includes(row.id));expect(new Set(assigned.map(row=>row.data.type))).toEqual(new Set(['year','half','quarter']));
  });
});
