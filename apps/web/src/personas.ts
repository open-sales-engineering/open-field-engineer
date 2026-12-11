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
    summary:'Pre-sales and post-sales technical work: discovery, demos, evaluations and handoffs.',
    terms:{account:noun('Account','Accounts'),opportunity:noun('Opportunity','Opportunities'),engagement:noun('Engagement','Engagements'),task:noun('Next step','Next steps')},
    hidden:[],pages:{},
    overview:{intro:'Pick up where you left off. Keep the next customer decision in view.',emptyEngagements:'Record discovery, demos, evaluations, handoffs, adoption reviews and renewal conversations.'},
    playbooks:{title:'From first question to realized value',groups:(['Pre-sales','Post-sales'] as const).map(phase=>({label:phase,ids:playbooks.filter(playbook=>playbook.phase===phase).map(playbook=>playbook.id)}))},
    accountAction:{playbook:'discovery',label:'Prepare discovery'},
  },
  'customer-engineer':{
    id:'customer-engineer',label:'Customer engineer',workbench:'Customer engineering workbench',
    summary:'Technical ownership across the customer lifecycle: architecture, evaluations, onboarding and adoption.',
    terms:{account:noun('Customer','Customers'),opportunity:noun('Opportunity','Opportunities'),engagement:noun('Engagement','Engagements'),task:noun('Next step','Next steps')},
    hidden:['cfp'],
    pages:{
      overview:{description:'Technical evidence, open work and the next customer decision.'},
      accounts:{description:'Customer environments, architecture and technical goals.'},
      engagements:{description:'Capture design sessions, evaluations, onboarding and reviews.'},
      feedback:{description:'Product gaps grounded in original customer evidence.'},
    },
    overview:{intro:'Keep every customer\'s technical picture current, before and after the contract.',emptyEngagements:'Record design sessions, evaluations, onboarding workshops and technical reviews.'},
    playbooks:{title:'From first design to running in production',groups:[{label:'Design and validate',ids:['discovery','solution-outline','evaluation']},{label:'Deliver and grow',ids:['handoff','implementation-plan','adoption']}]},
    accountAction:{playbook:'solution-outline',label:'Outline a solution'},
  },
  'forward-deployed-engineer':{
    id:'forward-deployed-engineer',label:'Forward deployed engineer',workbench:'Forward deployed engineering workbench',
    summary:'Embedded delivery with a customer: scoping, building, deploying and feeding product back.',
    terms:{account:noun('Customer','Customers'),opportunity:noun('Project','Projects'),engagement:noun('Working session','Working sessions'),task:noun('Work item','Work items')},
    hidden:['demos','rfi','cfp','events'],
    pages:{
      overview:{description:'Deployment progress, open work items and the next decision.'},
      accounts:{description:'Customer environments, constraints and deployment context.'},
      pipeline:{label:'Projects',description:'Track each project through your own stages.'},
      engagements:{description:'Capture scoping, build and deployment sessions.'},
      tasks:{description:'Work promised to the customer, visible and owned.'},
      feedback:{description:'Product gaps found in the field, with original evidence.'},
      releases:{description:'Product feeds and what shipped for your deployments.'},
    },
    overview:{intro:'Ship with the customer and keep product informed by what you find.',emptyEngagements:'Record scoping, build, deployment and review sessions.'},
    playbooks:{title:'Scope, build, deploy, report',groups:[{label:'Scope and plan',ids:['discovery','solution-outline','implementation-plan']},{label:'Deliver and report',ids:['status-update','handoff','feedback-synthesis']}]},
    accountAction:{playbook:'implementation-plan',label:'Plan the implementation'},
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
  'product-manager':{
    id:'product-manager',label:'Product',workbench:'Product workbench',
    summary:'Customer evidence for product decisions: feedback, requests, releases and follow-through.',
    terms:{account:noun('Customer','Customers'),opportunity:noun('Opportunity','Opportunities'),engagement:noun('Conversation','Conversations'),task:noun('Action item','Action items')},
    hidden:['pipeline','demos','tickets','rfi','cfp','events'],
    pages:{
      overview:{description:'Customer evidence, open questions and the next product decision.'},
      accounts:{description:'Who your customers are and what they are trying to do.'},
      engagements:{description:'Capture interviews, research calls and customer reviews.'},
      tasks:{description:'Follow-ups promised to customers and colleagues.'},
      feedback:{description:'Requests and problems grounded in original customer evidence.'},
      releases:{description:'Product feeds, release stages and what to tell customers.'},
    },
    overview:{intro:'Ground product decisions in what customers actually said.',emptyEngagements:'Record customer interviews, research calls and review sessions.'},
    playbooks:{title:'From customer evidence to a clear ask',groups:[{label:'Understand',ids:['discovery','feedback-synthesis']},{label:'Decide and follow up',ids:['requirements-brief','follow-up']}]},
    accountAction:{playbook:'feedback-synthesis',label:'Synthesize feedback'},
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
