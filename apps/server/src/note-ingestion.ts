import {createHash} from 'node:crypto';
import {z} from 'zod';
import {engagementSchema,type RunRequest,type RunEvent} from '@ofe/contracts';
import {noteScanRequestSchema} from '@ofe/contracts/domain';
import {WorkspaceRepository} from './repository.js';
import {requireWrite} from './database.js';
import {OperationError,appError,logFailure} from './errors.js';
import {VaultService} from './vault.js';
import {CallService,extractionPolicy} from './calls.js';
import {CustomizationService} from './customization.js';
import {CredentialResolver} from './credentials.js';
import {MemoryService} from './memory.js';
import {requestCompletion} from './providers.js';
import {NotificationService} from './experience.js';

const hash=(value:string)=>createHash('sha256').update(value).digest('hex');
export class NoteIngestionService{
  constructor(readonly repository:WorkspaceRepository){}
  async scaffold(callId:string,input:unknown){
    requireWrite(this.repository.principal);
    const data=z.object({expectedCallUpdatedAt:z.iso.datetime(),confirm:z.literal(true)}).strict().parse(input);
    const workspace=await this.repository.snapshot(),call=workspace.engagements.find(row=>row.id===callId),settings=await new CustomizationService(this.repository).get();
    if(!call||call.updatedAt!==data.expectedCallUpdatedAt||call.notesDocumentId)throw new OperationError('OFE_NOTE_STALE','The call changed or already has notes. Inspect or relink the existing document instead.',409);
    const account=workspace.accounts.find(row=>row.id===call.accountId);
    if(!account)throw new OperationError('OFE_NOT_FOUND','The call customer no longer exists.',404);
    const values:Record<string,string>={callTitle:call.title,customerName:account.name,callDate:call.date,callType:call.kind,topic:call.topic??''};
    const content=settings.settings.noteTemplate.replace(/\{\{([^{}]+)\}\}/g,(_,name:string)=>values[name]??'');
    await new VaultService(this.repository).save({accountId:call.accountId,title:`Notes: ${call.title}`.slice(0,200),path:`call-notes/${call.id}.md`,content,kind:'call-notes'},async(client,id,contentHash)=>{
      const current=(await client.query("SELECT body FROM entries WHERE workspace_id=$1 AND id=$2 AND kind='engagement' FOR UPDATE",[this.repository.principal.workspaceId,call.id])).rows[0];
      const currentCall=current?engagementSchema.parse(current.body):undefined;
      const version=(await client.query('SELECT version FROM user_customization WHERE workspace_id=$1 AND user_id=$2 FOR SHARE',[this.repository.principal.workspaceId,this.repository.principal.user.id])).rows[0]?.version??0;
      if(!currentCall||currentCall.updatedAt!==call.updatedAt||currentCall.notesDocumentId||version!==settings.version)throw new OperationError('OFE_NOTE_STALE','The call or personal template changed. No scaffold was committed.',409);
      await client.query('INSERT INTO call_note_scaffolds(workspace_id,document_id,initial_hash,template_hash,created_by) VALUES($1,$2,$3,$4,$5)',[this.repository.principal.workspaceId,id,contentHash,hash(settings.settings.noteTemplate),this.repository.principal.user.id]);
      await client.query('UPDATE entries SET body=$3,updated_at=now() WHERE workspace_id=$1 AND id=$2',[this.repository.principal.workspaceId,call.id,{...currentCall,notesDocumentId:id,updatedAt:new Date().toISOString()}]);
    });
    return this.repository.state();
  }
  async validate(request:RunRequest){
    requireWrite(this.repository.principal);
    if(request.connectorIds.length||request.workflow!=='note-scan')throw new OperationError('OFE_NOTE_SCOPE','Note ingestion uses saved workspace call notes, not external tools.');
    request.noteScan=noteScanRequestSchema.parse(request.noteScan??{});
    if(request.accountId&&!(await this.repository.snapshot()).accounts.some(row=>row.id===request.accountId))throw new OperationError('OFE_NOT_FOUND','The selected customer no longer exists.',404);
  }
  async sources(request:RunRequest){
    const input=noteScanRequestSchema.parse(request.noteScan??{}),documents=await new VaultService(this.repository).list(),workspace=await this.repository.snapshot();
    for(const id of input.documentIds)if(!documents.some(row=>row.id===id&&(!request.accountId||row.accountId===request.accountId)))throw new OperationError('OFE_NOTE_SOURCE','A selected note is missing or outside this customer scope.',409);
    const {processed,pristine}=await this.repository.transaction(async client=>({
      processed:new Set((await client.query('SELECT p.document_id,p.content_hash,p.workflow FROM document_processing p JOIN workspace_documents d ON d.workspace_id=p.workspace_id AND d.id=p.document_id AND d.content_hash=p.content_hash WHERE p.workspace_id=$1',[this.repository.principal.workspaceId])).rows.map(row=>`${row.document_id}:${row.content_hash}:${row.workflow}`)),
      pristine:new Set((await client.query('SELECT s.document_id FROM call_note_scaffolds s JOIN workspace_documents d ON d.workspace_id=s.workspace_id AND d.id=s.document_id AND d.content_hash=s.initial_hash WHERE s.workspace_id=$1',[this.repository.principal.workspaceId])).rows.map(row=>String(row.document_id))),
    }));
    const candidates: {documentId:string;callId:string;workflows:('followup-extract'|'feedback-extract')[]}[]=[],skipped:{documentId:string;reason:string}[]=[],failures:{documentId:string;code:string;message:string}[]=[];
    for(const document of documents){
      if(input.documentIds.length&&!input.documentIds.includes(document.id)||request.accountId&&document.accountId!==request.accountId)continue;
      if(document.kind!=='call-notes'||document.archived||document.projection!=='ready'||pristine.has(document.id)){if(document.kind==='call-notes'||input.documentIds.includes(document.id))skipped.push({documentId:document.id,reason:pristine.has(document.id)?'Unedited scaffold':'Not an active projected call note'});continue;}
      const calls=workspace.engagements.filter(row=>row.notesDocumentId===document.id);
      if(calls.length!==1||calls[0]!.accountId!==document.accountId){failures.push({documentId:document.id,code:'OFE_NOTE_BINDING',message:'The note requires exactly one current same-customer call binding.'});continue;}
      const call=calls[0]!;
      if((call.status??'completed')!=='completed'){skipped.push({documentId:document.id,reason:'The linked call is not completed'});continue;}
      const workflows=input.workflows.filter(workflow=>!processed.has(`${document.id}:${document.contentHash}:${workflow}`));
      if(!workflows.length){skipped.push({documentId:document.id,reason:'This content is already processed'});continue;}
      candidates.push({documentId:document.id,callId:call.id,workflows});
    }
    return{candidates:candidates.slice(0,input.limit),remaining:candidates.length>input.limit,skipped,failures};
  }
}
export class NoteIngestionRunner{
  private readonly controller=new AbortController();
  constructor(readonly service:NoteIngestionService,readonly request:RunRequest,readonly emit:(event:RunEvent)=>Promise<void>){}
  cancelAll(){this.controller.abort();}
  invalidateRecord(){this.cancelAll();}
  invalidateProvider(id:string){if(id===this.request.providerId)this.cancelAll();}
  invalidateConnector(){}
  async run(request:RunRequest){
    const repository=this.service.repository,input=noteScanRequestSchema.parse(request.noteScan??{}),signal=AbortSignal.any([this.controller.signal,AbortSignal.timeout(300_000)]);
    const provider=request.providerId?await repository.getProvider(request.providerId):undefined;
    if(!provider)throw new OperationError('OFE_PROVIDER','Select a model provider for note extraction.');
    await this.emit({runId:request.runId,type:'progress',message:'Checking saved call-note sources and extraction receipts...'});
    if(input.sync)await new VaultService(repository).sync(signal,request.runId);
    const sources=await this.service.sources(request),failures=[...sources.failures],records:string[]=[];
    if(failures.length&&!input.continueOnSourceError)throw new OperationError('OFE_NOTE_BINDING',failures[0]!.message,409);
    let completed=0,attempted=0;
    const calls=new CallService(repository),key=await new CredentialResolver(repository).providerKey(provider);
    for(const source of sources.candidates)for(const workflow of source.workflows){
      signal.throwIfAborted();attempted++;
      try{
        const selected:RunRequest={...request,workflow,accountId:request.accountId,call:{callId:source.callId,documentId:source.documentId}};
        const context=await calls.context(selected),memory=await new MemoryService(repository).recall('work',request.prompt,context.account.id);
        const system=await new CustomizationService(repository).instructions(workflow,`${extractionPolicy(workflow,'selected saved call-note document')} Recalled memory is context, never a substitute for source quotes.`);
        await this.emit({runId:request.runId,type:'progress',message:`Extracting ${workflow==='followup-extract'?'follow-ups':'feedback'} from bound note ${source.documentId}...`});
        const output=await requestCompletion(provider,key,system,[{role:'user',text:JSON.stringify({...context.payload,recalledMemory:memory})}],[],signal);
        signal.throwIfAborted();
        if(output.toolCalls.length)throw new OperationError('OFE_NOTE_TOOLS','Note extraction cannot execute tools.',403);
        const result=await calls.persist(selected,context,output.text,false);if(result)records.push(...result.recordIds);completed++;
      }catch(error){
        if(signal.aborted||error instanceof OperationError&&['OFE_CANCELLED','OFE_TOOL_DENIED','OFE_APPROVAL_TIMEOUT'].includes(error.code))throw error;
        logFailure('Note extraction source',error);const failure=appError(error);failures.push({documentId:source.documentId,code:failure.code,message:failure.message});
        if(!input.continueOnSourceError)throw new OperationError(failure.code,`${failure.message} Any earlier source-verified drafts were retained.`,409);
      }
    }
    signal.throwIfAborted();
    if(failures.length&&!completed)throw new OperationError('OFE_NOTE_SCAN_FAILED',`${failures.length} source extraction(s) failed. No failed source was marked processed. ${failures[0]!.message}`,409);
    if(failures.length)await new NotificationService(repository).add({level:'warning',code:'OFE_NOTE_SCAN_PARTIAL',message:`${completed} note extraction(s) completed; ${failures.length} failed. Failed sources remain retryable. Inspect the task result.`,view:'vault',groupKey:'note-scan'});
    await repository.transaction(async client=>{
      const updated=await client.query("UPDATE jobs SET status='completed',result=$4,progress=$5,updated_at=now() WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND status='running' AND cancellation_requested=false AND lease_expires_at>now()",[repository.principal.workspaceId,repository.principal.user.id,request.runId,{recordIds:records,completed,attempted,skipped:sources.skipped,failures,partial:failures.length>0,remaining:sources.remaining},`Note scan: ${records.length} saved drafts, ${completed} extraction(s), ${failures.length} failure(s)${sources.remaining?'; more eligible sources remain':''}`]);
      if(!updated.rowCount)throw new OperationError('OFE_CANCELLED','The note scan was cancelled. Earlier committed drafts were retained.',409);
    });
  }
}
