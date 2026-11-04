import {describe,expect,it} from 'vitest';
import {privateTriage} from '../../apps/server/src/private-triage';

describe('bounded owner-private cross-source triage',()=>{
  const text='Could you review the synthetic evaluation plan?';
  const record=(index:number)=>({sender:'requester@customer.example.test',title:`Synthetic item ${index}`,text:`${text} Source ${index}.`,occurredAt:new Date(Date.UTC(2026,10,3,12,index)).toISOString(),label:'Native synthetic source'});
  it('groups equivalent authored copies across sources and ignores quote-only material',()=>{
    const values=privateTriage([{...record(1),text,label:'Native mailbox'},{...record(2),text:`${text}\n> Old quoted content.`,label:'Native chat'},...['> Old copied request only.','Forwarded message: Please send copied source data.'].map((value,index)=>({...record(index+3),text:value}))]);
    expect(values).toHaveLength(1);expect(values[0]?.sources).toHaveLength(2);expect(values[0]?.excerpt).toBe(text);expect(values[0]?.title).toBe('Synthetic item 2');
  });
  it('enforces actual output limits and preserves Unicode boundaries',()=>{
    const values=privateTriage(Array.from({length:30},(_,index)=>({...record(index),text:`${index}: ${'😀'.repeat(700)}`})));
    expect(values).toHaveLength(15);expect(values.every(value=>value.excerpt.length<=1000&&value.excerpt.isWellFormed()&&value.truncated)).toBe(true);
    expect(()=>privateTriage(Array.from({length:101},(_,index)=>record(index)))).toThrow();
  });
});
