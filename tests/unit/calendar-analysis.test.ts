import {describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {calendarWeekSchema} from '@ofe/contracts/domain';
import {analysisWeek,summarizeWeek} from '../../apps/server/src/calendar-analysis';

describe('scoped native week analysis math',()=>{
  it('clips busy time/conflicts to the exact week and does not double-count overlap minutes',()=>{
    const connectionId=randomUUID(),event=(sourceId:string,start:string,end:string,meetingIdentity?:string)=>({id:randomUUID(),connectionId,sourceId,title:sourceId,start,end,allDay:false,busy:true,status:'confirmed',meetingIdentity});
    const result=summarizeWeek(calendarWeekSchema.parse({start:'2031-03-24',timezone:'UTC',suggestions:[],events:[
      event('Crossing prior week','2031-03-23T23:30:00Z','2031-03-24T00:30:00Z'),
      event('Overlapping meeting','2031-03-24T00:10:00Z','2031-03-24T00:50:00Z','synthetic-shared-identity'),
      event('Duplicate native meeting record','2031-03-24T00:10:00Z','2031-03-24T00:50:00Z','synthetic-shared-identity'),
    ]}));
    expect(result.busyMinutes).toBe(50);expect(result.conflicts).toHaveLength(1);expect(result.conflicts[0]?.start).toBe('2031-03-24T00:10:00.000Z');
  });
  it('rejects invalid timezone and non-Monday analysis scopes',()=>{
    expect(()=>analysisWeek({timezone:'Not/AZone',mode:'next-week',dueWeekday:5,dueHour:15})).toThrow(/timezone/);
    expect(()=>analysisWeek({timezone:'UTC',mode:'selected-week',start:'2031-03-25',dueWeekday:5,dueHour:15})).toThrow(/Monday/);
  });
});
