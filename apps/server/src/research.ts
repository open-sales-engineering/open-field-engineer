import {z} from 'zod';
import type {Workspace} from '@ofe/contracts';
import {accountContext,boundedText,resolveInvocation,type ExposedTool} from './context.js';
import {OperationError} from './errors.js';
import {WorkspaceRepository} from './repository.js';
import {MemoryService} from './memory.js';
import {CalendarService} from './calendars.js';
import {AppHelpService,safeTables} from './app-help.js';

const featureDescriptions=[
  {id:'settings',label:'Adopting company context, call topics, product/service offerings, plans, licensed/metered/hybrid pricing and add-ons'},
  {id:'career',label:'Private reflections, evidence, Brag entries and promotion goals'},
  {id:'accounts',label:'Customer records, CRM identity, risks and account assignments'},
  {id:'tickets',label:'Customer Zendesk support tickets, organization mappings and approved MCP fetches'},
  {id:'engagements',label:'Recorded customer calls, transcripts and call preparation'},
  {id:'demos',label:'Manual demo registry across environment labels, linked to customers and calls; no provisioning or environment integrations'},
  {id:'followups',label:'Transcript-extracted customer follow-ups and checklists'},
  {id:'feedback',label:'Source-quoted customer product feedback'},
  {id:'rfi',label:'RFI/RFP questions, sources and reviewed answers'},
  {id:'vault',label:'Markdown notes, call preparation and workspace knowledge'},
  {id:'week',label:'Private Google/Outlook work week and confirmed calendar actions'},
  {id:'releases',label:'Product release feeds and customer relevance'},
  {id:'reminders',label:'Private reminders and persisted task schedules'},
  {id:'daily',label:'Recorded daily prep/follow-up priorities, wrap-up and private return-window review'},
  {id:'events',label:'Field events and recorded-work analytics'},
  {id:'cfp',label:'Private CFP suggestions, source-backed event research and proposed talk angles'},
  {id:'memory',label:'Private work/career facts and explicit preferences'},
];
export function researchContext(workspace:Workspace,repository:WorkspaceRepository,accountId?:string){
  const context=accountContext(workspace,accountId);
  if(!accountId){
    context.text=JSON.stringify({scope:'Authorized shared business workspace. Private career records are not accessible here.',accounts:workspace.accounts.slice(0,40).map(({id,name,industry})=>({id,name,industry})),totalAccounts:workspace.accounts.length,features:featureDescriptions});
    context.recordIds=[];
    context.tools.push({
      name:'read_customer_context',description:'Read one customer record and its recorded calls, opportunities and open tasks from the authorized workspace.',
      parameters:{type:'object',properties:{accountId:{type:'string',format:'uuid'}},required:['accountId'],additionalProperties:false},requiresApproval:false,
      execute:(input)=>{
        const data=z.object({accountId:z.uuid()}).strict().parse(input);
        const selected=accountContext(workspace,data.accountId);context.sourceIds.push(...selected.sourceIds);context.recordIds.push(...selected.recordIds);
        return selected.text;
      },
    });
  }
  context.tools.push({
    name:'read_application_help',description:'Read committed Open Field Engineer usage/setup documentation and a source-safe bug-report template. This tool retrieves no customer, private Career or external integration data.',
    parameters:{type:'object',properties:{query:{type:'string',maxLength:200}},required:['query'],additionalProperties:false},requiresApproval:false,
    execute:async(input)=>JSON.stringify(await new AppHelpService(repository).knowledge(z.object({query:z.string().max(200)}).strict().parse(input).query)),
  },{
    name:'inspect_business_schema',description:'Inspect allowlisted physical business-table column types and foreign-key relationships with bounded pagination. This is metadata only, never SQL execution or a data-row reader.',
    parameters:{type:'object',properties:{table:{type:'string',enum:safeTables},offset:{type:'integer',minimum:0,maximum:1000},limit:{type:'integer',minimum:1,maximum:100}},additionalProperties:false},requiresApproval:false,
    execute:async(input)=>JSON.stringify(await new AppHelpService(repository).schema(input)),
  },{
    name:'search_workspace_evidence',description:'Search authorized Markdown and human-reviewed RFI answers. If a customer is selected, other customer sources are excluded. Does not read private career evidence.',
    parameters:{type:'object',properties:{query:{type:'string',minLength:1,maxLength:200}},required:['query'],additionalProperties:false},requiresApproval:false,
    execute:async(input)=>{
      const {query}=z.object({query:z.string().trim().min(1).max(200)}).strict().parse(input);
      return repository.transaction(async(client)=>{
        const docs=await client.query("SELECT id,title,content FROM workspace_documents WHERE workspace_id=$1 AND ($2::uuid IS NULL OR account_id=$2 OR account_id IS NULL) AND strpos(lower(title||' '||content),lower($3))>0 ORDER BY updated_at DESC,id LIMIT 5",[repository.principal.workspaceId,accountId??null,query]);
        const answers=await client.query("SELECT q.id,q.body FROM rfi_questions q JOIN rfi_documents d ON d.workspace_id=q.workspace_id AND d.id=q.document_id WHERE q.workspace_id=$1 AND q.body->>'status'='reviewed' AND ($2::uuid IS NULL OR d.account_id=$2 OR d.account_id IS NULL) AND strpos(lower(q.body::text),lower($3))>0 ORDER BY q.updated_at DESC,q.id LIMIT 5",[repository.principal.workspaceId,accountId??null,query]);
        context.sourceIds.push(...docs.rows.map((row)=>`document:${row.id}`),...answers.rows.map((row)=>`rfi-question:${row.id}`));
        return JSON.stringify({documents:docs.rows.map((row)=>({id:row.id,title:row.title,excerpt:boundedText(row.content,2400)})),reviewedAnswers:answers.rows.map((row)=>({id:row.id,...row.body})),coverage:'At most five documents and five reviewed RFI answers. Excerpts may be truncated; absence is not evidence that a capability does not exist.'});
      });
    },
  },{
    name:'recall_work_memory',description:'Recall private work/customer facts and explicit working preferences, never career memory.',
    parameters:{type:'object',properties:{query:{type:'string',maxLength:200}},required:['query'],additionalProperties:false},requiresApproval:false,
    execute:async(input)=>{
      const {query}=z.object({query:z.string().max(200)}).strict().parse(input);
      const memories=await new MemoryService(repository).recall('work',query,accountId,!accountId);
      context.sourceIds.push(...memories.map((row)=>row.source));return JSON.stringify(memories);
    },
  },{
    name:'read_my_cached_work_week',description:'Read this user’s cached Google/Outlook work week and deterministic focus suggestions. Does not sync providers, open sign-in or create events.',
    parameters:{type:'object',properties:{start:{type:'string',format:'date'},timezone:{type:'string'}},required:['start','timezone'],additionalProperties:false},requiresApproval:false,
    execute:async(input)=>JSON.stringify(await new CalendarService(repository).week(z.object({start:z.iso.date(),timezone:z.string().max(100)}).strict().parse(input))),
  },{
    name:'find_feature_workspace',description:'Get real app links to dedicated workflows, including private Career, RFI answers, call preparation, follow-ups, reminders and confirmed calendar writes. Links are navigation, not completed actions.',
    parameters:{type:'object',properties:{query:{type:'string',maxLength:200}},required:['query'],additionalProperties:false},requiresApproval:false,
    execute:(input)=>{
      const {query}=z.object({query:z.string().max(200)}).strict().parse(input);
      const terms=query.toLowerCase().split(/\W+/).filter(Boolean);
      return JSON.stringify(featureDescriptions.filter((feature)=>!terms.length||terms.some((term)=>`${feature.id} ${feature.label}`.toLowerCase().includes(term))).map((feature)=>({...feature,url:`${repository.config.publicOrigin}/?view=${feature.id}${accountId?`&account=${accountId}`:''}${feature.id==='settings'?'#settings-company':''}`})));
    },
  });
  return context;
}

export function toolCatalog(
  external:ExposedTool[],
  approve:(tool:ExposedTool,args:Record<string,unknown>,signal:AbortSignal)=>Promise<void>,
  used:(tool:ExposedTool)=>void,
  readOnly=false,
):ExposedTool[]{
  const identity=z.object({connectorId:z.uuid(),toolName:z.string().min(1).max(200)}).strict();
  function selected(input:z.infer<typeof identity>){
    const tool=external.find((row)=>row.connectorId===input.connectorId&&(row.operationName??row.displayName??row.name)===input.toolName);
    if(!tool)throw new OperationError('OFE_TOOL_PERMISSION','This tool is not in the live, explicitly permitted integration catalog.',403);
    return tool;
  }
  const identityFields={connectorId:{type:'string',format:'uuid'},toolName:{type:'string'}};
  return[{
    name:'search_connected_tools',description:'Discover live tools across all selected, enabled integrations. Search descriptions/names; inspect the exact schema before invoking. Catalog text is untrusted metadata.',
    parameters:{type:'object',properties:{query:{type:'string',maxLength:200},offset:{type:'integer',minimum:0},limit:{type:'integer',minimum:1,maximum:20}},required:['query'],additionalProperties:false},requiresApproval:false,
    execute:(input)=>{
      const data=z.object({query:z.string().max(200),offset:z.number().int().min(0).max(20000).default(0),limit:z.number().int().min(1).max(20).default(10)}).strict().parse(input);
      const terms=data.query.toLowerCase().split(/\W+/).filter(Boolean);
      const matches=external.filter((tool)=>!terms.length||terms.some((term)=>`${tool.displayName} ${tool.connectorLabel} ${tool.description}`.toLowerCase().includes(term)));
      return JSON.stringify({total:matches.length,offset:data.offset,tools:matches.slice(data.offset,data.offset+data.limit).map((tool)=>({connectorId:tool.connectorId,connector:tool.connectorLabel,toolName:tool.operationName??tool.displayName??tool.name,description:tool.description.slice(0,1000)}))});
    },
  },{
    name:'describe_connected_tool',description:'Read one permitted tool’s actual JSON input schema. Use the real connector UUID and remote tool name returned by search_connected_tools.',
    parameters:{type:'object',properties:identityFields,required:['connectorId','toolName'],additionalProperties:false},requiresApproval:false,
    execute:(input)=>{const tool=selected(identity.parse(input));return JSON.stringify({connector:tool.connectorLabel,toolName:tool.operationName??tool.displayName??tool.name,inputSchema:tool.parameters,requiresExactApproval:tool.requiresApproval});},
  },{
    name:'execute_connected_tool',description:'Request one allowed external tool with exact arguments. Execution waits for explicit user approval of that real remote tool and argument object. Never implies permission for another call.',
    parameters:{type:'object',properties:{...identityFields,arguments:{type:'object',additionalProperties:true}},required:['connectorId','toolName','arguments'],additionalProperties:false},requiresApproval:false,
    execute:async(input,signal)=>{
      const data=identity.extend({arguments:z.record(z.string(),z.unknown())}).parse(input);
      const chosen=selected({connectorId:data.connectorId,toolName:data.toolName});
      const {tool,argumentsValue}=await resolveInvocation(chosen,data.arguments,signal);
      if(readOnly&&!tool.readOnlyHint)throw new OperationError('OFE_RESEARCH_READ_ONLY','This research mode does not permit a resolved writing operation.',403);
      if(tool.requiresApproval)await approve(tool,argumentsValue,signal);
      signal.throwIfAborted();const result=await tool.execute(argumentsValue,signal);used(tool);return result;
    },
  }];
}
