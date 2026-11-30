import {createContext,useContext} from 'react';
import {isViewEnabled,personaIds,uiPreferencesSchema,type Persona,type UiPreferences} from '@ofe/contracts/domain';
import {playbooks} from '@ofe/contracts/playbooks';
import {navigation,type Page} from './navigation';

export interface Noun{one:string;many:string}
export interface Terms{account:Noun;opportunity:Noun;engagement:Noun;task:Noun}
export interface PlaybookGroup{label:string;ids:readonly string[]}
export interface PersonaDefinition{
  id:Persona;label:string;workbench:string;summary:string;terms:Terms;
  hidden:readonly Page[];
  pages:Partial<Record<Page,{label?:string;description?:string}>>;
  overview:{intro:string;emptyEngagements:string};
  playbooks:{title:string;groups:readonly PlaybookGroup[]};
  accountAction:{playbook:string;label:string};
}

const noun=(one:string,many:string):Noun=>({one,many});

// UI vocabulary only: stored entity, route and API names never change with the persona.
export const personas:Record<Persona,PersonaDefinition>={
  'field-engineer':{
    id:'field-engineer',label:'Field engineer',workbench:'Field engineering workbench',
    summary:'Solutions and sales engineering: discovery, demos, evaluations and pipeline.',
    terms:{account:noun('Account','Accounts'),opportunity:noun('Opportunity','Opportunities'),engagement:noun('Engagement','Engagements'),task:noun('Next step','Next steps')},
    hidden:[],pages:{},
    overview:{intro:'Pick up where you left off. Keep the next customer decision in view.',emptyEngagements:'Record discovery, demos, evaluations, handoffs, adoption reviews and renewal conversations.'},
    playbooks:{title:'From first question to realized value',groups:(['Pre-sales','Post-sales'] as const).map(phase=>({label:phase,ids:playbooks.filter(playbook=>playbook.phase===phase).map(playbook=>playbook.id)}))},
    accountAction:{playbook:'discovery',label:'Prepare discovery'},
  },
  'customer-success':{
    id:'customer-success',label:'Customer success',workbench:'Customer success workbench',
    summary:'Onboarding, adoption, customer health and renewals across your book of customers.',
    terms:{account:noun('Customer','Customers'),opportunity:noun('Renewal','Renewals'),engagement:noun('Touchpoint','Touchpoints'),task:noun('Action item','Action items')},
    hidden:['demos','rfi','cfp'],
    pages:{
      overview:{description:'Adoption, renewals and the next customer outcome.'},
      accounts:{description:'Customer goals, adoption context and health signals.'},
      pipeline:{label:'Renewals',description:'Track renewals and expansion from first risk to decision.'},
      engagements:{description:'Capture onboarding sessions, check-ins and business reviews.'},
      tasks:{description:'Keep every customer commitment visible and owned.'},
    },
    overview:{intro:'Keep adoption moving and every renewal on track.',emptyEngagements:'Record onboarding sessions, check-ins, business reviews and renewal conversations.'},
    playbooks:{title:'Drive adoption and protect renewals',groups:[{label:'Onboarding and adoption',ids:['handoff','adoption']},{label:'Retention',ids:['follow-up','renewal']}]},
    accountAction:{playbook:'adoption',label:'Prepare adoption review'},
  },
  'support-engineer':{
    id:'support-engineer',label:'Support engineer',workbench:'Support engineering workbench',
    summary:'Tickets, troubleshooting, escalations and customer follow-through.',
    terms:{account:noun('Customer','Customers'),opportunity:noun('Opportunity','Opportunities'),engagement:noun('Interaction','Interactions'),task:noun('Action item','Action items')},
    hidden:['pipeline','demos','rfi','cfp','events'],
    pages:{
      overview:{description:'Customer issues, recent interactions and follow-through.'},
      accounts:{description:'Customer environments, contacts and support context.'},
      engagements:{description:'Capture troubleshooting sessions, escalations and customer calls.'},
      tasks:{description:'Track fixes, workarounds and promised follow-ups.'},
      tickets:{label:'Support tickets'},
      feedback:{description:'Bugs and product gaps grounded in original customer evidence.'},
    },
    overview:{intro:'Stay ahead of customer issues and close the loop on every follow-up.',emptyEngagements:'Record troubleshooting sessions, escalations and customer follow-up calls.'},
    playbooks:{title:'Resolve, explain and follow through',groups:[{label:'Escalate and hand off',ids:['handoff','discovery']},{label:'Close the loop',ids:['follow-up','adoption']}]},
    accountAction:{playbook:'follow-up',label:'Draft a follow-up'},
  },
  'software-engineer':{
    id:'software-engineer',label:'Software engineer',workbench:'Software engineering workbench',
    summary:'Customer escalations, integrations, bugs and feature requests.',
    terms:{account:noun('Customer','Customers'),opportunity:noun('Opportunity','Opportunities'),engagement:noun('Meeting','Meetings'),task:noun('Work item','Work items')},
    hidden:['pipeline','demos','rfi','cfp','events'],
    pages:{
      overview:{description:'Customer evidence, engineering work items and the next decision.'},
      accounts:{description:'Customer environments, integrations and technical context.'},
      engagements:{description:'Capture technical deep dives, escalations and integration sessions.'},
      tasks:{description:'Engineering work promised to customers, visible and owned.'},
      feedback:{description:'Bugs and feature requests grounded in original customer evidence.'},
      releases:{description:'Product feeds, release stages and what shipped for customers.'},
    },
    overview:{intro:'Turn customer conversations into clear, owned engineering work.',emptyEngagements:'Record technical deep dives, escalations and integration working sessions.'},
    playbooks:{title:'From customer evidence to engineering action',groups:[{label:'Understand the customer',ids:['discovery','evaluation']},{label:'Follow through',ids:['follow-up','handoff']}]},
    accountAction:{playbook:'discovery',label:'Prepare discovery brief'},
  },
};
export const personaOptions=personaIds.map(id=>personas[id]);

export const lower=(value:string)=>value.toLowerCase();
export const withArticle=(value:string)=>`${/^[aeiou]/i.test(value)?'an':'a'} ${value}`;

function baseLabel(page:Page,definition:PersonaDefinition){
  const {terms}=definition;
  const derived:Partial<Record<Page,string>>={accounts:terms.account.many,engagements:terms.engagement.many,tasks:terms.task.many};
  return definition.pages[page]?.label??derived[page]??navigation.find(item=>item.id===page)?.label??page;
}
export function personaHides(page:Page,settings:Pick<UiPreferences,'persona'|'navigation'>){
  return settings.navigation.items[page]?.hidden??personas[settings.persona].hidden.includes(page);
}

export interface PersonaView{
  definition:PersonaDefinition;terms:Terms;
  label(page:Page):string;defaultLabel(page:Page):string;description(page:Page):string;visible(page:Page):boolean;
}
export function personaView(settings:UiPreferences):PersonaView{
  const definition=personas[settings.persona];
  return{
    definition,terms:definition.terms,
    defaultLabel:page=>baseLabel(page,definition),
    label:page=>settings.navigation.items[page]?.label||baseLabel(page,definition),
    description:page=>definition.pages[page]?.description??navigation.find(item=>item.id===page)?.description??'',
    visible:page=>isViewEnabled(page,settings)&&!personaHides(page,settings),
  };
}

const PersonaContext=createContext<PersonaView>(personaView(uiPreferencesSchema.parse({})));
export const PersonaProvider=PersonaContext.Provider;
export const usePersona=()=>useContext(PersonaContext);
