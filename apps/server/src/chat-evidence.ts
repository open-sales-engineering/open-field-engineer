import {z} from 'zod';
import {convert} from 'html-to-text';
import {OperationError} from './errors.js';
import {authoredMailText,actionableMail} from './mailbox-evidence.js';

const slackId=z.string().regex(/^[UW][A-Z0-9]{4,32}$/);
const stamp=z.string().regex(/^[0-9]{10,12}\.[0-9]{6}$/);
const safeText=z.string().max(80_000).refine(value=>value.isWellFormed()&&![...value].some(character=>{const code=character.charCodeAt(0);return code<32&&![9,10,13].includes(code);}),'Native message text contains malformed Unicode or unsupported control characters.');
const marker=(id:string)=>`\u001f${id}\u001f`;
const rendered=(value:string)=>value.split('\u001f').map((part,index)=>index%2?`@${part}`:part).join('');
const decode=(value:string)=>value.replace(/&(amp|lt|gt);/g,(_,name:string)=>({amp:'&',lt:'<',gt:'>'})[name]??'');
export function authoredChatText(value:string){
  if(/^\s*(?:forwarded message|begin forwarded|[- ]{2,}forwarded)/i.test(value))return'';
  return authoredMailText(value.split(/\n(?:[- ]{2,}\s*forwarded message|begin forwarded message:)/i)[0]!).trim();
}
export const actionableChat=actionableMail;
export interface ChatEvidence{
  messageId:string;threadId:string;senderId:string;occurredAt:string;text:string;mentionsSelf:boolean;automatic:boolean;url?:string;
}
export function slackChatEvidence(input:unknown,selfId:string):ChatEvidence{
  const row=z.object({type:z.literal('message'),user:slackId.optional(),ts:stamp,thread_ts:stamp.optional(),text:safeText.default(''),subtype:z.string().optional(),bot_id:z.string().optional(),app_id:z.string().optional(),blocks:z.array(z.unknown()).max(100).optional()}).parse(input);
  const automatic=Boolean(row.bot_id||row.app_id||!row.user||row.subtype&&row.subtype!=='file_share');
  let value=row.text.replace(/&gt;/g,'>'),native=false;
  const blocks=(row.blocks??[]).filter(block=>block!==null&&typeof block==='object'&&Reflect.get(block,'type')==='rich_text');
  if(blocks.length){
    native=true;let visited=0,total=0;
    const append=(value:string)=>{total+=value.length;if(total>80_000)throw new OperationError('OFE_CHAT_BUDGET','Slack authored rich text exceeds its aggregate source budget.',413);return value;};
    const walk=(input:unknown,depth:number):string=>{
      if(depth>12||++visited>1000)throw new OperationError('OFE_CHAT_BUDGET','Slack rich text exceeds twelve levels or 1,000 nodes. No truncated evidence was admitted.',413);
      const node=z.object({type:z.string(),elements:z.array(z.unknown()).max(500).optional(),text:safeText.optional(),user_id:slackId.optional(),url:z.string().max(4000).optional()}).parse(input);
      if(['rich_text_quote','rich_text_preformatted'].includes(node.type))return'';
      if(node.type==='text')return append(node.text??'');
      if(node.type==='user'){if(!node.user_id)throw new OperationError('OFE_CHAT_MENTION','A native Slack mention omitted its user identity.',502);return append(marker(node.user_id));}
      if(node.type==='link')return append(node.text??node.url??'');
      if(['emoji','broadcast','usergroup','channel','date'].includes(node.type))return'';
      if(!['rich_text','rich_text_section','rich_text_list'].includes(node.type))throw new OperationError('OFE_CHAT_FORMAT','Unsupported Slack rich-text nodes cannot be used as original message evidence.',502);
      return(node.elements??[]).map(child=>walk(child,depth+1)).join(node.type==='rich_text_section'?'':'\n');
    };
    value=blocks.map(block=>walk(block,0)).join('\n');
  }
  const authored=authoredChatText(value),mentionsSelf=native?authored.includes(marker(selfId)):authored.includes(`<@${selfId}>`);
  const text=z.string().max(25_000).parse(native?rendered(authored):decode(authored).replace(/<mailto:([^>|]+)(?:\|[^>]+)?>/g,'$1').replace(/<@([UW][A-Z0-9]+)>/g,'@$1'));
  const date=new Date(Number(row.ts)*1000);if(!Number.isFinite(date.getTime()))throw new OperationError('OFE_CHAT_DATE','The native Slack timestamp is invalid.',502);
  return{messageId:row.ts,threadId:row.thread_ts??row.ts,senderId:row.user??'',occurredAt:date.toISOString(),text,mentionsSelf,automatic};
}
export function teamsChatEvidence(input:unknown,selfId:string):ChatEvidence{
  const row=z.object({
    id:z.string().min(1).max(500),createdDateTime:z.iso.datetime({offset:true}),deletedDateTime:z.string().nullable().optional(),messageType:z.string(),
    from:z.object({user:z.object({id:z.string().min(1).max(500)}).optional(),application:z.unknown().optional()}).nullable(),
    body:z.object({contentType:z.enum(['text','html']),content:safeText}),
    mentions:z.array(z.object({id:z.number().int().nonnegative(),mentioned:z.object({user:z.object({id:z.string().min(1).max(500)}).optional()})})).max(100).default([]),
    webUrl:z.url().optional(),replyToId:z.string().max(500).nullable().optional(),
  }).parse(input);
  if(new Set(row.mentions.map(mention=>mention.id)).size!==row.mentions.length)throw new OperationError('OFE_CHAT_MENTION','Native Teams mention identities were ambiguous.',502);
  const selfMentions=new Set(row.mentions.filter(mention=>mention.mentioned.user?.id.toLowerCase()===selfId.toLowerCase()).map(mention=>String(mention.id)));
  let value=row.body.content;
  if(row.body.contentType==='html'){
    value=convert(value,{
      wordwrap:false,limits:{maxInputLength:80_000,maxDepth:50,maxChildNodes:2000,ellipsis:'[OFE_CHAT_HTML_LIMIT]'},
      selectors:[{selector:'script',format:'skip'},{selector:'style',format:'skip'},{selector:'img',format:'skip'},{selector:'blockquote',format:'skip'},{selector:'quote',format:'skip'},{selector:'attachment',format:'skip'},{selector:'pre',format:'skip'},{selector:'code',format:'skip'},{selector:'at',format:'nativeMention'}],
      formatters:{nativeMention:(element,walk,builder)=>{if(element.attribs?.id&&selfMentions.has(element.attribs.id))builder.addInline(marker(selfId));else walk(element.children??[],builder);}},
    });
    if(value.includes('[OFE_CHAT_HTML_LIMIT]'))throw new OperationError('OFE_CHAT_BUDGET','The native Teams HTML exceeded bounded parsing limits. No truncated source was admitted.',413);
  }
  const authored=authoredChatText(value),text=z.string().max(25_000).parse(rendered(authored)),mentionsSelf=authored.includes(marker(selfId));
  return{messageId:row.id,threadId:row.replyToId??row.id,senderId:row.from?.user?.id??'',occurredAt:new Date(row.createdDateTime).toISOString(),text,mentionsSelf,automatic:row.messageType!=='message'||Boolean(row.deletedDateTime)||Boolean(row.from?.application)||!row.from?.user,url:row.webUrl};
}
