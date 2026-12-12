import {describe,expect,it} from 'vitest';
import {personaIds,uiPreferencesSchema} from '@ofe/contracts/domain';
import {playbooks} from '@ofe/contracts/playbooks';
import {navigation} from '../../apps/web/src/navigation';
import {personas,personaView} from '../../apps/web/src/personas';

describe('role-based labels and default navigation',()=>{
  it('keeps the field engineer vocabulary and every destination by default',()=>{
    const view=personaView(uiPreferencesSchema.parse({}));
    expect(view.definition.id).toBe('field-engineer');
    expect((['accounts','pipeline','engagements','tasks'] as const).map(page=>view.label(page))).toEqual(['Accounts','Pipeline','Engagements','Next steps']);
    for(const page of navigation){
      expect(view.visible(page.id)).toBe(true);
      expect(view.description(page.id)).toBe(page.description);
    }
  });
  it('relabels entities and hides role-irrelevant destinations without touching stored names',()=>{
    const support=personaView(uiPreferencesSchema.parse({persona:'support-engineer'}));
    expect(support.label('accounts')).toBe('Customers');
    expect(support.label('engagements')).toBe('Interactions');
    expect(support.label('tickets')).toBe('Support tickets');
    expect(support.visible('pipeline')).toBe(false);
    expect(support.visible('tickets')).toBe(true);
    const success=personaView(uiPreferencesSchema.parse({persona:'customer-success'}));
    expect([success.label('pipeline'),success.terms.engagement.many,success.visible('pipeline'),success.visible('rfi')]).toEqual(['Renewals','Touchpoints',true,false]);
  });
  it('lets explicit personal choices override role defaults in both directions',()=>{
    const settings=uiPreferencesSchema.parse({persona:'software-engineer',navigation:{items:{pipeline:{hidden:false,label:'Synthetic deals'},releases:{hidden:true}}}});
    const view=personaView(settings);
    expect([view.visible('pipeline'),view.label('pipeline'),view.defaultLabel('pipeline')]).toEqual([true,'Synthetic deals','Pipeline']);
    expect(view.visible('releases')).toBe(false);
    expect(view.visible('demos')).toBe(false);
    expect(uiPreferencesSchema.safeParse({persona:'account-executive'}).success).toBe(false);
  });
  it('covers pre-sales, post-sales, customer engineering, forward deployment and product roles',()=>{
    expect([...personaIds]).toEqual(['field-engineer','customer-engineer','forward-deployed-engineer','customer-success','support-engineer','software-engineer','product-manager']);
    for(const id of personaIds)expect(uiPreferencesSchema.safeParse({persona:id}).success,id).toBe(true);
    expect(new Set(personaIds.map(id=>personas[id].label)).size).toBe(personaIds.length);
    for(const id of['customer-engineer','forward-deployed-engineer','product-manager']as const){
      const view=personaView(uiPreferencesSchema.parse({persona:id}));
      expect(view.definition.id).toBe(id);expect(view.definition.summary.length).toBeGreaterThan(20);
      expect(view.visible('accounts')).toBe(true);expect(view.visible('engagements')).toBe(true);
    }
  });
  it('defines coherent playbooks and keeps core destinations reachable for every role',()=>{
    const ids=new Set<string>(playbooks.map(playbook=>playbook.id));
    for(const id of personaIds){
      const definition=personas[id];
      expect(definition.hidden).not.toContain('overview');expect(definition.hidden).not.toContain('assistant');expect(definition.hidden).not.toContain('settings');
      expect(ids.has(definition.accountAction.playbook)).toBe(true);
      for(const group of definition.playbooks.groups)for(const playbook of group.ids)expect(ids.has(playbook)).toBe(true);
    }
  });
});
