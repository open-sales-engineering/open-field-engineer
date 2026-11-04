import {describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {matchCustomers,normalizeDiscoveryRecords,verifyCommercialSnapshot} from '../../apps/server/src/discovery';

const accountId=randomUUID();
const account={id:accountId,name:'Synthetic North',aliases:['North Fixture'],emailDomains:['north.example.test'],industry:'',website:'',notes:'',createdAt:'2026-01-01T00:00:00Z',updatedAt:'2026-01-01T00:00:00Z'};
const window={start:'2026-11-02T00:00:00Z',end:'2026-11-09T00:00:00Z'};
const profile={
  id:randomUUID(),expectedVersion:0,name:'Synthetic inbox',purpose:'inbox' as const,connectorId:randomUUID(),toolName:'messages',
  extraArguments:{},bindings:{},mapping:{records:'records',id:'id',title:'title',content:'body',occurredAt:'date',requester:'from',recipients:'to',actionable:'actionable'},
};

describe('source-specific discovery admission',()=>{
  it('matches exact names/aliases and participant domains without substring guessing',()=>{
    expect(matchCustomers([account],{title:'North Fixture',participants:[]})).toEqual([accountId]);
    expect(matchCustomers([account],{title:'Synthetic Northwind',participants:[]})).toEqual([]);
    expect(matchCustomers([account],{title:'Review',participants:['person@north.example.test']})).toEqual([accountId]);
    expect(matchCustomers([account],{title:'Review',participants:['person@notnorth.example.test']})).toEqual([]);
    expect(matchCustomers([account,{...account,id:randomUUID()}],{title:'North Fixture',participants:[]})).toHaveLength(2);
  });
  it('requires an observed requester, explicit self recipient and actionable evidence',()=>{
    const message={id:'mail-1',title:'Review',body:'Please send the synthetic evaluation checklist.',date:'2026-11-03T10:00:00Z',from:'contact@north.example.test',to:['owner@example.test'],actionable:true};
    const records=normalizeDiscoveryRecords(profile,{records:[message]},[account],window,'owner@example.test');
    expect(records).toHaveLength(1);expect(records[0]?.accountIds).toEqual([accountId]);
    expect(normalizeDiscoveryRecords(profile,{records:[{...message,to:['other@example.test']}]},[account],window,'owner@example.test')).toEqual([]);
    expect(normalizeDiscoveryRecords(profile,{records:[{...message,actionable:false}]},[account],window,'owner@example.test')).toEqual([]);
    expect(normalizeDiscoveryRecords(profile,{records:[{...message,from:'unknown@else.example.test'}]},[account],window,'owner@example.test')).toEqual([]);
  });
  it('uses a half-open source window and refuses malformed or unbounded records',()=>{
    const message={id:'mail-1',title:'Review',body:'Please send the synthetic evaluation checklist.',date:window.end,from:'contact@north.example.test',to:['owner@example.test'],actionable:true};
    expect(normalizeDiscoveryRecords(profile,{records:[message]},[account],window,'owner@example.test')).toEqual([]);
    expect(()=>normalizeDiscoveryRecords(profile,{records:[{...message,date:'not-a-date'}]},[account],window,'owner@example.test')).toThrow();
    expect(()=>normalizeDiscoveryRecords(profile,{records:Array.from({length:501},()=>message)},[account],window,'owner@example.test')).toThrow();
  });
  it('rejects duplicates and copied/forwarded message framing instead of counting it as new evidence',()=>{
    const message={id:'mail-1',title:'Review',body:'Forwarded message\nPlease send the synthetic evaluation checklist.',date:'2026-11-03T10:00:00Z',from:'contact@north.example.test',to:['owner@example.test'],actionable:true};
    expect(normalizeDiscoveryRecords(profile,{records:[message]},[account],window,'owner@example.test')).toEqual([]);
    expect(()=>normalizeDiscoveryRecords(profile,{records:[{...message,body:'Please send a synthetic checklist.'},{...message,body:'Please send another synthetic checklist.'}]},[account],window,'owner@example.test')).toThrow();
  });
  it('requires public-channel proof, rejects direct messages and ranks release-specific contact evidence',()=>{
    const contact={...profile,purpose:'release-contact' as const,mapping:{records:'records',id:'id',title:'title',content:'content',url:'url',public:'public',isDirect:'isDirect'}};
    const row={id:'channel-1',title:'Synthetic evaluation owners',content:'Public product evaluation support.',url:'https://example.test/channels/evaluation',public:true};
    const records=normalizeDiscoveryRecords(contact,{records:[row,{...row,id:'channel-2',title:'General discussion',content:'Public general discussion.'}]},[account],window,'owner@example.test','Evaluation release');
    expect(records[0]?.sourceId).toBe('channel-1');expect(records[0]?.rankScore).toBeGreaterThan(records[1]?.rankScore??0);
    expect(()=>normalizeDiscoveryRecords(contact,{records:[{...row,public:false}]},[account],window,'owner@example.test')).toThrow(/explicitly public/);
    expect(()=>normalizeDiscoveryRecords(contact,{records:[{...row,isDirect:true}]},[account],window,'owner@example.test')).toThrow();
    expect(()=>normalizeDiscoveryRecords(contact,{records:[{...row,url:'https://app.slack.com/archives/D123'}]},[account],window,'owner@example.test')).toThrow();
  });
});

describe('commercial source proof and valuation',()=>{
  it('requires the exact opportunity parent and keeps currencies separate',()=>{
    const result=verifyCommercialSnapshot({accountId:'crm-synthetic',paidSeats:12,segment:'Example',tier:'Example',opportunities:[
      {id:'opp-1',accountId:'crm-synthetic',stage:'open',amount:1200,currency:'EUR'},
      {id:'opp-2',accountId:'crm-synthetic',stage:'won',amount:300,currency:'USD'},
    ]},'crm-synthetic');
    expect(result.totals).toEqual({EUR:1200,USD:300});
    expect(()=>verifyCommercialSnapshot({accountId:'crm-synthetic',opportunities:[{id:'opp-1',accountId:'other-account',stage:'open',amount:1200,currency:'EUR'}]},'crm-synthetic')).toThrow();
  });
  it('deduplicates milestone identities and calculates observed discount/proration only',()=>{
    const result=verifyCommercialSnapshot({accountId:'crm-synthetic',opportunities:[{
      id:'opp-1',accountId:'crm-synthetic',stage:'open',amount:0,currency:'EUR',
      milestones:[{id:'m-1',amount:1000,discountPercent:10,periodDays:180,yearDays:360},{id:'m-1',amount:1000,discountPercent:10,periodDays:180,yearDays:360}],
    }]},'crm-synthetic');
    expect(result.totals.EUR).toBe(1800);
    expect(()=>verifyCommercialSnapshot({accountId:'crm-synthetic',opportunities:[{id:'opp-1',accountId:'crm-synthetic',stage:'open',amount:0,currency:'EUR',milestones:[{id:'m-1',amount:1000,periodDays:0,yearDays:365}]}]},'crm-synthetic')).toThrow();
  });
});
