import {describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {accountSchema,engagementSchema} from '@ofe/contracts';
import {gongSettingsSchema} from '@ofe/contracts/domain';
import {qualifyGongCall,gongTranscript,qualifiedGongAccount,gongUserSchema} from '../../apps/server/src/gong-evidence';

describe('native recorded-call account/participant qualification',()=>{
  const settings=gongSettingsSchema.parse({userId:'101',workspaceId:'201',crmSystem:'Salesforce',timezone:'UTC'});
  const self=gongUserSchema.parse({id:'101',emailAddress:'owner@example.test',trustedEmailAddress:'owner@example.test',active:true});
  const account=accountSchema.parse({id:randomUUID(),name:'Synthetic recorded customer',industry:'',website:'',notes:'',emailDomains:['customer.example.test'],crm:{connectorId:randomUUID(),accountId:'001000000000001',verifiedAt:'2026-03-10T00:00:00Z'},commercial:{accountId:'001000000000001',opportunities:[{id:'006000000000001',accountId:'001000000000001',amount:1000,currency:'EUR',stage:'open'}],totals:{EUR:1000},verifiedAt:'2026-03-10T00:00:00Z',sourceHash:'synthetic-observed-commercial-proof'},createdAt:'2026-03-10T00:00:00Z',updatedAt:'2026-03-10T00:00:00Z'});
  const call=engagementSchema.parse({id:randomUUID(),accountId:account.id,title:'Synthetic recorded meeting',kind:'evaluation',date:'2026-03-10',notes:'',meetingUrl:'https://meet.example.test/synthetic-one',createdAt:'2026-03-10T00:00:00Z',updatedAt:'2026-03-10T00:00:00Z'});
  const native=()=>({metaData:{id:'301',url:'https://app.gong.io/call?id=301',title:call.title,started:'2026-03-10T10:00:00Z',duration:1800,primaryUserId:'101',workspaceId:'201',scope:'External',isPrivate:false,meetingUrl:call.meetingUrl},context:[{system:'Salesforce',objects:[{objectType:'Account',objectId:account.crm!.accountId}]}],parties:[{id:'401',userId:'101',emailAddress:'owner@example.test',speakerId:'501',affiliation:'Internal',methods:['Attendee']},{id:'402',emailAddress:'requester@customer.example.test',speakerId:'502',affiliation:'External',methods:['Attendee']}]});
  it('requires observed commercial account proof and actual native participants, never company AnnualRevenue',()=>{
    expect(qualifyGongCall(native(),settings,self,account,call).customerEmails).toEqual(['requester@customer.example.test']);
    expect(()=>qualifiedGongAccount({...account,commercial:undefined,annualRevenue:1000,currency:'EUR'})).toThrow('commercial');
    const invited={...native(),parties:native().parties.map(party=>({...party,speakerId:undefined,methods:['Invitee']}))};expect(()=>qualifyGongCall(invited,settings,self,account,call)).toThrow('attendance');
    const wrong=native();wrong.context[0]!.objects[0]!.objectId='001000000000002';expect(()=>qualifyGongCall(wrong,settings,self,account,call)).toThrow('exactly');
    const privateCall=native();privateCall.metaData.isPrivate=true;expect(()=>qualifyGongCall(privateCall,settings,self,account,call)).toThrow('non-private');
  });
  it('rejects native ambiguity and automatic same-day/title guesses',()=>{
    const multi=native();multi.context[0]!.objects.push({objectType:'Account',objectId:'001000000000002'});expect(()=>qualifyGongCall(multi,settings,self,account,call)).toThrow('exactly');
    expect(()=>qualifyGongCall(native(),settings,self,account,{...call,meetingUrl:undefined})).toThrow('exact');
    expect(qualifyGongCall(native(),settings,self,account,{...call,meetingUrl:undefined},true).native.metaData.id).toBe('301');
    expect(()=>qualifyGongCall(native(),settings,self,account,{...call,date:'2026-03-11'},true)).toThrow('date');
    const late={...native(),metaData:{...native().metaData,started:'2026-03-10T23:30:00Z'}},zoned={...call,date:'2026-03-11',calendarSource:{key:'a'.repeat(64),meetingIdentity:'synthetic-native-calendar-id',start:'2026-03-10T23:30:00Z',end:'2026-03-11T00:00:00Z',timezone:'Europe/Rome'}};
    expect(qualifyGongCall(late,settings,self,account,zoned).native.metaData.id).toBe('301');
  });
  it('renders complete native sentences with exact call/time identity and explicit unknown attribution',()=>{
    const proof=qualifyGongCall(native(),settings,self,account,call),input={callId:'301',transcript:[{speakerId:'502',sentences:[{start:0,end:2000,text:'Please send the synthetic evaluation plan.'}]},{speakerId:'999',sentences:[{start:2000,end:3000,text:'Unattributed original source words.'}]}]};
    const result=gongTranscript(input,proof.native);expect(result.content).toContain('requester@customer.example.test: Please send');expect(result.unknownSpeakers).toEqual(['999']);expect(result.content).toContain('Unattributed native speaker 999');
    expect(()=>gongTranscript({...input,callId:'302'},proof.native)).toThrow('different');
    expect(()=>gongTranscript({callId:'301',transcript:[{speakerId:'502',sentences:[{start:0,end:5_000_000,text:'Invalid time source.'}]}]},proof.native)).toThrow('time');
  });
});
