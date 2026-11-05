import {z} from 'zod';
import {randomUUID} from 'node:crypto';
import {apiFixture} from './api';
import type {TestClient} from './server';

export async function nativeFixture(){
  const api=await apiFixture(),account='001000000000001',user='005000000000001',organization='00D000000000001',member='01M000000000001';
  type Member={Id:string;AccountId:string;UserId:string;TeamMemberRole:string};
  type Issue={number:number;title:string;html_url:string;state:string;body:string;type?:{name:string};pull_request?:unknown};
  let members:Member[]=[],issues:Issue[]=[],wrongParent=false,uncertain=false;
  const comments:{id:number;html_url:string;body:string}[]=[];
  const issue=(number:number,title:string,body='',type?:string):Issue=>({number,title,body,state:'open',html_url:`https://github.com/synthetic-owner/workspace-notes/issues/${number}`,...type?{type:{name:type}}:{}});
  api.setHandler(request=>{
    const url=new URL(request.path,api.url),q=url.searchParams.get('q')??'';
    if(url.pathname==='/services/oauth2/userinfo')return{value:{user_id:user,organization_id:organization,email:'synthetic-native-owner@example.test'}};
    if(url.pathname.endsWith('/AccountTeamMember/describe'))return{value:{fields:[{name:'TeamMemberRole',picklistValues:[{value:'Synthetic partner',active:true},{value:'Synthetic observer',active:true},{value:'Inactive synthetic role',active:false}]}]}};
    if(url.pathname.endsWith('/query')){
      if(q.includes('FROM AccountTeamMember'))return{value:{done:true,records:members}};
      if(q.includes('FROM Opportunity'))return{value:{done:true,records:[{Id:'006000000000001',AccountId:wrongParent?'001000000000002':account,Amount:1500,CurrencyIsoCode:'EUR',IsClosed:false,IsWon:false}]}};
      return{value:{done:true,records:[{Id:account,Name:'Synthetic native customer',Website:'https://synthetic-customer.example.test'}]}};
    }
    if(request.method==='POST'&&url.pathname.endsWith('/AccountTeamMember')){
      const body=z.object({AccountId:z.string(),UserId:z.string(),TeamMemberRole:z.string()}).parse(request.body);
      members=[...members,{Id:member,...body}];return uncertain?{status:500,value:{error:'Synthetic uncertain write'}}:{value:{id:member,success:true,errors:[]}};
    }
    if(request.method==='DELETE'&&url.pathname.endsWith(`/AccountTeamMember/${member}`)){members=[];return{status:204,value:null};}
    if(url.pathname==='/orgs/synthetic-owner/issue-types')return{value:[{name:'Bug'},{name:'Feature'},{name:'Task'}]};
    if(url.pathname==='/search/issues')return{value:{incomplete_results:false,total_count:issues.length,items:issues}};
    if(url.pathname==='/repos/synthetic-owner/workspace-notes/issues'&&request.method==='POST'){
      const body=z.object({title:z.string(),body:z.string(),type:z.string().optional()}).parse(request.body);
      const created=issue(issues.length+101,body.title,body.body,body.type);issues.push(created);
      return uncertain?{status:500,value:{error:'Synthetic uncertain issue'}}:{status:201,value:created};
    }
    if(url.pathname==='/repos/synthetic-owner/workspace-notes/issues/7/comments'){
      if(request.method==='GET')return{value:comments};
      const body=z.object({body:z.string()}).parse(request.body),id=comments.length+500;
      const comment={id,body:body.body,html_url:`https://github.com/synthetic-owner/workspace-notes/issues/7#issuecomment-${id}`};comments.push(comment);
      return uncertain?{status:500,value:{error:'Synthetic uncertain comment'}}:{status:201,value:comment};
    }
    if(url.pathname==='/repos/synthetic-owner/workspace-notes/issues/7')return{value:issue(7,'Synthetic customer account plan')};
    return{status:404,value:{error:'Unsupported synthetic native operation'}};
  });
  return{api,account,user,organization,member,comments,get members(){return members;},get issues(){return issues;},
    setWrongParent(value:boolean){wrongParent=value;},setUncertain(value:boolean){uncertain=value;},
    setMembers(value:Member[]){members=value;},setIssues(value:Issue[]){issues=value;},issue,
    close:()=>api.close(),
  };
}
export async function seedNativeConnections(client:TestClient,fixture:Awaited<ReturnType<typeof nativeFixture>>){
  const accountId=randomUUID(),salesforceId=randomUUID(),githubId=randomUUID();
  await client.request('/api/v1/workspace/mutations','POST',{type:'save-account',id:accountId,name:'Synthetic native customer',industry:'',website:'',notes:''});
  for(const [id,service,repository,version,allowedTools]of[
    [salesforceId,'salesforce',undefined,'v66.0',['current_user','query','describe_account_team','assign_account_team','remove_account_team']],
    [githubId,'github','synthetic-owner/workspace-notes',undefined,['get_issue','search_issues','list_issue_types','create_issue','add_issue_comment','list_issue_comments']],
  ]as const){
    const config={id,label:`Synthetic ${service} native API`,kind:'api',url:fixture.api.url,repository,keyMode:'stored',authMode:'token',enabled:false,allowedTools:[] as string[],api:{service,authentication:'bearer',version}};
    const saved=await client.request(`/api/v1/connectors/${id}`,'PUT',{config,apiKey:'synthetic-native-token'});if(saved.status!==200)throw new Error(`Synthetic native configuration rejected: ${JSON.stringify(await saved.json())}`);
    await client.request(`/api/v1/connectors/${id}/discoveries`,'POST');
    const enabled=await client.request(`/api/v1/connectors/${id}`,'PUT',{config:{...config,enabled:true,allowedTools:[...allowedTools]}});if(enabled.status!==200)throw new Error('Synthetic native tool grants rejected.');
  }
  return{accountId,salesforceId,githubId};
}
