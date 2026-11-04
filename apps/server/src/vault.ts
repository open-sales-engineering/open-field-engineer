import {randomUUID,createHash} from 'node:crypto';
import {mkdir,lstat,readFile,writeFile,rename,rm,readdir,realpath} from 'node:fs/promises';
import {join,dirname,relative,sep} from 'node:path';
import {z} from 'zod';
import {documentInputSchema,documentSchema} from '@ofe/contracts/domain';
import {WorkspaceRepository} from './repository.js';
import {requireWrite} from './database.js';
import {OperationError} from './errors.js';
import {engagementSchema,type RunRequest,type RunEvent} from '@ofe/contracts';
import type {PoolClient} from 'pg';

const hash=(text:string)=>createHash('sha256').update(text).digest('hex');
const rowSchema=z.object({
  id:z.uuid(),account_id:z.uuid().nullable(),title:z.string(),path:z.string(),content:z.string(),kind:z.string(),
  content_hash:z.string(),version:z.number().int(),projection:z.enum(['pending','ready','error','conflict']),updated_at:z.coerce.date(),
  is_archived:z.boolean().default(false),
});
function document(row:unknown){
  const parsed=rowSchema.parse(row);
  return documentSchema.parse({id:parsed.id,accountId:parsed.account_id??undefined,title:parsed.title,path:parsed.path,content:parsed.content,kind:parsed.kind,contentHash:parsed.content_hash,version:parsed.version,projection:parsed.projection,updatedAt:parsed.updated_at.toISOString(),archived:parsed.is_archived});
}
export {document as vaultDocumentFromRow};
export class VaultService{
  constructor(readonly repository:WorkspaceRepository){}
  private get root(){return join(this.repository.config.dataDirectory,'workspaces',this.repository.principal.workspaceId,'vault');}
  private async filename(path:string){
    documentInputSchema.shape.path.parse(path);
    await mkdir(this.root,{recursive:true,mode:0o700});
    const root=await realpath(this.root);
    const parts=path.split('/');
    let parent=root;
    for(const segment of parts.slice(0,-1)){
      parent=join(parent,segment);
      await mkdir(parent,{recursive:true,mode:0o700});
      if((await lstat(parent)).isSymbolicLink())throw new OperationError('OFE_VAULT_PATH','Vault folders cannot be symbolic links.',403);
    }
    const resolved=await realpath(parent);
    if(relative(root,resolved).startsWith(`..${sep}`)||relative(root,resolved)==='..')throw new OperationError('OFE_VAULT_PATH','The document escaped its workspace vault.',403);
    return join(resolved,parts.at(-1)!);
  }
  private async disk(path:string):Promise<string|undefined>{
    const filename=await this.filename(path);
    try{
      const info=await lstat(filename);
      if(info.isSymbolicLink()||!info.isFile()||info.size>1_000_000)throw new OperationError('OFE_VAULT_FILE','Vault documents must be regular Markdown files smaller than 1 MB.',413);
      return await readFile(filename,'utf8');
    }catch(error){
      if(error&&typeof error==='object'&&'code'in error&&error.code==='ENOENT')return undefined;
      throw error;
    }
  }
  async list(){
    return this.repository.transaction(async(client)=>(await client.query('SELECT * FROM workspace_documents WHERE workspace_id=$1 ORDER BY updated_at DESC,id LIMIT 1000',[this.repository.principal.workspaceId])).rows.map(document));
  }
  async get(id:string){
    return this.repository.transaction(async(client)=>{
      const rows=await client.query('SELECT * FROM workspace_documents WHERE workspace_id=$1 AND id=$2',[this.repository.principal.workspaceId,id]);
      if(!rows.rowCount)throw new OperationError('OFE_NOT_FOUND','Vault document not found.',404);
      return document(rows.rows[0]);
    });
  }
  async save(input:unknown,withDocument?:(client:PoolClient,id:string,contentHash:string)=>Promise<void>){
    requireWrite(this.repository.principal);
    const data=documentInputSchema.parse(input);
    if(Buffer.byteLength(data.content)>1_000_000)throw new OperationError('OFE_VAULT_SIZE','Markdown documents must not exceed 1 MB of UTF-8 data.',413);
    const disk=await this.disk(data.path);
    const id=data.id??randomUUID();
    await this.repository.transaction(async(client)=>{
      const rows=await client.query('SELECT * FROM workspace_documents WHERE workspace_id=$1 AND id=$2 FOR UPDATE',[this.repository.principal.workspaceId,id]);
      const previous=rows.rowCount?document(rows.rows[0]):undefined;
      if(previous&&(data.expectedVersion!==previous.version||data.path!==previous.path))throw new OperationError('OFE_VAULT_CONFLICT','The document changed or moved. Reload before saving.',409);
      if(previous&&previous.accountId!==data.accountId&&(await client.query("SELECT 1 FROM entries WHERE workspace_id=$1 AND kind='engagement' AND (body->>'notesDocumentId'=$2 OR body->>'prepDocumentId'=$2) LIMIT 1",[this.repository.principal.workspaceId,id])).rowCount)throw new OperationError('OFE_VAULT_SCOPE','Detach or review linked calls before changing the customer scope of this document.',409);
      if(previous&&previous.accountId!==data.accountId&&(await client.query('SELECT 1 FROM customer_followups WHERE workspace_id=$1 AND document_id=$2 UNION ALL SELECT 1 FROM customer_feedback WHERE workspace_id=$1 AND document_id=$2 LIMIT 1',[this.repository.principal.workspaceId,id])).rowCount)throw new OperationError('OFE_VAULT_SCOPE','This document has source-backed follow-ups or feedback and must retain its captured customer scope.',409);
      if(!previous&&disk!==undefined)throw new OperationError('OFE_VAULT_EXISTING','A Markdown file already exists at this path. Sync the vault before editing it.',409);
      if(previous&&disk!==undefined&&hash(disk)!==previous.contentHash)throw new OperationError('OFE_VAULT_DISK_EDIT','This Markdown file was edited outside the app. Sync and review that version before saving.',409);
      if(data.accountId&&!await client.query('SELECT 1 FROM accounts WHERE workspace_id=$1 AND id=$2',[this.repository.principal.workspaceId,data.accountId]).then((result)=>result.rowCount))throw new OperationError('OFE_NOT_FOUND','Account not found.',404);
      await client.query(`
        INSERT INTO workspace_documents(workspace_id,id,account_id,title,path,kind,content,content_hash,previous_disk_hash,created_by)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
        ON CONFLICT(workspace_id,id) DO UPDATE SET account_id=excluded.account_id,title=excluded.title,kind=excluded.kind,content=excluded.content,content_hash=excluded.content_hash,previous_disk_hash=excluded.previous_disk_hash,projection='pending',version=workspace_documents.version+1,updated_at=now()
      `,[this.repository.principal.workspaceId,id,data.accountId??null,data.title,data.path,data.kind,data.content,hash(data.content),disk===undefined?null:hash(disk),this.repository.principal.user.id]);
      await withDocument?.(client,id,hash(data.content));
    },true);
    await this.project(id);
    return this.get(id);
  }
  async project(id:string){
    requireWrite(this.repository.principal);
    const rows=await this.repository.transaction(async(client)=>(await client.query('SELECT * FROM workspace_documents WHERE workspace_id=$1 AND id=$2',[this.repository.principal.workspaceId,id])).rows);
    if(!rows.length)throw new OperationError('OFE_NOT_FOUND','Document not found.',404);
    const current=document(rows[0]);
    const prior=z.object({previous_disk_hash:z.string().nullable()}).parse(rows[0]).previous_disk_hash;
    const disk=await this.disk(current.path);
    if(disk!==undefined&&hash(disk)!==prior&&hash(disk)!==current.contentHash){
      await this.repository.transaction((client)=>client.query("UPDATE workspace_documents SET projection='conflict' WHERE workspace_id=$1 AND id=$2 AND version=$3",[this.repository.principal.workspaceId,id,current.version]));
      throw new OperationError('OFE_VAULT_CONFLICT','Saved content and the external Markdown file differ. Both were preserved; sync and review before replacing either.',409);
    }
    const destination=await this.filename(current.path);
    const temporary=join(dirname(destination),`${randomUUID()}.tmp`);
    try{
      await writeFile(temporary,current.content,{flag:'wx',mode:0o600});await rename(temporary,destination);
      await this.repository.transaction((client)=>client.query("UPDATE workspace_documents SET projection='ready' WHERE workspace_id=$1 AND id=$2 AND version=$3",[this.repository.principal.workspaceId,id,current.version]));
    }catch(error){
      await this.repository.transaction((client)=>client.query("UPDATE workspace_documents SET projection='error' WHERE workspace_id=$1 AND id=$2 AND version=$3",[this.repository.principal.workspaceId,id,current.version]));
      if(error instanceof OperationError)throw error;
      throw new OperationError('OFE_VAULT_PROJECTION','The document is saved in PostgreSQL, but its Markdown file could not be updated. Retry projection after checking server storage.',503);
    }finally{await rm(temporary,{force:true});}
  }
  async sync(signal=AbortSignal.timeout(300_000),runId?:string){
    requireWrite(this.repository.principal);
    await mkdir(this.root,{recursive:true,mode:0o700});
    const paths:string[]=[];
    const walk=async(directory:string,depth:number)=>{
      if(depth>8)throw new OperationError('OFE_VAULT_DEPTH','The vault exceeds eight directory levels.');
      for(const entry of await readdir(directory,{withFileTypes:true})){
        signal.throwIfAborted();
        if(entry.name.startsWith('.'))continue;
        if(entry.isSymbolicLink())throw new OperationError('OFE_VAULT_PATH','Symbolic links are not imported into a workspace vault.',403);
        const path=join(directory,entry.name);
        if(entry.isDirectory())await walk(path,depth+1);
        else if(entry.name.endsWith('.md'))paths.push(relative(this.root,path).split(sep).join('/'));
        if(paths.length>1000)throw new OperationError('OFE_VAULT_LIMIT','This sync exceeds 1000 Markdown files. Split the workspace vault before syncing.',413);
      }
    };
    await walk(this.root,0);
    const forgotten=await this.repository.transaction(async(client)=>new Set((await client.query('SELECT path FROM vault_tombstones WHERE workspace_id=$1',[this.repository.principal.workspaceId])).rows.map((row)=>String(row.path))));
    for(const path of paths){
      signal.throwIfAborted();
      if(forgotten.has(path))continue;
      const content=await this.disk(path);if(content===undefined)continue;
      await this.repository.transaction(async(client)=>{
        signal.throwIfAborted();
        if(runId&&!(await client.query("SELECT 1 FROM jobs WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND status='running' AND cancellation_requested=false AND lease_expires_at>now() FOR UPDATE",[this.repository.principal.workspaceId,this.repository.principal.user.id,runId])).rowCount)throw new OperationError('OFE_CANCELLED','Vault synchronization was cancelled.',409);
        const rows=await client.query('SELECT * FROM workspace_documents WHERE workspace_id=$1 AND path=$2 FOR UPDATE',[this.repository.principal.workspaceId,path]);
        const previous=rows.rowCount?document(rows.rows[0]):undefined;
        if(previous&&previous.projection!=='ready')throw new OperationError('OFE_VAULT_CONFLICT','A document has an unprojected saved version. Both saved and external content were preserved; resolve the projection first.',409);
        const callId=path.match(/^call-notes\/([a-f0-9-]{36})\.md$/i)?.[1];
        const customerDate=path.match(/^call-notes\/([a-f0-9-]{36})\/(\d{4}-\d{2}-\d{2})\.md$/i);
        const calls=callId||customerDate?await client.query("SELECT body FROM entries WHERE workspace_id=$1 AND kind='engagement' AND (($2::text IS NOT NULL AND id::text=$2) OR ($3::text IS NOT NULL AND account_id::text=$3 AND body->>'date'=$4)) FOR UPDATE",[this.repository.principal.workspaceId,callId??null,customerDate?.[1]??null,customerDate?.[2]??null]):undefined;
        const matched=calls?.rowCount===1?engagementSchema.parse(calls.rows[0]?.body):undefined;
        if(previous?.contentHash===hash(content)&&(!matched||previous.archived||matched.notesDocumentId===previous.id))return;
        if(calls&&calls.rowCount&&calls.rowCount>1)throw new OperationError('OFE_VAULT_CALL_AMBIGUOUS','This customer/day has multiple calls. Use a call-ID filename or relink the document explicitly; no source was guessed.',409);
        if(previous&&matched&&previous.accountId&&previous.accountId!==matched.accountId)throw new OperationError('OFE_VAULT_SCOPE','The filename match conflicts with the saved customer scope.',409);
        const docId=previous?.id??randomUUID();
        await client.query(`
          INSERT INTO workspace_documents(workspace_id,id,title,path,kind,content,content_hash,projection,created_by)
          VALUES($1,$2,$3,$4,'knowledge',$5,$6,'ready',$7)
          ON CONFLICT(workspace_id,path) DO UPDATE SET content=excluded.content,content_hash=excluded.content_hash,projection='ready',version=workspace_documents.version+1,updated_at=now()
        `,[this.repository.principal.workspaceId,docId,path.split('/').at(-1)?.replace(/\.md$/,'')??'Document',path,content,hash(content),this.repository.principal.user.id]);
        if(matched&&!previous?.archived){
          if(matched.notesDocumentId&&matched.notesDocumentId!==docId)throw new OperationError('OFE_VAULT_CALL_LINK','The matched call already has a different notes document. Review/relink explicitly; both sources were preserved.',409);
          await client.query("UPDATE workspace_documents SET account_id=$3,kind='call-notes' WHERE workspace_id=$1 AND id=$2",[this.repository.principal.workspaceId,docId,matched.accountId]);
          await client.query('UPDATE entries SET body=$3,updated_at=now() WHERE workspace_id=$1 AND id=$2',[this.repository.principal.workspaceId,matched.id,{...matched,notesDocumentId:docId,updatedAt:new Date().toISOString()}]);
        }
      },true);
    }
    return this.list();
  }
  async archive(id:string,input:unknown){
    requireWrite(this.repository.principal);const data=z.object({expectedVersion:z.number().int().positive(),archived:z.boolean()}).strict().parse(input);
    await this.repository.transaction(async client=>{
      const result=await client.query('UPDATE workspace_documents SET is_archived=$4,version=version+1,updated_at=now() WHERE workspace_id=$1 AND id=$2 AND version=$3',[this.repository.principal.workspaceId,id,data.expectedVersion,data.archived]);
      if(!result.rowCount)throw new OperationError('OFE_VAULT_CONFLICT','The document changed before archive/restore.',409);
    },true);return this.list();
  }
  async remove(id:string,input:unknown){
    requireWrite(this.repository.principal);const data=z.object({expectedVersion:z.number().int().positive(),confirm:z.literal(true)}).strict().parse(input);
    await this.repository.transaction(async client=>{
      const row=(await client.query('SELECT path FROM workspace_documents WHERE workspace_id=$1 AND id=$2 AND version=$3 FOR UPDATE',[this.repository.principal.workspaceId,id,data.expectedVersion])).rows[0];
      if(!row)throw new OperationError('OFE_VAULT_CONFLICT','The document changed before deletion.',409);
      await client.query('INSERT INTO vault_tombstones(workspace_id,path) VALUES($1,$2) ON CONFLICT DO NOTHING',[this.repository.principal.workspaceId,row.path]);
      await client.query("UPDATE entries SET body=(body-'notesDocumentId')||jsonb_build_object('updatedAt',$3::text),updated_at=now() WHERE workspace_id=$1 AND kind='engagement' AND body->>'notesDocumentId'=$2",[this.repository.principal.workspaceId,id,new Date().toISOString()]);
      await client.query("UPDATE entries SET body=(body-'prepDocumentId')||jsonb_build_object('updatedAt',$3::text),updated_at=now() WHERE workspace_id=$1 AND kind='engagement' AND body->>'prepDocumentId'=$2",[this.repository.principal.workspaceId,id,new Date().toISOString()]);
      await client.query('DELETE FROM workspace_documents WHERE workspace_id=$1 AND id=$2',[this.repository.principal.workspaceId,id]);
    },true);return this.list();
  }
  async attach(id:string,input:unknown){
    requireWrite(this.repository.principal);
    const data=z.object({expectedVersion:z.number().int().positive(),callId:z.uuid(),expectedCallUpdatedAt:z.iso.datetime(),kind:z.enum(['notes','preparation']),action:z.enum(['attach','detach']).default('attach')}).strict().parse(input);
    await this.repository.transaction(async client=>{
      const doc=(await client.query('SELECT account_id,version FROM workspace_documents WHERE workspace_id=$1 AND id=$2 FOR SHARE',[this.repository.principal.workspaceId,id])).rows[0];
      const row=(await client.query("SELECT body FROM entries WHERE workspace_id=$1 AND id=$2 AND kind='engagement' FOR UPDATE",[this.repository.principal.workspaceId,data.callId])).rows[0];
      if(!doc||!row||doc.version!==data.expectedVersion)throw new OperationError('OFE_VAULT_CONFLICT','The call/document changed before relinking.',409);
      const call=engagementSchema.parse(row.body);
      if(call.updatedAt!==data.expectedCallUpdatedAt||doc.account_id&&doc.account_id!==call.accountId)throw new OperationError('OFE_VAULT_SCOPE','The source call changed or the document belongs to another customer.',409);
      const field=data.kind==='notes'?'notesDocumentId':'prepDocumentId';
      if(data.action==='detach'&&call[field]!==id)throw new OperationError('OFE_VAULT_CALL_LINK','This document is not linked in the selected call slot.',409);
      await client.query('UPDATE entries SET body=$3,updated_at=now() WHERE workspace_id=$1 AND id=$2',[this.repository.principal.workspaceId,call.id,{...call,[field]:data.action==='detach'?undefined:id,updatedAt:new Date().toISOString()}]);
    },true);return this.repository.state();
  }
}
export class VaultRunner{
  private readonly controller=new AbortController();
  constructor(readonly service:VaultService,readonly emit:(event:RunEvent)=>Promise<void>){}
  cancelAll(){this.controller.abort();}
  invalidateRecord(){this.cancelAll();}
  invalidateProvider(){}
  invalidateConnector(){}
  async run(request:RunRequest){
    await this.emit({runId:request.runId,type:'progress',message:'Synchronizing the authorized workspace Markdown folder...'});
    const signal=AbortSignal.any([this.controller.signal,AbortSignal.timeout(300_000)]);
    const documents=await this.service.sync(signal,request.runId);signal.throwIfAborted();
    await this.service.repository.transaction(async client=>{
      const result=await client.query("UPDATE jobs SET status='completed',result=$4,progress='Workspace Markdown synchronization completed' WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND status='running' AND cancellation_requested=false AND lease_expires_at>now()",[this.service.repository.principal.workspaceId,this.service.repository.principal.user.id,request.runId,{documents:documents.length}]);
      if(!result.rowCount)throw new OperationError('OFE_CANCELLED','Vault synchronization was cancelled. Earlier per-file commits were retained.',409);
    });
  }
}
