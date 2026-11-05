import {describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {matchCompetitors} from '../../apps/server/src/competitors';

describe('conservative source-bound competitor aliases',()=>{
  it('matches whole literal aliases and does not invent substring competitors',()=>{
    const id=randomUUID(),catalog=[{id,version:1,data:{name:'SyntheticProduct',category:'Tools',aliases:['Synthetic Alias']}}];
    const matches=matchCompetitors('We compared Synthetic Alias in the recorded evaluation.',catalog);
    expect(matches).toHaveLength(1);expect(matches[0]?.id).toBe(id);expect(matches[0]?.quote).toContain('Synthetic Alias');
    expect(matchCompetitors('SyntheticProductivity was discussed.',catalog)).toEqual([]);
  });
  it('leaves ambiguous shared aliases as separate explicit review candidates',()=>{
    const catalog=[{id:randomUUID(),version:1,data:{name:'Synthetic One',category:'Tools',aliases:['Shared Alias']}},{id:randomUUID(),version:1,data:{name:'Synthetic Two',category:'Tools',aliases:['Shared Alias']}}];
    expect(matchCompetitors('The notes mention Shared Alias.',catalog)).toHaveLength(2);
  });
});
