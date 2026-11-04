import {describe,expect,it} from 'vitest';
import {mentionedService} from '../../apps/server/src/incidents';
import {apiSettingsSchema} from '@ofe/contracts';

describe('public service incident admission',()=>{
  it('matches explicit service terms at Unicode word boundaries, not arbitrary name substrings',()=>{
    expect(mentionedService(['Synthetic Service'],'Please review Synthetic Service availability.')).toBe(true);
    expect(mentionedService(['Synthetic Service'],'NotSynthetic ServiceX is a different product.')).toBe(false);
    expect(mentionedService(['Café Service'],'Investigate Cafe\u0301 Service latency.')).toBe(true);
    expect(mentionedService(['Tool (preview)'],'Tool (preview) availability.')).toBe(true);
  });
  it('never accepts a private/admin credential for the public native incident service',()=>{
    expect(apiSettingsSchema.safeParse({service:'statuspage',authentication:'bearer'}).success).toBe(false);
    expect(apiSettingsSchema.safeParse({service:'statuspage',authentication:'none'}).success).toBe(true);
  });
});
