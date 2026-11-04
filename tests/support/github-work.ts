import {randomUUID} from 'node:crypto';
import {apiFixture} from './api';
import type {TestClient} from './server';

export async function githubWorkFixture(){
  const api=await apiFixture(),repository='synthetic-owner/workspace-work',self={id:101,login:'synthetic-self'},other={id:202,login:'synthetic-peer'},sha='a'.repeat(40);
  type Issue={number:number;title:string;html_url:string;repository_url:string;state:'open'|'closed';updated_at:string;closed_at:string|null;user:typeof self;assignees:(typeof self)[];pull_request?:Record<string,never>};
  const issue=(number:number,title:string,options:{pull?:boolean;authored?:boolean;assigned?:boolean;closed?:boolean}={}):Issue=>({number,title,html_url:`https://github.com/${repository}/${options.pull?'pull':'issues'}/${number}`,repository_url:`${api.url}/repos/${repository}`,state:options.closed?'closed':'open',updated_at:'2026-03-10T12:00:00.000Z',closed_at:options.closed?'2026-03-10T12:00:00.000Z':null,user:options.authored?self:other,assignees:options.assigned?[self]:[],...(options.pull?{pull_request:{}}:{})});
  let actor={...self},incomplete=false,wrongRepo=false,wrongSha=false,unavailable=false,omissions=new Set<number>();
  const issues=new Map<number,Issue>([
    [1,issue(1,'Synthetic assigned issue',{assigned:true})],[2,issue(2,'Synthetic own PR needs CI repair',{pull:true,authored:true})],
    [3,issue(3,'Synthetic unrelated issue')],[4,issue(4,'Synthetic requested PR review',{pull:true})],[9,issue(9,'Synthetic closed feedback issue',{closed:true})],
  ]);
  api.setHandler(request=>{
    const url=new URL(request.path,api.url),root=`/repos/${repository}`;
    if(unavailable)return{status:503,value:{error:'Synthetic native API unavailable'}};
    if(url.pathname==='/user')return{value:actor};
    if(url.pathname==='/search/issues'){
      const query=url.searchParams.get('q')??'',numbers=(query.includes('assignee:')?[1,3]:query.includes('author:')?[2]:[4]).filter(number=>!omissions.has(number));
      return{value:{total_count:incomplete?99:numbers.length,incomplete_results:incomplete,items:numbers.map(number=>{const value=issues.get(number)!;return wrongRepo?{...value,html_url:'https://github.com/different-owner/outside/issues/1'}:value;})}};
    }
    if(url.pathname===`${root}/releases`)return{value:[{name:'Synthetic release with explicit issue reference',tag_name:'v1.0.0',html_url:`https://github.com/${repository}/releases/tag/v1.0.0`,body:`Reviewed native release note reference: https://github.com/${repository}/issues/9`,published_at:'2026-03-11T12:00:00.000Z',draft:false,prerelease:false}]};
    const selected=url.pathname.match(new RegExp(`^${root}/(issues|pulls)/([0-9]+)$`));
    if(selected){
      const number=Number(selected[2]),value=issues.get(number);if(!value)return{status:404,value:{error:'Synthetic missing issue'}};
      if(selected[1]==='pulls'){const {pull_request:_,...pull}=value;void _;return{value:{...pull,requested_reviewers:number===4?[self]:[],draft:false,head:{sha},base:{repo:{full_name:repository}}}};}
      return{value};
    }
    if(url.pathname.endsWith(`/commits/${sha}/status`))return{value:{sha:wrongSha?'b'.repeat(40):sha,state:'failure',statuses:[{state:'failure'}]}};
    if(url.pathname.endsWith(`/commits/${sha}/check-runs`))return{value:{total_count:1,check_runs:[{head_sha:sha,status:'completed',conclusion:'failure'}]}};
    return{status:404,value:{error:'Unsupported synthetic responsibility read'}};
  });
  return{api,repository,self,issue,issues,setActor(value:typeof self){actor=value;},setSearchOmissions(value:number[]){omissions=new Set(value);},setIncomplete(value:boolean){incomplete=value;},setWrongRepo(value:boolean){wrongRepo=value;},setWrongSha(value:boolean){wrongSha=value;},setUnavailable(value:boolean){unavailable=value;},close:()=>api.close()};
}
export async function seedGitHubWork(client:TestClient,fixture:Awaited<ReturnType<typeof githubWorkFixture>>,options:{reminders?:boolean;feedbackChecks?:boolean}={}){
  const connectorId=randomUUID(),config={id:connectorId,label:'Synthetic responsibility API',kind:'api',url:fixture.api.url,repository:fixture.repository,keyMode:'stored',authMode:'token',enabled:true,allowedTools:['get_issue'],api:{service:'github',authentication:'bearer'}};
  const saved=await client.request(`/api/v1/connectors/${connectorId}`,'PUT',{config:{...config,enabled:false,allowedTools:[]},apiKey:'synthetic-github-work-token'});if(saved.status!==200)throw new Error('Synthetic native responsibility connection rejected.');
  await client.request(`/api/v1/connectors/${connectorId}/discoveries`,'POST');
  if((await client.request(`/api/v1/connectors/${connectorId}`,'PUT',{config})).status!==200)throw new Error('Synthetic reviewed native operation rejected.');
  const response=await client.request('/api/v1/github-work/sources','POST',{connectorId,expectedVersion:0,nativeReadsConfirmed:true,settings:{roles:['assigned','authored','review-requested'],perRole:20,pullChecks:5,reminders:options.reminders??true,feedbackChecks:options.feedbackChecks??false}});
  if(response.status!==201)throw new Error('Synthetic native source policy rejected.');
  const source=(await response.json()).value.find((row:{connectorId:string})=>row.connectorId===connectorId);return{source,config,connectorId};
}
