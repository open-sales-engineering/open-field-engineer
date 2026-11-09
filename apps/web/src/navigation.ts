import {Activity,BookOpen,Brain,Building2,CalendarDays,ChartNoAxesCombined,ClipboardList,FileCheck2,FilePenLine,FileQuestion,Flag,FolderSearch,LayoutDashboard,ListChecks,MessageCircle,MessageSquare,NotebookPen,Presentation,Radio,Reply,Settings2,Ticket,TrendingUp} from 'lucide-react';

export const navigationGroups=[
  {id:'customers',label:'Customers'},
  {id:'product',label:'Product'},
  {id:'my-work',label:'My work'},
  {id:'events',label:'Events'},
  {id:'meta',label:'Knowledge'},
]as const;

export const navigation=[
  {id:'overview',label:'Overview',icon:LayoutDashboard,description:'Evidence, progress, and the next decision.'},
  {id:'assistant',label:'Chat',icon:MessageSquare,description:'Long-running research across permitted tools and dedicated workspaces.'},
  {id:'accounts',label:'Accounts',icon:Building2,section:'customers',description:'Customer goals and technical working context.'},
  {id:'pipeline',label:'Pipeline',icon:TrendingUp,section:'customers',description:'Track opportunities from discovery to decision.'},
  {id:'engagements',label:'Engagements',icon:NotebookPen,section:'customers',description:'Capture conversations, preparation and customer evidence.'},
  {id:'tasks',label:'Next steps',icon:ListChecks,section:'customers',description:'Keep the next action visible and owned.'},
  {id:'followups',label:'Follow-ups',icon:Reply,section:'customers',description:'Review source-backed customer requests and draft responses.'},
  {id:'drafts',label:'Drafts',icon:FilePenLine,section:'customers',description:'Saved playbook output, ready for human review.'},
  {id:'demos',label:'Demos',icon:Presentation,section:'customers',description:'Manually recorded demos, linked to customers and calls.'},
  {id:'tickets',label:'Tickets',icon:Ticket,section:'customers',description:'Customer-scoped Zendesk support tickets from approved API-first integrations.'},
  {id:'rfi',label:'RFI / RFP',icon:FileQuestion,section:'customers',description:'Questionnaires and reviewed, evidence-backed answers.'},
  {id:'feedback',label:'Product feedback',icon:MessageCircle,section:'product',description:'Customer feedback grounded in original call evidence.'},
  {id:'releases',label:'Release Radar',icon:Radio,section:'product',description:'Product feeds, release stages and favorites.'},
  {id:'reminders',label:'Reminders',icon:Flag,section:'my-work',description:'Your priorities, snoozes and workflow schedules.'},
  {id:'daily',label:'Daily briefs',icon:ClipboardList,section:'my-work',description:'Your recorded priorities, wrap-up and return reviews.'},
  {id:'week',label:'Work Week',icon:CalendarDays,section:'my-work',description:'Your calendars, focus gaps and confirmed self-only blocks.'},
  {id:'career',label:'Career',icon:ChartNoAxesCombined,section:'my-work',description:'Your reflections, evidence-backed impact and promotion goals.'},
  {id:'memory',label:'Memory',icon:Brain,section:'my-work',description:'Your saved facts, preferences and forgetting controls.'},
  {id:'events',label:'Events & analytics',icon:Activity,section:'events',description:'Customer field events and recorded-work metrics.'},
  {id:'cfp',label:'CFP suggestions',icon:FileCheck2,section:'events',description:'Your source-backed calls for proposals and talk ideas.'},
  {id:'vault',label:'Note Vault',icon:BookOpen,section:'meta',description:'Shared workspace knowledge, call notes and preparation.'},
  {id:'discovery',label:'Source discovery',icon:FolderSearch,section:'meta',description:'Your source evidence and reviewed import suggestions.'},
  {id:'runs',label:'Server tasks',icon:Activity,description:'Your durable tasks, progress, approvals and results.'},
  {id:'settings',label:'Settings',icon:Settings2,section:'meta',description:'Your model, your keys, your integration choices.'},
]as const;

export type Page=typeof navigation[number]['id'];

export const accountScopedPages=new Set<Page>(['overview','assistant','accounts','pipeline','engagements','demos','tickets','tasks','drafts']);
export const privatePages=new Set<Page>(['reminders','daily','week','career','memory','cfp','discovery','runs']);
