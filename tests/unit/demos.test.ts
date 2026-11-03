import {describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {engagementFields,isCompletedEngagement} from '@ofe/contracts';
import {demoInputSchema,normalizeCustomerName} from '@ofe/contracts/domain';
import {dateLabel} from '../../apps/web/src/lib';

describe('manual demo and draft call contracts',()=>{
  it('permits undated drafts without presenting them as completed calls',()=>{
    const call={accountId:randomUUID(),title:'Synthetic draft demo call',kind:'demo',status:'draft',date:'',notes:''};
    expect(engagementFields.safeParse(call).success).toBe(true);
    expect(engagementFields.safeParse({...call,status:'completed'}).success).toBe(false);
    expect(engagementFields.safeParse({...call,status:'scheduled'}).success).toBe(false);
    expect(isCompletedEngagement({status:'draft'})).toBe(false);
    expect(isCompletedEngagement({status:'scheduled'})).toBe(false);
    expect(isCompletedEngagement({})).toBe(true);
    expect(dateLabel('')).toBe('Not scheduled');
  });
  it('matches exact normalized customer names and accepts no environment-specific integration data',()=>{
    expect(normalizeCustomerName('  SYNTHETIC   customer ')).toBe(normalizeCustomerName('Synthetic customer'));
    const body={id:randomUUID(),expectedVersion:0,name:'Synthetic demo',environment:'Local',status:'draft',url:'',notes:'',customer:{type:'name',name:'Synthetic customer'}};
    expect(demoInputSchema.safeParse(body).success).toBe(true);
    expect(demoInputSchema.safeParse({...body,providerId:randomUUID()}).success).toBe(false);
    expect(demoInputSchema.safeParse({...body,url:'javascript:alert(1)'}).success).toBe(false);
    expect(demoInputSchema.safeParse({...body,url:'https://user:token@example.test/demo'}).success).toBe(false);
  });
});
