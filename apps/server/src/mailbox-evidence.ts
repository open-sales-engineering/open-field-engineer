import emailAddresses from 'email-addresses';
import {convert} from 'html-to-text';
import {z} from 'zod';
import {OperationError} from './errors.js';

export interface MailEvidence{
  sourceId:string;threadId:string;sender:string;recipients:string[];subject:string;text:string;
  receivedAt:string;internetMessageId?:string;url?:string;automatic:boolean;copied:boolean;
}
export function mailAddresses(value:string){
  if(value.length>20_000)throw new OperationError('OFE_MAIL_HEADERS','The mail address header exceeds its bounded parsing budget.',413);
  const parsed=emailAddresses.parseAddressList({input:value,strict:true});
  if(!parsed)throw new OperationError('OFE_MAIL_HEADERS','The native message returned an ambiguous or malformed address header.',502);
  return z.array(z.email()).max(100).parse(parsed.flatMap(address=>address.type==='mailbox'?[address.address]:address.addresses.map(address=>address.address))).map(email=>email.toLowerCase());
}
function mailText(value:string,html=false){
  if(value.length>80_000)throw new OperationError('OFE_MAIL_TEXT','The native message exceeds the 80,000-character source budget.',413);
  const text=html?convert(value,{wordwrap:false,limits:{maxInputLength:80_000,maxDepth:50,maxChildNodes:2000,ellipsis:'[OFE_MAIL_HTML_LIMIT]'},selectors:[{selector:'script',format:'skip'},{selector:'style',format:'skip'},{selector:'img',format:'skip'}]}):value;
  if(html&&text.includes('[OFE_MAIL_HTML_LIMIT]'))throw new OperationError('OFE_MAIL_TEXT','The HTML message exceeded its bounded traversal budget. Truncated text was not admitted as evidence.',413);
  return z.string().max(25_000).parse(text.replace(/\r\n/g,'\n').trim());
}
function copied(text:string){return/(?:^-{2,}\s*forwarded message|begin forwarded message:|^forwarded message:)/im.test(text)||/^(?:\s*>|\s*-{2,}\s*original message)/i.test(text);}
export function authoredMailText(text:string){
  if(text.trimStart().startsWith('>'))return'';
  return text.split(/\n(?:\s*>|-{2,}\s*original message|On [^\n]{1,250}wrote:|From:\s[^\n]+\n(?:Sent:|Date:))/i)[0]!.trim();
}
export function actionableMail(text:string){return authoredMailText(text).length>=12&&(/\b(?:please|can you|could you|would you|will you|need your|request|help us|follow up|would like)\b/i.test(authoredMailText(text))||authoredMailText(text).includes('?'));}
function automatic(headers:Map<string,string>){return Boolean(headers.get('auto-submitted')&&headers.get('auto-submitted')?.toLowerCase()!=='no'||/^(?:bulk|list|junk)$/i.test(headers.get('precedence')??''));}
export function googleMailEvidence(input:unknown):MailEvidence{
  const row=z.object({id:z.string().min(1).max(500),threadId:z.string().min(1).max(500),internalDate:z.string().regex(/^[0-9]{1,16}$/),payload:z.record(z.string(),z.unknown())}).parse(input);
  const raw=z.array(z.object({name:z.string().max(200),value:z.string().max(20_000)})).max(200).parse(row.payload.headers);
  for(const name of['from','to','subject','message-id'])if(raw.filter(header=>header.name.toLowerCase()===name).length>1)throw new OperationError('OFE_MAIL_HEADERS','Duplicate native identity/content headers are ambiguous and cannot ground a request.',502);
  const headers=new Map(raw.map(header=>[header.name.toLowerCase(),header.value]));
  const from=mailAddresses(headers.get('from')??'');if(from.length!==1)throw new OperationError('OFE_MAIL_SENDER','The message must have one observed original sender.',502);
  const recipients=[...mailAddresses(headers.get('to')??''),...headers.has('cc')?mailAddresses(headers.get('cc')!):[]];
  const plain:string[]=[],html:string[]=[];let visited=0;
  const walk=(input:unknown,depth:number)=>{
    if(depth>8||++visited>100)throw new OperationError('OFE_MAIL_PARTS','The MIME message exceeds eight levels or 100 parts.',413);
    const part=z.object({mimeType:z.string(),body:z.object({data:z.string().max(110_000).optional()}).optional(),parts:z.array(z.unknown()).max(100).optional()}).parse(input);
    if(part.body?.data&&['text/plain','text/html'].includes(part.mimeType)){
      if(!/^[A-Za-z0-9_-]*={0,2}$/.test(part.body.data))throw new OperationError('OFE_MAIL_ENCODING','The native MIME text is not valid base64url.',502);
      const text=new TextDecoder('utf-8',{fatal:true}).decode(Buffer.from(part.body.data,'base64url'));
      (part.mimeType==='text/plain'?plain:html).push(text);
    }
    for(const child of part.parts??[])walk(child,depth+1);
  };walk(row.payload,0);
  const text=mailText((plain.length?plain:html).join('\n'),!plain.length);
  const date=new Date(Number(row.internalDate));if(!Number.isFinite(date.getTime()))throw new OperationError('OFE_MAIL_DATE','The native message has an invalid received timestamp.',502);
  return{sourceId:row.id,threadId:row.threadId,sender:from[0]!,recipients,subject:z.string().max(500).parse(headers.get('subject')??''),text,receivedAt:date.toISOString(),internetMessageId:headers.get('message-id'),automatic:automatic(headers),copied:copied(text)};
}
export function outlookMailEvidence(input:unknown):MailEvidence{
  const address=z.object({emailAddress:z.object({address:z.email()})});
  const row=z.object({id:z.string().min(1).max(500),conversationId:z.string().min(1).max(500),from:address,toRecipients:z.array(address).max(100),ccRecipients:z.array(address).max(100).default([]),subject:z.string().max(500),receivedDateTime:z.iso.datetime({offset:true}),body:z.object({contentType:z.enum(['text','html']),content:z.string().max(80_000)}),webLink:z.url().optional(),internetMessageId:z.string().max(1000).optional(),internetMessageHeaders:z.array(z.object({name:z.string(),value:z.string()})).max(200).default([])}).parse(input);
  const text=mailText(row.body.content,row.body.contentType==='html'),headers=new Map(row.internetMessageHeaders.map(header=>[header.name.toLowerCase(),header.value]));
  return{sourceId:row.id,threadId:row.conversationId,sender:row.from.emailAddress.address.toLowerCase(),recipients:[...row.toRecipients,...row.ccRecipients].map(recipient=>recipient.emailAddress.address.toLowerCase()),subject:row.subject,text,receivedAt:new Date(row.receivedDateTime).toISOString(),internetMessageId:row.internetMessageId,url:row.webLink,automatic:automatic(headers),copied:copied(text)};
}
