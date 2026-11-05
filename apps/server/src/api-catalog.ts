import {apiOperationSchema,type ApiOperation,type ConnectorConfig} from '@ofe/contracts';
import {OperationError} from './errors.js';

type Properties=Record<string,Record<string,unknown>>;
const text={type:'string',minLength:1,maxLength:4000};
const cursor={type:'string',maxLength:2000};
const page={type:'integer',minimum:1,maximum:10000};
const limit={type:'integer',minimum:1,maximum:100};
const remoteId={anyOf:[{type:'integer',minimum:1,maximum:Number.MAX_SAFE_INTEGER},{type:'string',pattern:'^[1-9][0-9]{0,19}$'}]};
function operation(name:string,description:string,method:ApiOperation['method'],path:string,properties:Properties,required:string[],locations:Record<string,'path'|'query'|'body'>={},body?:unknown,readOnly=method==='GET'):ApiOperation{
  return apiOperationSchema.parse({
    name,description,method,path,readOnly,
    inputSchema:{type:'object',properties,required,additionalProperties:false},
    bindings:Object.keys(properties).map(argument=>({argument,location:locations[argument]??(method==='GET'?'query':'body'),key:argument})),body,
  });
}
export function apiCatalog(config:ConnectorConfig):ApiOperation[]{
  if(config.kind!=='api'||!config.api)throw new OperationError('OFE_API_CONFIG','Select an API connection.');
  if(config.api.service==='generic')return config.api.operations??[];
  if(config.api.service==='statuspage')return[
    operation('list_components','Read explicitly public native Statuspage component identities.','GET','/api/v2/components.json',{},[]),
    operation('recent_incidents','Read the fifty most recent native public page incidents. Older history remains unknown.','GET','/api/v2/incidents.json',{},[]),
    operation('unresolved_incidents','Read native unresolved public incidents. No authentication or external writes.','GET','/api/v2/incidents/unresolved.json',{},[]),
  ];
  if(config.api.service==='slack')return[
    operation('search_messages','Slack message search. Requires a user token with search:read. One result page; native API, not MCP.','GET','/search.messages',{query:text,count:limit,page:{...page,maximum:100},cursor,sort:{enum:['score','timestamp']},sort_dir:{enum:['asc','desc']}},['query']),
    operation('search_context','Slack real-time context search for an app with Slack AI features and the appropriate search scopes. No legacy/MCP retry on failure.','POST','/assistant.search.context',{query:text,limit:{...limit,maximum:20},cursor,context_channel_id:text,channel_types:{type:'array',items:{enum:['public_channel','private_channel','im','mpim']},maxItems:4},content_types:{type:'array',items:{enum:['messages','files','channels','users']},maxItems:4}},['query'],{},undefined,true),
    operation('channel_history','Read one Slack channel history page using explicit channel identity.','GET','/conversations.history',{channel:text,limit,cursor,oldest:cursor,latest:cursor},['channel']),
    operation('thread_replies','Read one Slack thread reply page.','GET','/conversations.replies',{channel:text,ts:text,limit,cursor},['channel','ts']),
    operation('list_channels','List one page of accessible Slack conversations.','GET','/conversations.list',{limit,cursor,exclude_archived:{type:'boolean'},types:text},[]),
    operation('get_user','Read a Slack user profile by explicit user ID.','GET','/users.info',{user:text},['user']),
    operation('post_message','Post the explicitly approved text to one Slack channel or thread. This is an external write.','POST','/chat.postMessage',{channel:text,text:{...text,maxLength:12000},thread_ts:cursor},['channel','text']),
  ];
  if(config.api.service==='zendesk')return[
    operation('list_organization_tickets','Read one Zendesk organization ticket page. Requires an organization ID; no cross-organization search.','GET','/api/v2/organizations/{organization_id}/tickets.json',{organization_id:remoteId,page,per_page:limit},['organization_id'],{organization_id:'path'}),
    operation('get_ticket','Read one Zendesk ticket by ID.','GET','/api/v2/tickets/{id}.json',{id:remoteId},['id'],{id:'path'}),
    operation('get_ticket_comments','Read one page of comments for an explicit Zendesk ticket.','GET','/api/v2/tickets/{id}/comments.json',{id:remoteId,page,per_page:limit},['id'],{id:'path'}),
    operation('search','Search Zendesk using the explicitly approved native search query. Results can include tickets, users or organizations according to the query.','GET','/api/v2/search.json',{query:text,page,per_page:limit,sort_by:{enum:['updated_at','created_at','priority','status','ticket_type']},sort_order:{enum:['asc','desc']}},['query']),
  ];
  if(config.api.service==='gong'){
    const gongId={type:'string',pattern:'^[0-9]{1,20}$'};
    return[
      operation('get_user','Read one exact native Gong user, including trusted authentication email.','GET','/v2/users/{id}',{id:gongId},['id'],{id:'path'}),
      operation('get_call','Read native metadata for one observed Gong call ID.','GET','/v2/calls/{id}',{id:gongId},['id'],{id:'path'}),
      operation('call_details','Read bounded native recorded-call metadata, CRM context and parties. This POST is read-only.','POST','/v2/calls/extensive',{filter:{type:'object'},contentSelector:{type:'object'},cursor},['filter','contentSelector'],{},undefined,true),
      operation('call_transcripts','Read transcripts for explicit native recorded-call IDs/date bounds. This POST is read-only.','POST','/v2/calls/transcript',{filter:{type:'object'},cursor},['filter'],{},undefined,true),
    ];
  }
  if(config.api.service==='salesforce'){
    const root=`/services/data/${config.api.version}`;
    const salesforceId={type:'string',pattern:'^(?:[A-Za-z0-9]{15}|[A-Za-z0-9]{18})$'};
    return[
      operation('current_user','Read the native credential owner and organization. Never accept a model-supplied self identity.','GET','/services/oauth2/userinfo',{},[]),
      operation('query','Read one bounded native SOQL result page. Dedicated CRM workflows derive their own allowlisted account/opportunity/team queries.','GET',`${root}/query`,{q:{...text,maxLength:4000}},['q']),
      operation('describe_account_team','Read active AccountTeamMember role choices from this instance.','GET',`${root}/sobjects/AccountTeamMember/describe`,{},[]),
      operation('assign_account_team','Create one explicitly confirmed native account-team membership. This is an external write.','POST',`${root}/sobjects/AccountTeamMember`,{AccountId:salesforceId,UserId:salesforceId,TeamMemberRole:{...text,maxLength:200},AccountAccessLevel:{enum:['Read']},OpportunityAccessLevel:{enum:['Read']},CaseAccessLevel:{enum:['Read']}},['AccountId','UserId','TeamMemberRole','AccountAccessLevel','OpportunityAccessLevel','CaseAccessLevel']),
      operation('remove_account_team','Delete one explicitly confirmed and native-verified self membership. This is an external write.','DELETE',`${root}/sobjects/AccountTeamMember/{id}`,{id:salesforceId},['id'],{id:'path'}),
    ];
  }
  const parts=config.repository?.split('/');
  if(parts?.length!==2||parts.some(part=>!part||part==='.'||part==='..'))throw new OperationError('OFE_API_REPOSITORY','Choose one valid GitHub repository for this API connection.');
  const root=`/repos/${parts.map(encodeURIComponent).join('/')}`;
  return[
    operation('list_issues','List one issue-list page from the configured repository. GitHub may also return pull request entries; inspect pull_request before treating a row as an issue.','GET',`${root}/issues`,{state:{enum:['open','closed','all']},per_page:limit,page,sort:{enum:['created','updated','comments']},direction:{enum:['asc','desc']},labels:cursor,since:cursor},[]),
    operation('get_issue','Read an explicit issue number in the configured repository.','GET',`${root}/issues/{issue_number}`,{issue_number:remoteId},['issue_number'],{issue_number:'path'}),
    operation('search_issues','Search one literal text phrase in the explicitly configured repository. Repository/is:issue scope is injected by the adapter, never accepted as query language.','GET','/search/issues',{query:{...text,maxLength:1000},per_page:limit,page},['query'],{query:'query'}),
    operation('list_issue_types','Read observed issue-type choices for the configured repository organization. User-owned repositories may not support organization issue types.','GET',`/orgs/${encodeURIComponent(parts[0]!)}/issue-types`,{},[]),
    operation('list_issue_comments','Read one page of comments for an issue in the configured repository.','GET',`${root}/issues/{issue_number}/comments`,{issue_number:remoteId,per_page:limit,page},['issue_number'],{issue_number:'path'}),
    operation('create_issue','Create the explicitly approved issue in the configured repository. This is an external write.','POST',`${root}/issues`,{title:{...text,maxLength:200},body:{type:'string',maxLength:12000},type:{...text,maxLength:100}},['title']),
    operation('add_issue_comment','Add the explicitly approved comment to one issue in the configured repository. This is an external write.','POST',`${root}/issues/{issue_number}/comments`,{issue_number:remoteId,body:{...text,maxLength:12000}},['issue_number','body'],{issue_number:'path'}),
  ];
}
