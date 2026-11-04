import {describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {commercialObservationSchema} from '@ofe/contracts/domain';
import {compareCommercialObservations} from '../../apps/server/src/commercial-history';

describe('observed native commercial endpoints, not inferred/backdated revenue',()=>{
  const sourceId=randomUUID(),sourceGeneration=randomUUID(),accountId=randomUUID();
  function observation(at:string,totals:Record<string,number>){
    return commercialObservationSchema.parse({id:randomUUID(),sourceId,sourceGeneration,sourceVersion:1,sourceLabel:'Synthetic source',observedAt:at,metric:'observed-linked-opportunity-value',sourceIdentityHash:'a'.repeat(64),actor:{id:'005000000000001',organizationId:'00D000000000001',email:'synthetic@example.test'},accounts:[{accountId,name:'Synthetic account',crmAccountId:'001000000000001',totals,observedCurrencies:Object.keys(totals),opportunityCount:1,sourceHash:'b'.repeat(64)}],coverage:'Actual observed native values only.'});
  }
  it('ranks exact numeric changes without currency conversion or revenue relabeling',()=>{
    const result=compareCommercialObservations(observation('2026-02-01T10:00:00Z',{EUR:1500,USD:400}),observation('2026-02-05T10:00:00Z',{EUR:2000,USD:300}));
    expect(result.changes.map(change=>[change.currency,change.delta])).toEqual([['EUR',500],['USD',-100]]);expect(result.changes[0]?.metric).toContain('not ARR');expect(result.coverage).toContain('not a backdated warehouse snapshot');
  });
  it('keeps absent currencies unknown while preserving positively observed zero',()=>{
    const before=observation('2026-02-01T10:00:00Z',{EUR:1500}),unknown=compareCommercialObservations(before,observation('2026-02-05T10:00:00Z',{}));
    expect(unknown.changes).toEqual([]);expect(unknown.unknown[0]).toContain('no zero');expect(compareCommercialObservations(before,observation('2026-02-05T10:00:00Z',{EUR:0})).changes[0]?.delta).toBe(-1500);
  });
  it('refuses another source generation/actor or a reversed observation window',()=>{
    const before=observation('2026-02-01T10:00:00Z',{EUR:1500}),after=observation('2026-02-05T10:00:00Z',{EUR:2000});
    expect(()=>compareCommercialObservations(before,{...after,sourceGeneration:randomUUID()})).toThrow('same original native source');expect(()=>compareCommercialObservations(before,{...after,actor:{...after.actor,id:'005000000000002'}})).toThrow();expect(()=>compareCommercialObservations(after,before)).toThrow();
  });
});
