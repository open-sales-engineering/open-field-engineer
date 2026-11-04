import {createHash,randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {z} from 'zod';
import {accountSchema,connectorConfigSchema,engagementSchema,type Account,type RunRequest,type RunEvent} from '@ofe/contracts';
import {
  discoveryProfileInputSchema,discoveryProfileSchema,discoveryCandidateSchema,discoveryRecordSchema,
  discoveryWindowSchema,commercialSnapshotSchema,type DiscoveryProfileInput,type DiscoveryRecord,
} from '@ofe/contracts/domain';
import {WorkspaceRepository,sameConfigurationTarget} from './repository.js';
import {OperationError} from './errors.js';
import {requireWrite} from './database.js';
import {sourceField} from './source-fields.js';
import {CredentialResolver} from './credentials.js';
import {openExternalTools} from './connectors.js';
import {resolveInvocation,type ExposedTool} from './context.js';
import {CatalogService} from './catalog.js';

const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const normalize=(value:string)=>value.normalize('NFC').trim().replace(/\s+/g,' ').toLowerCase();
const emailList=z.array(z.email()).max(100);

export function matchCustomers(accounts:Account[],evidence:{title:string;participants:string[]}){
  const title=normalize(evidence.title);
  const domains=evidence.participants.map(value=>z.email().parse(value).toLowerCase().split('@')[1]);
  return accounts.filter(account=>
    [account.name,...account.aliases??[]].some(name=>normalize(name)===title)||
    (account.emailDomains??[]).some(domain=>domains.includes(domain.toLowerCase())),
  ).map(account=>account.id);
}
export function verifyCommercialSnapshot(input:unknown,accountIdentity:string){
  const source=commercialSnapshotSchema.parse(input);
  if(source.accountId!==accountIdentity||source.opportunities.some(row=>row.accountId!==accountIdentity))throw new OperationError('OFE_CRM_PARENT','Commercial evidence must prove the exact saved CRM account as parent of every opportunity.',502);
  if(new Set(source.opportunities.map(row=>row.id)).size!==source.opportunities.length)throw new OperationError('OFE_CRM_DUPLICATE','Duplicate opportunity identities cannot be valued twice.',502);
  const totals:Record<string,number>={};
  for(const opportunity of source.opportunities){
    if(opportunity.stage==='lost')continue;
    let amount=opportunity.amount;
    if(opportunity.milestones){
      amount=0;const seen=new Map<string,typeof opportunity.milestones[number]>();
      for(const milestone of opportunity.milestones){
        const previous=seen.get(milestone.id);
        if(previous){if(!isDeepStrictEqual(previous,milestone))throw new OperationError('OFE_CRM_MILESTONE','Conflicting versions of a milestone were returned.',502);continue;}
        seen.set(milestone.id,milestone);
        amount+=milestone.amount*(1-milestone.discountPercent/100)*milestone.yearDays/milestone.periodDays;
      }
    }
    const total=(totals[opportunity.currency]??0)+amount;
    if(!Number.isFinite(total)||total>1e12)throw new OperationError('OFE_CRM_VALUE','The verified value exceeded the commercial budget.',502);
    totals[opportunity.currency]=Math.round(total*100)/100;
  }
  return{...source,totals,verifiedAt:new Date().toISOString(),sourceHash:hash(source)};
}
export function normalizeDiscoveryRecords(profile:Pick<DiscoveryProfileInput,'purpose'|'mapping'|'accountId'>,input:unknown,accounts:Account[],window: {start:string;end:string},selfEmail:string,releaseTitle=''):DiscoveryRecord[]{
  discoveryWindowSchema.parse(window);
  const extracted=sourceField(input,profile.mapping.records);
  const rows=z.array(z.unknown()).max(500).parse(extracted);
  const seen=new Set<string>();const records:DiscoveryRecord[]=[];
  for(const raw of rows){
    const field=(name:keyof typeof profile.mapping)=>profile.mapping[name]===undefined?undefined:sourceField(raw,profile.mapping[name]!);
    const sourceId=z.union([z.string().min(1).max(500),z.number().int().nonnegative()]).parse(field('id')).toString();
    if(seen.has(sourceId))throw new OperationError('OFE_SOURCE_DUPLICATE','The source returned duplicate record identities. Narrow or correct its response.',502);
    seen.add(sourceId);
    const snapshot=['crm-commercial','release-contact','service-catalog'].includes(profile.purpose);
    const occurredAt=z.iso.datetime({offset:true}).parse(field('occurredAt')===undefined&&snapshot?new Date().toISOString():field('occurredAt'));
    if(!snapshot&&(Date.parse(occurredAt)<Date.parse(window.start)||Date.parse(occurredAt)>=Date.parse(window.end)))continue;
    const title=z.string().trim().min(1).max(200).parse(field('title'));
    const content=field('content')===undefined?'':z.string().max(250_000).parse(field('content'));
    const participants=field('participants')===undefined?[]:emailList.parse(field('participants'));
    const requester=field('requester')===undefined?undefined:z.email().parse(field('requester')).toLowerCase();
    const accountIds=matchCustomers(accounts,{title,participants:[...participants,...requester?[requester]:[]]});
    if(profile.accountId&&!accountIds.includes(profile.accountId)&&!['crm-commercial','release-contact','service-catalog'].includes(profile.purpose))continue;
    if(['inbox','chat-request','reminder','issue-work'].includes(profile.purpose)){
      const recipients=emailList.parse(field('recipients'));
      if(!recipients.some(value=>value.toLowerCase()===selfEmail.toLowerCase())||field('actionable')!==true)continue;
      if(!requester||content.trim().length<12)throw new OperationError('OFE_SOURCE_EVIDENCE','Actionable messages require an observed requester and meaningful original content.',502);
      if(field('copied')===true||/(?:forwarded message|begin forwarded|^>\s)/im.test(content))continue;
      if(['inbox','chat-request'].includes(profile.purpose)&&!accounts.some(account=>accountIds.includes(account.id)&&account.emailDomains?.includes(requester.split('@')[1]!)))continue;
    }
    if(['transcript','call-intelligence','career-evidence'].includes(profile.purpose)&&content.trim().length<12)throw new OperationError('OFE_SOURCE_EVIDENCE','This source must return meaningful observed text, not an empty result.',502);
    if(profile.purpose==='prep-context'&&(content.trim().length<12||field('public')!==true||field('private')===true||field('isDirect')===true||field('copied')===true))throw new OperationError('OFE_GENERATION_PRIVATE','Preparation sources require meaningful original, explicitly non-private/non-direct evidence. Unknown privacy and copies are not shareable defaults.',403);
    if(profile.purpose==='meeting'&&(!field('end')||!participants.length))throw new OperationError('OFE_MEETING_EVIDENCE','Meeting inventory requires an observed end time and participants.',502);
    if(profile.purpose==='release-contact'){
      const url=z.url().parse(field('url'));const parsed=URL.parse(url);
      const declaredPublic=field('public')===true||field('private')===false&&(field('isChannel')===true||field('channelType')==='public_channel');
      if(!declaredPublic||field('isDirect')===true||['im','dm','mpim','private_channel','private_group'].includes(String(field('channelType')))||field('copied')===true||!parsed||parsed.protocol!=='https:'||parsed.username||parsed.password||/\/archives\/D[A-Z0-9]+/i.test(parsed.pathname))throw new OperationError('OFE_PUBLIC_CONTACT','Contact discovery requires an explicitly public, original HTTPS source. Private, direct or ambiguous channels are not admitted.',403);
    }
    const ownerValue=field('owner'),dependencyValue=field('dependencies');
    if(profile.purpose==='service-catalog'&&!(typeof ownerValue==='string'&&ownerValue.trim())&&!(Array.isArray(dependencyValue)&&dependencyValue.length))throw new OperationError('OFE_SERVICE_CATALOG','The source returned no observed service owner or dependencies.',502);
    const account=accounts.find(row=>row.id===profile.accountId);
    const commercial=profile.purpose==='crm-commercial'?verifyCommercialSnapshot(field('commercial'),account?.crm?.accountId??''):undefined;
    const record=discoveryRecordSchema.parse({
      sourceId,title,content,occurredAt,participants,requester,accountIds:commercial&&account?[account.id]:accountIds,
      end:field('end'),url:field('url'),meetingId:field('meetingId'),commercial,
      owner:field('owner'),dependencies:field('dependencies'),public:['release-contact','prep-context'].includes(profile.purpose)?true:undefined,
      rankScore:profile.purpose==='release-contact'?(releaseTitle.toLowerCase().match(/[a-z0-9]{3,}/g)??[]).filter(term=>!['the','and','for','with','release','preview','public','private','available'].includes(term)).reduce((score,term)=>score+(`${title} ${content}`.toLowerCase().includes(term)?1:0),0):undefined,
    });
    if(record.end&&Date.parse(record.end)<=Date.parse(record.occurredAt))throw new OperationError('OFE_MEETING_RANGE','The meeting end must follow its start.',502);
    records.push(record);
  }
  return profile.purpose==='release-contact'?records.toSorted((a,b)=>(b.rankScore??0)-(a.rankScore??0)||a.sourceId.localeCompare(b.sourceId)):records;
}

export class DiscoveryService{
  constructor(readonly repository:WorkspaceRepository){}
  async profiles(){return this.repository.transaction(async client=>(await client.query('SELECT id,body,version FROM discovery_profiles WHERE workspace_id=$1 AND user_id=$2 ORDER BY id',[this.repository.principal.workspaceId,this.repository.principal.user.id])).rows.map(row=>discoveryProfileSchema.parse({...row.body,id:row.id,version:row.version})));}
  async list(){
    return this.repository.transaction(async client=>{
      const profiles=(await client.query('SELECT id,body,version FROM discovery_profiles WHERE workspace_id=$1 AND user_id=$2 ORDER BY id',[this.repository.principal.workspaceId,this.repository.principal.user.id])).rows.map(row=>discoveryProfileSchema.parse({...row.body,id:row.id,version:row.version}));
      const candidates=(await client.query('SELECT * FROM discovery_candidates WHERE workspace_id=$1 AND user_id=$2 ORDER BY created_at DESC,id LIMIT 500',[this.repository.principal.workspaceId,this.repository.principal.user.id])).rows.map(row=>discoveryCandidateSchema.parse({id:row.id,profileId:row.profile_id,purpose:row.body.purpose,record:row.body.record,version:row.version,status:row.status,createdAt:new Date(row.created_at).toISOString(),targetId:row.target_id??undefined}));
      return{profiles,candidates};
    });
  }
  async save(input:unknown){
    requireWrite(this.repository.principal);
    const data=discoveryProfileInputSchema.parse(input);
    const connector=await this.repository.getConnector(data.connectorId);
    if(!connector||!['api','mcp','issues'].includes(connector.kind)||!connector.enabled||!connector.allowedTools.includes(data.toolName))throw new OperationError('OFE_SOURCE_TOOL','Choose one enabled, reviewed source operation.',409);
    const catalog=(await this.repository.configurations()).find(row=>row.id===connector.id)?.discovered_tools;
    const tool=catalog?.find(raw=>z.object({name:z.string()}).parse(raw).name===data.toolName);
    if(!tool||!z.object({readOnlyHint:z.boolean()}).parse(tool).readOnlyHint)throw new OperationError('OFE_SOURCE_READ','Discovery accepts only explicitly reviewed, declared read-only operations.',403);
    const workspace=await this.repository.snapshot();
    if(data.accountId&&!workspace.accounts.some(row=>row.id===data.accountId))throw new OperationError('OFE_NOT_FOUND','The selected source customer is unavailable.',404);
    if(data.callId&&!workspace.engagements.some(row=>row.id===data.callId&&(!data.accountId||row.accountId===data.accountId)))throw new OperationError('OFE_SOURCE_CALL','The target call does not belong to this customer.',409);
    if(data.releaseId&&!(await this.repository.transaction(client=>client.query('SELECT 1 FROM product_releases WHERE workspace_id=$1 AND id=$2',[this.repository.principal.workspaceId,data.releaseId]))).rowCount)throw new OperationError('OFE_NOT_FOUND','The target release is unavailable in this workspace.',404);
    if(data.purpose==='crm-commercial'&&!workspace.accounts.some(row=>row.id===data.accountId&&row.crm?.connectorId===connector.id&&row.crm.verifiedAt))throw new OperationError('OFE_CRM_PIN','Verify and apply this customer’s CRM identity on the same connection first.',409);
    await this.repository.transaction(async client=>{
      const current=await client.query('SELECT body,version FROM discovery_profiles WHERE workspace_id=$1 AND user_id=$2 AND id=$3 FOR UPDATE',[this.repository.principal.workspaceId,this.repository.principal.user.id,data.id]);
      if((current.rows[0]?.version??0)!==data.expectedVersion)throw new OperationError('OFE_SOURCE_STALE','The source profile changed. Reload before saving.',409);
      if(current.rowCount&&current.rows[0]?.body.purpose!==data.purpose)throw new OperationError('OFE_SOURCE_PURPOSE','A reviewed source cannot change purpose. Create a new profile.',409);
      await client.query('INSERT INTO discovery_profiles(workspace_id,user_id,id,connector_id,account_id,body,release_id) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(workspace_id,user_id,id) DO UPDATE SET connector_id=excluded.connector_id,account_id=excluded.account_id,body=excluded.body,release_id=excluded.release_id,version=discovery_profiles.version+1',[this.repository.principal.workspaceId,this.repository.principal.user.id,data.id,data.connectorId,data.accountId??null,{...data,expectedVersion:undefined,targetHash:hash(connector)},data.releaseId??null]);
      if(current.rowCount)await client.query("UPDATE discovery_candidates SET status='dismissed',version=version+1 WHERE workspace_id=$1 AND user_id=$2 AND profile_id=$3 AND status='pending'",[this.repository.principal.workspaceId,this.repository.principal.user.id,data.id]);
    },true);
    return this.list();
  }
  async prepare(request:RunRequest){
    requireWrite(this.repository.principal);
    if(!request.discovery)throw new OperationError('OFE_SOURCE_REQUEST','Choose a saved source and bounded discovery window.');
    const window=discoveryWindowSchema.parse({start:request.discovery.start,end:request.discovery.end});
    const profile=(await this.list()).profiles.find(row=>row.id===request.discovery!.profileId);
    if(!profile||profile.version!==request.discovery.expectedVersion)throw new OperationError('OFE_SOURCE_STALE','The source profile changed. Reload before scanning.',409);
    const config=await this.repository.getConnector(profile.connectorId);
    if(!config?.enabled||!config.allowedTools.includes(profile.toolName))throw new OperationError('OFE_SOURCE_TOOL','The source connection or reviewed operation is unavailable.',409);
    const saved=await this.repository.transaction(async client=>(await client.query('SELECT body,incarnation FROM discovery_profiles WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[this.repository.principal.workspaceId,this.repository.principal.user.id,profile.id])).rows[0]);
    if(saved?.body.targetHash!==hash(config))throw new OperationError('OFE_SOURCE_TARGET','This connection changed after source review. Review and save the source against its current target before scanning.',409);
    const secret=await this.repository.transaction(async client=>(await client.query("SELECT ciphertext FROM credentials WHERE workspace_id=$1 AND user_id=$2 AND owner_id=$3 AND slot='api-key'",[this.repository.principal.workspaceId,this.repository.principal.user.id,config.id])).rows[0]);
    const workspace=await this.repository.snapshot();
    const account=workspace.accounts.find(row=>row.id===profile.accountId);
    const call=workspace.engagements.find(row=>row.id===profile.callId);
    const release=profile.releaseId?await this.repository.transaction(async client=>(await client.query('SELECT body,metadata,version FROM product_releases WHERE workspace_id=$1 AND id=$2',[this.repository.principal.workspaceId,profile.releaseId])).rows[0]):undefined;
    if(profile.releaseId&&!release)throw new OperationError('OFE_NOT_FOUND','The discovery release was removed.',404);
    if(release?.metadata.discoverySuppressed)throw new OperationError('OFE_RELEASE_SUPPRESSED','Discovery was explicitly cleared for this release. Review and re-enable it before another scan.',409);
    const args:Record<string,unknown>={...profile.extraArguments};
    for(const[key,binding]of Object.entries(profile.bindings)){
      const value=binding==='start'?window.start:binding==='end'?window.end:binding==='selfEmail'?this.repository.principal.user.email:binding==='accountIdentity'?account?.crm?.accountId:binding==='releaseTitle'?release?.body.title:call?.calendarSource?.meetingIdentity??call?.meetingUrl;
      if(value===undefined)throw new OperationError('OFE_SOURCE_BINDING',`The saved ${binding} binding is unavailable. No source call was made.`,409);
      args[key]=value;
    }
    return{profile,profileGeneration:z.uuid().parse(saved.incarnation),credentialHash:hash(secret?.ciphertext??config.keyMode),config,account,accounts:workspace.accounts,call,args,window,accountHash:account?hash(account):undefined,releaseHash:release?hash(release):undefined,releaseTitle:release?z.string().parse(release.body.title):''};
  }
  async read(request:RunRequest,context:Awaited<ReturnType<DiscoveryService['prepare']>>,signal:AbortSignal,approve:(tool:ExposedTool,args:Record<string,unknown>,signal:AbortSignal)=>Promise<void>){
    const session=await openExternalTools([{...context.config,allowedTools:[context.profile.toolName]}],new CredentialResolver(this.repository),signal);
    try{
      const selected=session.tools[0];if(!selected)throw new OperationError('OFE_SOURCE_TOOL','The saved discovery operation is unavailable.',409);
      const{tool,argumentsValue}=await resolveInvocation(selected,context.args,signal);
      if(!tool.readOnlyHint)throw new OperationError('OFE_SOURCE_READ','The live resolved source operation is not declared read-only.',403);
      await approve(tool,argumentsValue,signal);
      const current=await this.prepare(request);
      if(!isDeepStrictEqual(current.profile,context.profile)||current.profileGeneration!==context.profileGeneration||current.credentialHash!==context.credentialHash||current.accountHash!==context.accountHash||current.releaseHash!==context.releaseHash)throw new OperationError('OFE_SOURCE_STALE','The source or original credential changed while approval was pending.',409);
      signal.throwIfAborted();const output=await tool.execute(argumentsValue,signal);
      if(Buffer.byteLength(output)>500_000)throw new OperationError('OFE_SOURCE_LIMIT','The source response exceeded 500 KB. Narrow its window.',413);
      signal.throwIfAborted();return output;
    }finally{await session.close();}
  }
  async complete(request:RunRequest,context:Awaited<ReturnType<DiscoveryService['prepare']>>,output:string){
    let parsed:unknown;try{parsed=JSON.parse(output);}catch{throw new OperationError('OFE_SOURCE_JSON','The discovery source did not return structured JSON. No candidates were saved.',502);}
    const records=normalizeDiscoveryRecords(context.profile,parsed,context.accounts,context.window,this.repository.principal.user.email,context.releaseTitle);
    const current=await this.prepare(request);
    if(!sameConfigurationTarget(current.config,context.config)||!isDeepStrictEqual(current.profile,context.profile)||current.profileGeneration!==context.profileGeneration||current.credentialHash!==context.credentialHash||current.accountHash!==context.accountHash||current.releaseHash!==context.releaseHash)throw new OperationError('OFE_SOURCE_STALE','The source target, credential, customer or release changed during discovery.',409);
    await this.repository.transaction(async client=>{
      const job=await client.query("SELECT 1 FROM jobs WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND status='running' AND cancellation_requested=false AND lease_expires_at>now() FOR UPDATE",[this.repository.principal.workspaceId,this.repository.principal.user.id,request.runId]);
      if(!job.rowCount)throw new OperationError('OFE_CANCELLED','The discovery task was cancelled. No candidates were saved.',409);
      const profile=await client.query('SELECT version,incarnation FROM discovery_profiles WHERE workspace_id=$1 AND user_id=$2 AND id=$3 FOR SHARE',[this.repository.principal.workspaceId,this.repository.principal.user.id,context.profile.id]);
      if(profile.rows[0]?.version!==context.profile.version||profile.rows[0]?.incarnation!==context.profileGeneration)throw new OperationError('OFE_SOURCE_STALE','The source changed before candidate persistence.',409);
      for(const record of records)await client.query(`INSERT INTO discovery_candidates(workspace_id,user_id,id,profile_id,source_id,body) VALUES($1,$2,$3,$4,$5,$6)
        ON CONFLICT(workspace_id,user_id,profile_id,source_id) DO UPDATE SET body=excluded.body,status='pending',version=discovery_candidates.version+1,target_id=NULL
        WHERE excluded.body->>'purpose' IN ('release-contact','service-catalog','crm-commercial') AND discovery_candidates.body->>'fingerprint' IS DISTINCT FROM excluded.body->>'fingerprint'`,
      [this.repository.principal.workspaceId,this.repository.principal.user.id,randomUUID(),context.profile.id,record.sourceId,{purpose:context.profile.purpose,record,profileVersion:context.profile.version,releaseHash:context.releaseHash,fingerprint:hash({id:record.sourceId,title:record.title,content:record.content,url:record.url,owner:record.owner,dependencies:record.dependencies,public:record.public,commercialHash:record.commercial?.sourceHash}),accountHashes:Object.fromEntries(context.accounts.filter(account=>record.accountIds.includes(account.id)).map(account=>[account.id,hash(account)]))}]);
      await client.query("UPDATE jobs SET status='completed',result=$4,progress=$5 WHERE workspace_id=$1 AND user_id=$2 AND id=$3",[this.repository.principal.workspaceId,this.repository.principal.user.id,request.runId,{profileId:context.profile.id,count:records.length,window:context.window},`${records.length} observed source candidates ready for review`]);
    },true);
  }
  async review(id:string,input:unknown){
    requireWrite(this.repository.principal);
    const decision=z.object({expectedVersion:z.number().int().positive(),action:z.enum(['apply','dismiss']),accountId:z.uuid().optional(),allowSameDay:z.boolean().default(false)}).strict().parse(input);
    await this.repository.transaction(async client=>{
      const rows=await client.query('SELECT c.*,p.body AS profile,p.version AS profile_version FROM discovery_candidates c JOIN discovery_profiles p ON p.workspace_id=c.workspace_id AND p.user_id=c.user_id AND p.id=c.profile_id WHERE c.workspace_id=$1 AND c.user_id=$2 AND c.id=$3 FOR UPDATE OF c,p',[this.repository.principal.workspaceId,this.repository.principal.user.id,id]);
      const row=rows.rows[0];
      if(!row||row.version!==decision.expectedVersion||row.status!=='pending'||row.body.profileVersion!==row.profile_version)throw new OperationError('OFE_SOURCE_STALE','This source suggestion changed or was already reviewed.',409);
      const record=discoveryRecordSchema.parse(row.body.record);
      const profile=discoveryProfileSchema.parse({...row.profile,version:row.profile_version});
      let targetId:string|undefined;
      if(decision.action==='apply'){
        if(profile.purpose==='prep-context')throw new OperationError('OFE_GENERATION_SCOPE','Use this preparation source inside a separately confirmed call-preparation or follow-up drafting run. It is not a call/transcript import.',403);
        const target=await client.query('SELECT body FROM configurations WHERE workspace_id=$1 AND user_id=$2 AND id=$3 FOR SHARE',[this.repository.principal.workspaceId,this.repository.principal.user.id,profile.connectorId]);
        if(!target.rowCount||hash(connectorConfigSchema.parse(target.rows[0]?.body))!==row.profile.targetHash)throw new OperationError('OFE_SOURCE_TARGET','The source connection changed since review. Review and scan its current target.',409);
        let account:Account|undefined;
        const accountId=decision.accountId??(record.accountIds.length===1?record.accountIds[0]:undefined);
        if(!['reminder','issue-work','career-evidence','release-contact','service-catalog'].includes(profile.purpose)){
          if(!accountId||!record.accountIds.includes(accountId))throw new OperationError('OFE_SOURCE_CUSTOMER','Choose one observed customer. Ambiguous matches are never silently duplicated.',409);
          const accounts=await client.query('SELECT body FROM accounts WHERE workspace_id=$1 AND id=$2 FOR UPDATE',[this.repository.principal.workspaceId,accountId]);
          if(!accounts.rowCount)throw new OperationError('OFE_NOT_FOUND','The matched customer was deleted.',404);
          account=accountSchema.parse(accounts.rows[0]?.body);
          if(hash(account)!==row.body.accountHashes?.[account.id])throw new OperationError('OFE_SOURCE_STALE','The customer changed after discovery. Scan current evidence again.',409);
        }
        const now=new Date().toISOString();targetId=randomUUID();
        if(profile.purpose==='meeting'){
          const day=record.occurredAt.slice(0,10);
          if(!decision.allowSameDay&&(await client.query("SELECT 1 FROM entries WHERE workspace_id=$1 AND kind='engagement' AND account_id=$2 AND body->>'date'=$3 LIMIT 1",[this.repository.principal.workspaceId,account!.id,day])).rowCount)throw new OperationError('OFE_CALL_DUPLICATE','This customer already has a call on that day. Review it or explicitly allow a separate same-day call.',409);
          const body=engagementSchema.parse({id:targetId,accountId:account!.id,title:record.title,kind:'discovery',date:day,status:Date.parse(record.occurredAt)>Date.now()?'scheduled':'completed',notes:record.content,durationMinutes:Math.min(1440,Math.round((Date.parse(record.end!)-Date.parse(record.occurredAt))/60000)),attendees:record.participants.map(email=>({name:email,email})),meetingUrl:record.url,createdAt:now,updatedAt:now});
          await client.query("INSERT INTO entries(workspace_id,id,kind,account_id,body,created_by) VALUES($1,$2,'engagement',$3,$4,$5)",[this.repository.principal.workspaceId,targetId,account!.id,body,this.repository.principal.user.id]);
          await new CatalogService(this.repository).assignActivityWith(client,account!.id,day);
        }else if(profile.purpose==='transcript'||profile.purpose==='call-intelligence'){
          if(!profile.callId)throw new OperationError('OFE_SOURCE_CALL','Select a saved call before attaching remote transcript evidence.');
          const calls=await client.query("SELECT body FROM entries WHERE workspace_id=$1 AND id=$2 AND kind='engagement' AND account_id=$3 FOR UPDATE",[this.repository.principal.workspaceId,profile.callId,account!.id]);
          if(!calls.rowCount)throw new OperationError('OFE_SOURCE_CALL','The transcript target call was deleted or reassigned.',409);
          const call=engagementSchema.parse(calls.rows[0]?.body);
          if(call.date!==record.occurredAt.slice(0,10)||!record.participants.some(email=>account!.emailDomains?.includes(email.split('@')[1]!)))throw new OperationError('OFE_TRANSCRIPT_SCOPE','Remote transcript date and participant domains must prove the selected call/customer.',409);
          await client.query("INSERT INTO call_transcripts(workspace_id,id,call_id,account_id,content,content_hash,source_type,source_ref,created_by) VALUES($1,$2,$3,$4,$5,$6,'mcp',$7,$8) ON CONFLICT(workspace_id,call_id,content_hash) DO NOTHING",[this.repository.principal.workspaceId,targetId,profile.callId,account!.id,record.content,createHash('sha256').update(record.content).digest('hex'),record.url??record.sourceId,this.repository.principal.user.id]);
        }else if(profile.purpose==='inbox'||profile.purpose==='chat-request'){
          const fingerprint=hash({profile:profile.id,source:record.sourceId,account:account!.id});
          await client.query("INSERT INTO customer_followups(workspace_id,id,account_id,body,source_quote,source_fingerprint,created_by) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING",[this.repository.principal.workspaceId,targetId,account!.id,{title:record.title,body:'',status:'pending',channel:profile.purpose==='inbox'?'email':'slack',tasks:[],sourceRef:record.url??record.sourceId,requester:record.requester,recipient:record.requester},record.content,fingerprint,this.repository.principal.user.id]);
        }else if(profile.purpose==='reminder'||profile.purpose==='issue-work'){
          const sourceRef=`discovery:${profile.id}:${record.sourceId}`;
          if((await client.query('SELECT 1 FROM reminder_tombstones WHERE workspace_id=$1 AND user_id=$2 AND source_ref=$3',[this.repository.principal.workspaceId,this.repository.principal.user.id,sourceRef])).rowCount)throw new OperationError('OFE_REMINDER_FORGOTTEN','This source was deliberately deleted and remains suppressed.',409);
          await client.query("INSERT INTO internal_reminders(workspace_id,user_id,id,body,priority,status,position,source_ref) VALUES($1,$2,$3,$4,'medium','open',0,$5) ON CONFLICT DO NOTHING",[this.repository.principal.workspaceId,this.repository.principal.user.id,targetId,{title:record.title,description:record.content.slice(0,4000),priority:'medium',status:'open',sourceRef},sourceRef]);
        }else if(profile.purpose==='career-evidence'){
          await client.query("INSERT INTO career_records(workspace_id,user_id,id,kind,body) VALUES($1,$2,$3,'source',$4)",[this.repository.principal.workspaceId,this.repository.principal.user.id,targetId,{title:record.title,content:record.content.slice(0,40000),sourceType:'external',url:record.url??'',occurredAt:record.occurredAt.slice(0,10)}]);
        }else if(profile.purpose==='crm-commercial'){
          if(!record.commercial||account!.crm?.accountId!==record.commercial.accountId)throw new OperationError('OFE_CRM_PIN','The verified commercial snapshot no longer matches this account identity.',409);
          await client.query('UPDATE accounts SET body=body||$3::jsonb,updated_at=now() WHERE workspace_id=$1 AND id=$2',[this.repository.principal.workspaceId,account!.id,JSON.stringify({commercial:record.commercial,updatedAt:now})]);
          targetId=account!.id;
        }else{
          const release=(await client.query('SELECT body,metadata,version FROM product_releases WHERE workspace_id=$1 AND id=$2 FOR UPDATE',[this.repository.principal.workspaceId,profile.releaseId])).rows[0];
          if(!release||release.metadata.discoverySuppressed||hash(release)!==row.body.releaseHash)throw new OperationError('OFE_RELEASE_STALE','The release changed or discovery was cleared after this source read.',409);
          const metadata={...release.metadata,...record.owner?{owner:record.owner}:{},...profile.purpose==='release-contact'?{contactUrl:record.url}:{},...record.dependencies?{serviceDependencies:record.dependencies}:{},metadataEvidence:[...(release.metadata.metadataEvidence??[]),{sourceId:record.sourceId,url:record.url,fetchedAt:new Date(row.created_at).toISOString()}].slice(-20)};
          await client.query('UPDATE product_releases SET metadata=$3,version=version+1,updated_at=now() WHERE workspace_id=$1 AND id=$2',[this.repository.principal.workspaceId,profile.releaseId,metadata]);
          targetId=profile.releaseId;
        }
      }
      await client.query('UPDATE discovery_candidates SET status=$4,target_id=$5,version=version+1 WHERE workspace_id=$1 AND user_id=$2 AND id=$3',[this.repository.principal.workspaceId,this.repository.principal.user.id,id,decision.action==='apply'?'applied':'dismissed',targetId??null]);
      await client.query('INSERT INTO audit_events(workspace_id,user_id,action,target_id,metadata) VALUES($1,$2,$3,$4,$5)',[this.repository.principal.workspaceId,this.repository.principal.user.id,`discovery.${decision.action}`,id,{purpose:profile.purpose,targetId}]);
    },true);
    return this.list();
  }
}

export class DiscoveryRunner{
  private readonly controller=new AbortController();
  constructor(readonly service:DiscoveryService,readonly request:RunRequest,readonly emit:(event:RunEvent)=>Promise<void>,readonly approve:(tool:ExposedTool,args:Record<string,unknown>,signal:AbortSignal)=>Promise<void>){}
  cancelAll(){this.controller.abort();}
  invalidateRecord(id:string){if(id===this.request.accountId)this.cancelAll();}
  invalidateProvider(){}
  invalidateConnector(id:string){if(this.request.connectorIds.includes(id))this.cancelAll();}
  async run(request:RunRequest){
    const context=await this.service.prepare(request);
    const signal=AbortSignal.any([this.controller.signal,AbortSignal.timeout(300_000)]);
    await this.emit({runId:request.runId,type:'progress',message:`Reading the bounded ${context.profile.purpose} source...`});
    const output=await this.service.read(request,context,signal,this.approve);
    signal.throwIfAborted();await this.service.complete(request,context,output);
  }
}
