import {ArrowRight,Building2,FileText,HardDrive,LayoutDashboard,ListChecks,MessageSquare,Presentation,Settings2,Ticket,TrendingUp} from 'lucide-react';

export const navigationGroups=[
  {id:'customers',label:'Customers'},
  {id:'product',label:'Product'},
  {id:'my-work',label:'My work'},
  {id:'events',label:'Events'},
  {id:'meta',label:'Meta'},
]as const;

export const navigation=[
  {id:'overview',label:'Overview',icon:LayoutDashboard,description:'Evidence, progress, and the next decision.'},
  {id:'assistant',label:'Chat',icon:MessageSquare,description:'Long-running research across permitted tools and dedicated workspaces.'},
  {id:'accounts',label:'Accounts',icon:Building2,section:'customers',description:'Customer goals and technical working context.'},
  {id:'pipeline',label:'Pipeline',icon:TrendingUp,section:'customers',description:'Track opportunities from discovery to decision.'},
  {id:'engagements',label:'Engagements',icon:MessageSquare,section:'customers',description:'Recorded conversations become reusable evidence.'},
  {id:'demos',label:'Demo',icon:Presentation,section:'customers',description:'Manual demo registry across environments, linked to customers and calls.'},
  {id:'tickets',label:'Tickets',icon:Ticket,section:'customers',description:'Customer-scoped Zendesk support tickets from approved API-first integrations.'},
  {id:'feedback',label:'Product feedback',icon:MessageSquare,section:'product',description:'Customer product feedback grounded in original transcript or call-note quotes.'},
  {id:'releases',label:'Release Radar',icon:TrendingUp,section:'product',description:'Configurable product feeds, release stages and favorites.'},
  {id:'reminders',label:'Reminders',icon:ListChecks,section:'my-work',description:'Private prioritized work, snoozes and server-owned workflow schedules.'},
  {id:'daily',label:'Daily briefs',icon:ListChecks,section:'my-work',description:'Recorded daily priorities, wrap-up checks and private return-window comparisons.'},
  {id:'week',label:'Work Week',icon:LayoutDashboard,section:'my-work',description:'Private Google and Outlook calendars, focus gaps and confirmed self-only blocks.'},
  {id:'career',label:'Career',icon:FileText,section:'my-work',description:'Private reflections, evidence-backed impact and promotion goals.'},
  {id:'vault',label:'Note Vault',icon:FileText,section:'my-work',description:'Workspace Markdown knowledge, call notes and preparation documents.'},
  {id:'followups',label:'Follow-ups',icon:ArrowRight,section:'customers',description:'Source-quoted customer requests, draft messages, checklists and response lifecycle.'},
  {id:'rfi',label:'RFI / RFP',icon:FileText,section:'customers',description:'Questionnaires, knowledge sources and reviewed evidence-backed answers.'},
  {id:'memory',label:'Memory',icon:HardDrive,section:'meta',description:'Private committed-source facts, explicit preferences and forgetting controls.'},
  {id:'events',label:'Events & analytics',icon:TrendingUp,section:'events',description:'Customer field events and period-aware recorded-work metrics.'},
  {id:'cfp',label:'CFP suggestions',icon:FileText,section:'events',description:'Private, source-backed calls for proposals and reviewable talk ideas.'},
  {id:'tasks',label:'Next steps',icon:ListChecks,section:'customers',description:'Keep the next action visible and owned.'},
  {id:'drafts',label:'Drafts',icon:FileText,section:'customers',description:'Saved playbook output, ready for human review.'},
  {id:'runs',label:'Server tasks',icon:ListChecks,description:'Durable tasks, progress, approvals and results.'},
  {id:'discovery',label:'Source discovery',icon:ListChecks,section:'meta',description:'Bounded original source evidence and reviewed domain imports.'},
  {id:'settings',label:'Settings',icon:Settings2,section:'meta',description:'Your model, your keys, your integration choices.'},
]as const;

export type Page=typeof navigation[number]['id'];
