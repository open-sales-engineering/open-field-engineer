import {describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {normalizeCalendarEvent} from '../../apps/server/src/calendars';
import {layoutDay} from '../../apps/web/src/components/WeekGrid';
import {calendarEventSchema} from '@ofe/contracts/domain';

describe('calendar source classification and overlap layout',()=>{
  it('preserves original participants and classifies explicit all-day leave',()=>{
    const event=normalizeCalendarEvent({id:'leave-1',summary:'Out of office',eventType:'outOfOffice',start:{date:'2026-11-03'},end:{date:'2026-11-04'},attendees:[{email:'owner@example.test',self:true},{email:'peer@example.test'}]},'google','Europe/Rome');
    expect(event.dayOff).toBe(true);expect(event.selfEmail).toBe('owner@example.test');expect(event.startDate).toBe('2026-11-03');expect(event.participants).toHaveLength(2);
  });
  it('assigns independent lanes to actual overlapping visible events',()=>{
    const connectionId=randomUUID();
    const events=[['10:00','11:00'],['10:30','11:30'],['12:00','13:00']].map(([start,end],index)=>calendarEventSchema.parse({id:randomUUID(),connectionId,sourceId:`event-${index}`,title:'Synthetic calendar overlap',start:`2026-11-03T${start}:00Z`,end:`2026-11-03T${end}:00Z`,busy:true,allDay:false,status:'confirmed'}));
    const rows=layoutDay(events,{date:'2026-11-03',start:'2026-11-03T00:00:00Z',end:'2026-11-04T00:00:00Z',workday:true},'UTC');
    expect(rows.map(row=>[row.lane,row.lanes])).toEqual([[0,2],[1,2],[0,1]]);
  });
});
