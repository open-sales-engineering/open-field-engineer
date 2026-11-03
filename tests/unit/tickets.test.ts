import {describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {ticketSourceProfileSchema} from '@ofe/contracts/domain';
import {ticketArguments,readTickets} from '../../apps/server/src/tickets';

const profile=()=>ticketSourceProfileSchema.parse({
  connectorId:randomUUID(),toolName:'fixture_read',organizationId:'4242',
  zendeskUrl:'https://support.example.test',lookupParameter:'organization_id',lookupMode:'number',
  extraArguments:{page:1},
  mapping:{recordsPath:'tickets',idPath:'id',organizationIdPath:'organization_id',subjectPath:'subject',statusPath:'status',priorityPath:'priority',assigneePath:'assignee_id',updatedAtPath:'updated_at'},
});
const row={id:71,organization_id:4242,subject:'Synthetic deployment question',status:'open',priority:'high',assignee_id:9,updated_at:'2026-11-01T10:00:00Z'};

describe('customer-bound Zendesk ticket evidence',()=>{
  it('derives organization arguments from the saved source and prevents overrides',()=>{
    const source=profile();source.extraArguments.organization_id=9999;
    expect(ticketArguments(source)).toEqual({page:1,organization_id:4242});
    expect(ticketArguments({...source,lookupMode:'text'}).organization_id).toBe('4242');
    expect(ticketArguments({...source,lookupMode:'search',organizationName:'Synthetic Support',lookupParameter:'query'}).query).toBe('type:ticket organization:"Synthetic Support"');
  });
  it('maps observed structured fields without a model and creates an agent ticket link',()=>{
    const tickets=readTickets(profile(),JSON.stringify({tickets:[row]}));
    expect(tickets).toEqual([{id:'71',organizationId:'4242',subject:row.subject,status:'open',priority:'high',assignee:'9',updatedAt:row.updated_at,url:'https://support.example.test/agent/tickets/71'}]);
  });
  it('accepts a genuinely empty result and optional unset fields',()=>{
    expect(readTickets(profile(),'{"tickets":[]}')).toEqual([]);
    expect(readTickets(profile(),JSON.stringify({tickets:[{...row,priority:null,assignee_id:null,updated_at:null}]}))[0]).toMatchObject({priority:null,assignee:null,updatedAt:null});
  });
  it.each([
    JSON.stringify({tickets:[{...row,organization_id:9999}]}),
    JSON.stringify({tickets:[{...row,organization_id:null}]}),
    JSON.stringify({tickets:[{...row,id:Number.MAX_SAFE_INTEGER+1}]}),
    JSON.stringify({tickets:[{...row,status:undefined}]}),
    JSON.stringify({tickets:[row,row]}),
    JSON.stringify({records:[row]}),
    'A plausible but unstructured ticket summary.',
  ])('rejects wrong-customer, ambiguous, missing or unstructured evidence',output=>{
    expect(()=>readTickets(profile(),output)).toThrow();
  });
  it('rejects oversized result pages instead of silently truncating tickets',()=>{
    expect(()=>readTickets(profile(),JSON.stringify({tickets:Array.from({length:501},(_,index)=>({...row,id:index+1}))}))).toThrow(/500/);
  });
  it('validates mappings, credential-free HTTPS links and bounded lookup identities',()=>{
    expect(ticketSourceProfileSchema.safeParse({...profile(),zendeskUrl:'not-a-url'}).success).toBe(false);
    expect(()=>ticketSourceProfileSchema.parse({...profile(),mapping:{...profile().mapping,idPath:'__proto__.id'}})).toThrow();
    expect(()=>ticketSourceProfileSchema.parse({...profile(),zendeskUrl:'https://secret:token@support.example.test'})).toThrow();
    expect(()=>ticketSourceProfileSchema.parse({...profile(),zendeskUrl:'http://support.example.test'})).toThrow();
    expect(()=>ticketArguments({...profile(),organizationId:'99999999999999999999'})).toThrow(/text/);
    expect(()=>ticketSourceProfileSchema.parse({...profile(),lookupMode:'search',organizationName:'Synthetic" organization:*'})).toThrow();
  });
});
