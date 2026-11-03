import {randomUUID,createHash} from 'node:crypto';
import {mkdir,lstat,readFile,writeFile,rename,rm,readdir,realpath} from 'node:fs/promises';
import {join,dirname,relative,sep} from 'node:path';
import {z} from 'zod';
import {documentInputSchema,documentSchema} from '@ofe/contracts/domain';
import {WorkspaceRepository} from './repository.js';
import {requireWrite} from './database.js';
import {OperationError} from './errors.js';

const hash=(text:string)=>createHash('sha256').update(text).digest('hex');
const rowSchema=z.object({
  id:z.uuid(),account_id:z.uuid().nullable(),title:z.string(),path:z.string(),content:z.string(),kind:z.string(),
  content_hash:z.string(),version:z.number().int(),projection:z.enum(['pending','ready','error','conflict']),updated_at:z.coerce.date(),
});
function document(row:unknown){
  const parsed=rowSchema.parse(row);
  return documentSchema.parse({id:parsed.id,accountId:parsed.account_id??undefined,title:parsed.title,path:parsed.path,content:parsed.content,kind:parsed.kind,contentHash:parsed.content_hash,version:parsed.version,projection:parsed.projection,updatedAt:parsed.updated_at.toISOString()});
}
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
  async save(input:unknown){
    requireWrite(this.repository.principal);
    const data=documentInputSchema.parse(input);
    if(Buffer.byteLength(data.content)>1_000_000)throw new OperationError('OFE_VAULT_SIZE','Markdown documents must not exceed 1 MB of UTF-8 data.',413);
    const disk=await this.disk(data.path);
    const id=data.id??randomUUID();
    await this.repository.transaction(async(client)=>{
      const rows=await client.query('SELECT * FROM workspace_documents WHERE workspace_id=$1 AND id=$2 FOR UPDATE',[this.repository.principal.workspaceId,id]);
      const previous=rows.rowCount?document(rows.rows[0]):undefined;
      if(previous&&(data.expectedVersion!==previous.version||data.path!==previous.path))throw new OperationError('OFE_VAULT_CONFLICT','The document changed or moved. Reload before saving.',409);
      if(!previous&&disk!==undefined)throw new OperationError('OFE_VAULT_EXISTING','A Markdown file already exists at this path. Sync the vault before editing it.',409);
      if(previous&&disk!==undefined&&hash(disk)!==previous.contentHash)throw new OperationError('OFE_VAULT_DISK_EDIT','This Markdown file was edited outside the app. Sync and review that version before saving.',409);
      if(data.accountId&&!await client.query('SELECT 1 FROM accounts WHERE workspace_id=$1 AND id=$2',[this.repository.principal.workspaceId,data.accountId]).then((result)=>result.rowCount))throw new OperationError('OFE_NOT_FOUND','Account not found.',404);
      await client.query(`
        INSERT INTO workspace_documents(workspace_id,id,account_id,title,path,kind,content,content_hash,previous_disk_hash,created_by)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
        ON CONFLICT(workspace_id,id) DO UPDATE SET account_id=excluded.account_id,title=excluded.title,content=excluded.content,content_hash=excluded.content_hash,previous_disk_hash=excluded.previous_disk_hash,projection='pending',version=workspace_documents.version+1,updated_at=now()
      `,[this.repository.principal.workspaceId,id,data.accountId??null,data.title,data.path,data.kind,data.content,hash(data.content),disk===undefined?null:hash(disk),this.repository.principal.user.id]);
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
  async sync(){
    requireWrite(this.repository.principal);
    await mkdir(this.root,{recursive:true,mode:0o700});
    const paths:string[]=[];
    const walk=async(directory:string,depth:number)=>{
      if(depth>8)throw new OperationError('OFE_VAULT_DEPTH','The vault exceeds eight directory levels.');
      for(const entry of await readdir(directory,{withFileTypes:true})){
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
      if(forgotten.has(path))continue;
      const content=await this.disk(path);if(content===undefined)continue;
      await this.repository.transaction(async(client)=>{
        const rows=await client.query('SELECT * FROM workspace_documents WHERE workspace_id=$1 AND path=$2 FOR UPDATE',[this.repository.principal.workspaceId,path]);
        const previous=rows.rowCount?document(rows.rows[0]):undefined;
        if(previous?.contentHash===hash(content))return;
        if(previous&&previous.projection!=='ready')throw new OperationError('OFE_VAULT_CONFLICT','A document has an unprojected saved version. Both saved and external content were preserved; resolve the projection first.',409);
        await client.query(`
          INSERT INTO workspace_documents(workspace_id,id,title,path,kind,content,content_hash,projection,created_by)
          VALUES($1,$2,$3,$4,'knowledge',$5,$6,'ready',$7)
          ON CONFLICT(workspace_id,path) DO UPDATE SET content=excluded.content,content_hash=excluded.content_hash,projection='ready',version=workspace_documents.version+1,updated_at=now()
        `,[this.repository.principal.workspaceId,previous?.id??randomUUID(),path.split('/').at(-1)?.replace(/\.md$/,'')??'Document',path,content,hash(content),this.repository.principal.user.id]);
      },true);
    }
    return this.list();
  }
}
