import type {DragEvent} from 'react';
import {z} from 'zod';
import {calendarWeekSchema,calendarEventSchema} from '@ofe/contracts/domain';

type Event=z.infer<typeof calendarEventSchema>;
type Week=z.infer<typeof calendarWeekSchema>;
export function layoutDay(events:Event[],day:Week['days'][number],timezone:string){
  const time=(instant:string)=>{const parts=new Intl.DateTimeFormat('en-GB',{timeZone:timezone,hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(instant));return Number(parts.find(part=>part.type==='hour')?.value)*60+Number(parts.find(part=>part.type==='minute')?.value);};
  const rows=events.filter(event=>!event.allDay&&!event.localDeleted&&Date.parse(event.start)<Date.parse(day.end)&&Date.parse(event.end)>Date.parse(day.start))
    .map(event=>({event,start:Date.parse(event.start)<=Date.parse(day.start)?0:time(event.start),end:Date.parse(event.end)>=Date.parse(day.end)?1440:time(event.end),lane:0,lanes:1}))
    .map(row=>({...row,end:Math.max(row.end,row.start+15)})).toSorted((a,b)=>a.start-b.start||a.end-b.end);
  let active:typeof rows=[];let group:typeof rows=[];let maxLanes=1;
  const finish=()=>{for(const row of group)row.lanes=maxLanes;group=[];maxLanes=1;};
  for(const row of rows){
    active=active.filter(other=>other.end>row.start);if(!active.length)finish();
    while(active.some(other=>other.lane===row.lane))row.lane++;
    maxLanes=Math.max(maxLanes,row.lane+1);active.push(row);group.push(row);
  }
  finish();return rows;
}
export function WeekGrid({week,busy,onEdit,onMove}:{week:Week;busy:boolean;onEdit(event:Event):void;onMove(event:Event,date:string,time:string):void}){
  function drop(event:DragEvent<HTMLDivElement>,day:Week['days'][number]){
    event.preventDefault();const source=week.events.find(row=>row.id===event.dataTransfer.getData('application/ofe-event'));
    if(!source||busy)return;
    const bounds=event.currentTarget.getBoundingClientRect();const minute=Math.max(0,Math.min(1425,Math.round((event.clientY-bounds.top)/bounds.height*1440/15)*15));
    onMove(source,day.date,`${String(Math.floor(minute/60)).padStart(2,'0')}:${String(minute%60).padStart(2,'0')}`);
  }
  return <section className="panel"><div className="panel-heading"><h3>Interactive week grid</h3><p className="help">Drag changes local placement only. Click any event to edit with the keyboard. Provider calendars are unchanged.</p></div><div className="calendar-grid">
    <div className="calendar-hours" aria-hidden="true">{Array.from({length:24},(_,hour)=><span key={hour}>{String(hour).padStart(2,'0')}:00</span>)}</div>
    {week.days.map(day=><section className={`calendar-day${day.workday?'':' calendar-day-off'}`} key={day.date} aria-label={`Calendar day ${day.date}`}><h4>{day.date}<small>{day.workday?'Workday':'Day off / weekend'}</small></h4><div className="calendar-all-day">{week.events.filter(event=>event.allDay&&!event.localDeleted&&Date.parse(event.start)<Date.parse(day.end)&&Date.parse(event.end)>Date.parse(day.start)).map(event=><button type="button" key={event.id} onClick={()=>onEdit(event)} disabled={busy}>{event.title}</button>)}</div>
      <div className="calendar-day-events" onDragOver={event=>event.preventDefault()} onDrop={event=>drop(event,day)}>
        {layoutDay(week.events,day,week.timezone).map(row=><button className="calendar-grid-event" type="button" key={row.event.id} draggable={!busy} disabled={busy} onDragStart={event=>event.dataTransfer.setData('application/ofe-event',row.event.id)} onClick={()=>onEdit(row.event)}
          style={{top:`${row.start/1440*100}%`,height:`${Math.max(24,row.end-row.start)/1440*100}%`,left:`${row.lane/row.lanes*100}%`,width:`${100/row.lanes}%`}}
          aria-label={`${row.event.title}, ${row.event.start} to ${row.event.end}, local calendar edit`}
        ><strong>{row.event.title}</strong><small>{row.event.correctionVersion?'Local correction':'Source event'}</small></button>)}
      </div>
    </section>)}
  </div></section>;
}
