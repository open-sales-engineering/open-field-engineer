import {OperationError} from './errors.js';

const reads=[
  '/state','/operations','/operations/logs','/offline-snapshot','/workspace/export','/artifacts/:id/export',
  '/catalog','/company-configuration','/business-schema','/app-help','/experience','/notifications',
  '/demos','/documents','/documents/:id','/calls/:id','/calls/:id/transcripts','/follow-ups','/feedback','/feedback/trends',
  '/field-events','/analytics','/career','/career/files','/career/file-history','/career/weekly-queue','/career/exports/answers','/career/attribution','/career/evidence-batches',
  '/reminders','/schedules','/releases','/rfi','/rfi/documents/:id/exports','/memory','/memory/legacy-export','/customization',
  '/workflow-skills','/private-imports','/writing/proposals','/writing/examples','/customers/imports','/customers/exports',
  '/discovery','/connectors/:id/tools','/connectors/:id/ticket-tools','/accounts/:id/tickets','/accounts/:id/competitor-matches','/accounts/:id/issue-plan',
  '/jobs','/jobs/:id','/jobs/:id/source-plan','/events','/daily-runs','/daily-source-options','/calls/inventories',
  '/calendars/connections','/calendars/week','/calendars/actions','/calendars/responses','/calendars/analyses','/calendars/alternates',
  '/mailboxes','/mailbox-drafts','/chat-sources','/native-actions','/github-work/sources','/github-work/items','/github-work/feedback-checks',
  '/gong','/generation-sources','/preparation-policies','/commercial-history','/source-admissions','/source-admissions/catalog',
  '/crm/proposals','/providers/:id/model-capabilities',
];
const writes:Record<string,string[]>={
  POST:[
    '/workspace/mutations','/catalog/records','/catalog/fiscal-years','/catalog/topics/order','/demos','/documents','/documents/:id/call-links','/documents/:id/projections',
    '/calls/:id/transcripts','/calls/:id/note-scaffolds','/calls/:id/wrap-up-notes','/career/records','/career/brag/captures','/career/proposals/:id/reviews',
    '/career/file-projections','/career/file-recovery','/reminders','/reminders/bulk','/reminders/:id/moves','/field-events','/memory','/memory/exclusions',
    '/rfi/documents','/rfi/questions','/rfi/sources','/rfi/imports','/rfi/proposals/:id/reviews','/rfi/documents/:id/reassignments',
    '/notifications','/accounts/:id/competitor-reviews','/customers/imports/headers','/customers/imports/previews','/customers/imports/:id/applications',
    '/daily-priority-overrides','/writing/proposals/:id/reviews','/workflow-skills/exports',
    '/calendars/corrections',
  ],
  PUT:['/company-configuration','/experience','/customization','/demos/:id'],
  PATCH:['/notifications','/memory/:id','/follow-ups/:id','/feedback/:id','/releases/:id','/documents/:id/archive'],
  DELETE:['/demos/:id','/catalog/records/:id','/career/records/:id','/reminders/:id','/memory/:id','/documents/:id','/rfi/documents/:id','/rfi/questions/:id','/rfi/sources/:id'],
};
const permitted=new Set([...reads.map(path=>`GET /api/v1${path}`),...Object.entries(writes).flatMap(([method,paths])=>paths.map(path=>`${method} /api/v1${path}`))]);
export function assertDemoRequest(method:string,path:string):void{
  if(!permitted.has(`${method} ${path}`))throw new OperationError('OFE_DEMO_LIVE_DISABLED','This operation is not available in the synthetic demo. Live models, external sources, credentials and automation stay disabled. Switch to a regular workspace for live operations.',403);
}
