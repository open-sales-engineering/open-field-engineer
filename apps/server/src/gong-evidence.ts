import {z} from 'zod';
import {Temporal} from '@js-temporal/polyfill';
import type {Account,Engagement} from '@ofe/contracts';
import {gongIdSchema,type gongSettingsSchema} from '@ofe/contracts/domain';
import {OperationError} from './errors.js';

export const gongUserSchema=z.object({id:gongIdSchema,emailAddress:z.email(),trustedEmailAddress:z.email(),active:z.boolean(),emailAliases:z.array(z.email()).max(100).default([])});
export const gongCallSchema=z.object({
  metaData:z.object({id:gongIdSchema,url:z.url(),title:z.string().max(500),started:z.iso.datetime({offset:true}),scheduled:z.iso.datetime({offset:true}).optional(),duration:z.number().int().positive().max(86400),primaryUserId:gongIdSchema,workspaceId:gongIdSchema,scope:z.enum(['Internal','External','Unknown']),isPrivate:z.boolean(),meetingUrl:z.url().optional(),calendarEventId:z.string().max(1000).optional()}),
  context:z.array(z.object({system:z.enum(['Salesforce','HubSpot','MicrosoftDynamic','Generic']),objects:z.array(z.object({objectType:z.enum(['Account','Opportunity']),objectId:z.string().min(1).max(200),timing:z.enum(['Now','TimeOfCall']).optional()})).max(100)})).max(20),
  parties:z.array(z.object({id:gongIdSchema,emailAddress:z.email().optional(),userId:gongIdSchema.optional(),speakerId:z.string().min(1).max(200).optional(),affiliation:z.enum(['Internal','External','Unknown']),methods:z.array(z.enum(['Invitee','Attendee'])).max(2).optional()})).min(1).max(100),
});
export function qualifiedGongAccount(account:Account){
  if(!account.crm?.verifiedAt||!account.crm.accountId||!account.emailDomains?.length||account.commercial?.accountId!==account.crm.accountId||!Object.values(account.commercial.totals).some(amount=>amount>0))throw new OperationError('OFE_GONG_COMMERCIAL','Native call acquisition requires the current verified CRM account, saved customer domains and an observed positive linked commercial snapshot. Company AnnualRevenue or model estimates are not qualification.',409);
  return{crmId:account.crm.accountId,commercialVerifiedAt:account.commercial.verifiedAt};
}
function sameMeeting(first:string,second:string){
  const left=new URL(first),right=new URL(second);
  for(const url of[left,right]){url.hash='';url.searchParams.sort();}
  return left.toString()===right.toString();
}
export function qualifyGongCall(input:unknown,settings:z.infer<typeof gongSettingsSchema>,user:z.infer<typeof gongUserSchema>,account:Account,call?:Engagement,explicitRemote=false){
  if(!user.active||user.id!==settings.userId)throw new OperationError('OFE_GONG_IDENTITY','The selected native Gong user is inactive or its exact identity changed.',409);
  const native=gongCallSchema.parse(input),qualified=qualifiedGongAccount(account),meta=native.metaData;
  if(Date.parse(meta.started)+meta.duration*1000>Date.now()+60_000)throw new OperationError('OFE_GONG_RECORDING_TIME','The native recording is not an observed completed past call.',409);
  const url=new URL(meta.url);
  if(url.protocol!=='https:'||url.username||url.password||url.port||!['gong.io','app.gong.io'].includes(url.hostname)&&!url.hostname.endsWith('.app.gong.io')||!['/call','/call/'].includes(url.pathname)||url.searchParams.get('id')!==meta.id)throw new OperationError('OFE_GONG_CALL_ID','The native call URL did not prove its exact Gong identity.',502);
  if(meta.workspaceId!==settings.workspaceId||meta.scope!=='External'||meta.isPrivate!==false)throw new OperationError('OFE_GONG_PRIVATE','Only observed non-private external calls in the explicitly selected native workspace are eligible.',403);
  if(settings.hostedOnly&&meta.primaryUserId!==user.id)throw new OperationError('OFE_GONG_HOST','This source is restricted to calls hosted by the observed current user.',409);
  const accountIds=[...new Set(native.context.filter(context=>context.system===settings.crmSystem).flatMap(context=>context.objects.filter(object=>object.objectType==='Account').map(object=>object.objectId)))];
  if(accountIds.length!==1||accountIds[0]!==qualified.crmId)throw new OperationError('OFE_GONG_ACCOUNT','Native CRM context must prove exactly this pinned commercial account; no Opportunity/name/participant inference substitutes for it.',409);
  const selfEmails=[user.emailAddress,user.trustedEmailAddress,...user.emailAliases].map(email=>email.toLowerCase()),attended=(party:typeof native.parties[number])=>party.methods?.includes('Attendee')||Boolean(party.speakerId);
  const own=native.parties.filter(party=>party.userId===user.id&&party.affiliation==='Internal'&&(!party.emailAddress||selfEmails.includes(party.emailAddress.toLowerCase()))&&attended(party));
  const external=native.parties.filter(party=>party.affiliation==='External'&&party.emailAddress&&account.emailDomains!.some(domain=>domain.toLowerCase()===party.emailAddress!.split('@')[1]!.toLowerCase())&&attended(party));
  if(!own.length||!external.length)throw new OperationError('OFE_GONG_PARTICIPANT','Observed actual self/customer attendance or spoken-party evidence is required. Invitees, names and email guesses do not qualify.',409);
  if(call){
    if(call.accountId!==account.id||!call.date||Temporal.Instant.from(meta.started).toZonedDateTimeISO(call.calendarSource?.timezone??settings.timezone).toPlainDate().toString()!==call.date)throw new OperationError('OFE_GONG_MEETING','Native recording date/customer does not match the saved call.',409);
    const identity=Boolean(call.meetingUrl&&meta.meetingUrl&&sameMeeting(call.meetingUrl,meta.meetingUrl)||call.calendarSource&&meta.calendarEventId===call.calendarSource.meetingIdentity);
    if(call.meetingUrl&&!identity||!explicitRemote&&!identity)throw new OperationError('OFE_GONG_MEETING','Automatic acquisition needs exact observed meeting URL/calendar identity, not a title or same-day guess.',409);
    if(call.calendarSource&&Math.abs(Date.parse(meta.started)-Date.parse(call.calendarSource.start))>15*60_000)throw new OperationError('OFE_GONG_MEETING','The native recording is outside the saved meeting start window.',409);
  }
  const speakers=native.parties.filter(party=>party.speakerId).map(party=>party.speakerId!);
  if(new Set(speakers).size!==speakers.length||new Set(native.parties.map(party=>party.id)).size!==native.parties.length)throw new OperationError('OFE_GONG_SPEAKER','Native participant/speaker identities were ambiguous. No identity was guessed.',502);
  return{native,customerEmails:[...new Set(external.map(party=>party.emailAddress!.toLowerCase()))],...qualified};
}
export function gongTranscript(input:unknown,call:z.infer<typeof gongCallSchema>){
  const result=z.object({callId:gongIdSchema,transcript:z.array(z.object({speakerId:z.string().min(1).max(200),sentences:z.array(z.object({start:z.number().int().nonnegative(),end:z.number().int().positive(),text:z.string().min(1).max(40_000).refine(text=>text.isWellFormed()&&!text.includes('\0'),'Native transcript text contains invalid Unicode.')})).min(1).max(10_000)})).min(1).max(5000)}).parse(input);
  if(result.callId!==call.metaData.id)throw new OperationError('OFE_GONG_TRANSCRIPT_ID','The transcript belongs to a different native call.',502);
  const parties=new Map(call.parties.filter(party=>party.speakerId).map(party=>[party.speakerId!,party])),unknown=new Set<string>(),lines:string[]=[];let size=0;
  for(const block of result.transcript){
    const party=parties.get(block.speakerId);if(!party)unknown.add(block.speakerId);
    for(const sentence of block.sentences){
      if(sentence.end<=sentence.start||sentence.end>call.metaData.duration*1000+5000)throw new OperationError('OFE_GONG_TRANSCRIPT_TIME','A native transcript sentence has an invalid recorded-call time range.',502);
      const line=`[${sentence.start}-${sentence.end} ms] ${party?.emailAddress??`Unattributed native speaker ${block.speakerId}`}: ${sentence.text}`;
      size+=line.length+1;if(size>250_000)throw new OperationError('OFE_GONG_TRANSCRIPT_SIZE','The full native transcript exceeds 250,000 characters. Nothing was silently truncated.',413);
      lines.push(line);
    }
  }
  return{content:lines.join('\n'),unknownSpeakers:[...unknown]};
}
