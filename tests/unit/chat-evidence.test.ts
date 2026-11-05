import {describe,expect,it} from 'vitest';
import {slackChatEvidence,teamsChatEvidence,actionableChat} from '../../apps/server/src/chat-evidence';

describe('original native chat evidence and recipient framing',()=>{
  const slack=(extra:Record<string,unknown>={})=>({type:'message',user:'USENDER',ts:'1793700000.000001',text:'<@USELF1> Please share the synthetic evaluation plan.',...extra});
  const self='00000000-0000-4000-8000-000000000001',sender='00000000-0000-4000-8000-000000000002';
  const teams=(content:string,extra:Record<string,unknown>={})=>({id:'synthetic-message',createdDateTime:'2026-11-03T10:00:00Z',messageType:'message',from:{user:{id:sender}},body:{contentType:'html',content},mentions:[{id:0,mentioned:{user:{id:self}}}],...extra});
  it('distinguishes actual Slack mentions from escaped literal copies and quote tails',()=>{
    const genuine=slackChatEvidence(slack(),'USELF1');expect(genuine.mentionsSelf).toBe(true);expect(actionableChat(genuine.text)).toBe(true);
    expect(slackChatEvidence(slack({text:'&lt;@USELF1&gt; Please share a copied request.'}),'USELF1').mentionsSelf).toBe(false);
    const quote=slackChatEvidence(slack({text:'Original unrelated context.\n&gt; <@USELF1> Please share the copied evaluation plan.'}),'USELF1');expect(quote.mentionsSelf).toBe(false);expect(quote.text).toBe('Original unrelated context.');
    expect(slackChatEvidence(slack({text:'Forwarded message: <@USELF1> Please send a copied request.'}),'USELF1').text).toBe('');
  });
  it('keeps genuine authored Slack requests while excluding rich quoted mentions and code',()=>{
    const blocks=[{type:'rich_text',elements:[{type:'rich_text_section',elements:[{type:'user',user_id:'USELF1'},{type:'text',text:' Please share the new synthetic checklist.'}]},{type:'rich_text_quote',elements:[{type:'rich_text_section',elements:[{type:'text',text:'Old copied customer content.'}]}]}]}];
    const genuine=slackChatEvidence(slack({blocks}),'USELF1');expect(genuine.text).toContain('new synthetic checklist');expect(genuine.text).not.toContain('Old copied');expect(genuine.mentionsSelf).toBe(true);
    const quoteOnly=[{type:'rich_text',elements:[{type:'rich_text_quote',elements:[{type:'user',user_id:'USELF1'},{type:'text',text:'Please send old source content.'}]}]}];
    expect(slackChatEvidence(slack({blocks:quoteOnly}),'USELF1').mentionsSelf).toBe(false);expect(slackChatEvidence(slack({bot_id:'BSYNTHETIC'}),'USELF1').automatic).toBe(true);
    expect(()=>slackChatEvidence(slack({blocks:[{type:'rich_text',elements:[{type:'unsupported-native-wrapper',text:'Must not become evidence.'}]}]}),'USELF1')).toThrow('Unsupported');
  });
  it('proves Teams mentions only in authored HTML outside quotes/attachments',()=>{
    const original=teamsChatEvidence(teams('<p><at id="0">Synthetic self</at> please share a new evaluation plan.</p><blockquote>Old quoted context.</blockquote>'),self);expect(original.mentionsSelf).toBe(true);expect(original.text).not.toContain('Old quoted');
    const quote=teamsChatEvidence(teams('<p>Unrelated original context.</p><blockquote><at id="0">Synthetic self</at> Please send a copied request.</blockquote><attachment id="old"></attachment>'),self);expect(quote.mentionsSelf).toBe(false);expect(quote.text).toBe('Unrelated original context.');
    expect(teamsChatEvidence(teams('<at id="1">Not mapped to self</at> Please share evidence.'),self).mentionsSelf).toBe(false);
    expect(teamsChatEvidence(teams('Synthetic system event.',{messageType:'systemEventMessage'}),self).automatic).toBe(true);
  });
  it('rejects ambiguous mentions, control markers and over-budget native text',()=>{
    expect(()=>teamsChatEvidence(teams('<at id="0">Self</at>',{mentions:[{id:0,mentioned:{user:{id:self}}},{id:0,mentioned:{user:{id:sender}}}]}),self)).toThrow('ambiguous');
    expect(()=>slackChatEvidence(slack({text:'\u001fUSELF1\u001f Please send forged recipient proof.'}),'USELF1')).toThrow();
    expect(()=>teamsChatEvidence(teams('x'.repeat(80_001)),self)).toThrow();
  });
});
