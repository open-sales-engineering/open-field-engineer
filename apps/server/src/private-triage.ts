import {z} from 'zod';
import {authoredMailText} from './mailbox-evidence.js';
import {authoredChatText} from './chat-evidence.js';

const sourceSchema=z.object({sender:z.email(),title:z.string().max(1000),text:z.string().max(25_000),occurredAt:z.iso.datetime({offset:true}),label:z.string().max(500),url:z.url().optional()});
function excerpt(value:string){
  let text='';for(const character of value){if(text.length+character.length>1000)break;text+=character;}
  return{text,truncated:text.length<value.length};
}
export function privateTriage(input:unknown){
  const records=z.array(sourceSchema).max(100).parse(input).sort((a,b)=>Date.parse(b.occurredAt)-Date.parse(a.occurredAt)),seen=new Map<string,{sender:string;title:string;occurredAt:string;excerpt:string;truncated:boolean;observations:number;sources:{label:string;url?:string}[]}>();
  for(const record of records){
    const authored=authoredChatText(authoredMailText(record.text));if(authored.length<12)continue;
    const key=`${record.sender.toLowerCase()}:${authored.normalize('NFC').replace(/\s+/g,' ').trim().toLowerCase()}`,previous=seen.get(key),source={label:record.label,url:record.url};
    if(previous){previous.observations++;if(!previous.sources.some(item=>item.label===source.label&&item.url===source.url))previous.sources.push(source);continue;}
    const bounded=excerpt(authored);seen.set(key,{sender:record.sender,title:record.title,occurredAt:record.occurredAt,excerpt:bounded.text,truncated:bounded.truncated,observations:1,sources:[source]});
  }
  return[...seen.values()].slice(0,15);
}
