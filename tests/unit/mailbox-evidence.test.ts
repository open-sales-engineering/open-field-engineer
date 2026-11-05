import {describe,expect,it} from 'vitest';
import {mailAddresses,googleMailEvidence,outlookMailEvidence,actionableMail,authoredMailText} from '../../apps/server/src/mailbox-evidence';

describe('bounded original native mailbox evidence',()=>{
  it('parses quoted display names and group recipients without guessing a sender',()=>{
    expect(mailAddresses('"Synthetic, Example" <one@example.test>, Reviewers: two@example.test;')).toEqual(['one@example.test','two@example.test']);
    expect(()=>mailAddresses('not an email address')).toThrow(/malformed/);
  });
  it('decodes native Gmail MIME text and does not treat quoted request text as new authorship',()=>{
    const message=googleMailEvidence({id:'synthetic-message',threadId:'synthetic-thread',internalDate:String(Date.parse('2026-03-16T10:00:00Z')),payload:{mimeType:'multipart/alternative',headers:[{name:'From',value:'Synthetic requester <requester@customer.example.test>'},{name:'To',value:'owner@example.test'},{name:'Subject',value:'Synthetic request'}],parts:[{mimeType:'text/plain',body:{data:Buffer.from('Please share the synthetic evaluation plan.\n\nOn Monday, Synthetic wrote:\n> Quoted old request.').toString('base64url')}}]}});
    expect(message.sender).toBe('requester@customer.example.test');expect(actionableMail(message.text)).toBe(true);
    expect(authoredMailText(message.text)).not.toContain('Quoted old request');
    expect(actionableMail('Thanks.\n> Please create an unrelated follow-up.')).toBe(false);
  });
  it('extracts inert text from Graph HTML and identifies forwarded/automatic material',()=>{
    const message=outlookMailEvidence({id:'synthetic-graph-message',conversationId:'synthetic-thread',from:{emailAddress:{address:'requester@customer.example.test'}},toRecipients:[{emailAddress:{address:'owner@example.test'}}],subject:'Synthetic forward',receivedDateTime:'2026-03-16T10:00:00Z',body:{contentType:'html',content:'<p>Forwarded message:</p><p>Please share a synthetic plan.</p><script>doNotExecute()</script>'},internetMessageHeaders:[{name:'Auto-Submitted',value:'auto-replied'}]});
    expect(message.text).not.toContain('doNotExecute');expect(message.copied).toBe(true);expect(message.automatic).toBe(true);
  });
});
