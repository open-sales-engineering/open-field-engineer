import {z} from 'zod';
import {useId} from 'react';
import type {CatalogRecord,Engagement} from '@ofe/contracts';
import {callTopicKey,topicDataSchema} from '@ofe/contracts/domain';

type SavedTopic=Pick<Engagement,'topic'|'topicId'|'topicVersion'>;
export function managedTopics(catalog:CatalogRecord[]){
  return catalog.filter(row=>row.kind==='topic').map(row=>({...row,data:topicDataSchema.parse(row.data)})).sort((a,b)=>a.data.position-b.data.position||a.id.localeCompare(b.id));
}
export function topicFilterOptions(catalog:CatalogRecord[],calls:SavedTopic[]){
  const options=managedTopics(catalog).map(row=>({key:`configured:${row.id}`,label:`${row.data.name}${row.data.retired?' (retired)':''}`}));
  const legacy=[...new Set(calls.filter(call=>!call.topicId&&call.topic).map(call=>call.topic!))].sort();
  return[...options,...legacy.map(topic=>({key:callTopicKey({topic}),label:`${topic} (legacy)`})),{key:'unclassified',label:'No recorded topic'}];
}
export function topicSelection(form:FormData,catalog:CatalogRecord[],current?:SavedTopic):SavedTopic{
  const selected=form.get('topicSelection');
  if(selected==='history'&&current)return{topic:current.topic,topicId:current.topicId,topicVersion:current.topicVersion};
  if(selected==='none')return{topic:'',topicId:null,topicVersion:undefined};
  const id=z.uuid().parse(selected),row=managedTopics(catalog).find(row=>row.id===id&&!row.data.retired);
  if(!row)throw new Error('The selected topic is no longer active. Reload the current topic list.');
  return{topicId:row.id,topic:row.data.name,topicVersion:row.version};
}
export function TopicPicker({catalog,current,label='Topic',disabled=false}:{catalog:CatalogRecord[];current?:SavedTopic;label?:string;disabled?:boolean}){
  const helpId=useId();
  const rows=managedTopics(catalog).filter(row=>!row.data.retired&&row.id!==current?.topicId);
  const recorded=Boolean(current?.topic||current?.topicId);
  return<div className="topic-picker"><label>{label}<select name="topicSelection" defaultValue={recorded?'history':'none'} disabled={disabled} aria-describedby={helpId}>
    {recorded&&<option value="history">Keep recorded topic: {current?.topic||'Unnamed historical topic'}</option>}
    <option value="none">No topic</option>
    {rows.map(row=><option key={row.id} value={row.id}>{row.data.name}</option>)}
  </select></label><p className="help" id={helpId}>{recorded?'The recorded label stays unchanged unless you select a different topic. ':'Choose an active workspace topic. '}<a href="/?view=settings#settings-company">Manage company call topics</a></p></div>;
}
