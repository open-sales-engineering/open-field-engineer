import {randomUUID,createHash} from 'node:crypto';
import {mkdir,lstat,open,writeFile,rename,rm,link,readdir} from 'node:fs/promises';
import {constants} from 'node:fs';
import {join,dirname,basename} from 'node:path';
import {z} from 'zod';
import {careerFileSchema,careerFileVersionSchema,careerFields,type CareerState} from '@ofe/contracts/domain';
import type {PoolClient} from 'pg';
import type {WorkspaceRepository} from './repository.js';
import {OperationError,logFailure} from './errors.js';

const digest=(content:string)=>createHash('sha256').update(content).digest('hex');
const pathSchema=z.string().regex(/^(?:(?:impact|evidence)-ledger\.md|weekly\/\d{4}-\d{2}-\d{2}\.md)$/).refine(path=>path==='impact-ledger.md'||path==='evidence-ledger.md'||z.iso.date().safeParse(path.slice(7,-3)).success);
const missing=(error:unknown)=>Boolean(error&&typeof error==='object'&&'code'in error&&error.code==='ENOENT');
const exists=(error:unknown)=>Boolean(error&&typeof error==='object'&&'code'in error&&error.code==='EEXIST');
function projections(records:Pick<CareerState['records'][number],'kind'|'data'>[]){
  const ledger=`# Private impact ledger\n\nCommitted records only. Review attribution and claims before sharing.\n\n${records.filter(record=>record.kind==='brag').map(record=>{const brag=careerFields.brag.parse(record.data);return`## ${brag.date}: ${brag.title}\n\n${brag.description}\n\nEvidence: ${brag.evidenceLabel}\nSource: ${brag.sourceType}:${brag.sourceId}\n${brag.sourceDetached?'Original source unavailable; retained manual fact, not current source-backed evidence.\n':''}${brag.evidenceUrl?`Link: ${brag.evidenceUrl}\n`:''}`;}).join('\n')}`;
  const evidence=`# Private reflection evidence ledger\n\nSelected saved evidence only. Calendar invitations and incoming requests are context, never proof of attendance, ownership, completion or impact.\n\n${records.filter(record=>record.kind==='source').map(record=>{const source=careerFields.source.parse(record.data);return`## ${source.title}\n\nDate: ${source.occurredAt??'Not observed'}\n${source.provenance?`Source: ${source.provenance.sourceLabel}\nLimitations: ${source.provenance.limitations}\n`:''}\n${source.content}\n`;}).join('\n')}`;
  return[{path:'impact-ledger.md',content:ledger},{path:'evidence-ledger.md',content:evidence},...records.filter(record=>record.kind==='weekly').map(record=>{const weekly=careerFields.weekly.parse(record.data);return{path:`weekly/${weekly.weekOf}.md`,content:`# ${weekly.title}\n\nWeek ${weekly.weekOf} / ${weekly.timezone??'UTC'}\nDraft: review before sharing.\n\n${weekly.bullets.map(bullet=>`- ${bullet.text}\n  Evidence: ${bullet.sourceIds.join(', ')}`).join('\n')}`};})];
}
export class CareerFileService{
  constructor(readonly repository:WorkspaceRepository){}
  private scope(){return[this.repository.principal.workspaceId,this.repository.principal.user.id];}
  private async filename(path:string){
    pathSchema.parse(path);let root=this.repository.config.dataDirectory;
    for(const segment of['workspaces',this.repository.principal.workspaceId,...this.repository.principal.demo?['demo',String(this.repository.principal.demo.generation)]:[],'private',this.repository.principal.user.id,'career',...path.split('/').slice(0,-1)]){
      root=join(root,segment);
      try{const info=await lstat(root);if(!info.isDirectory()||info.isSymbolicLink())throw new OperationError('OFE_CAREER_FILE_PATH','Private Career file directories must be ordinary directories, not symbolic links.',403);}
      catch(error){if(!missing(error))throw error;await mkdir(root,{mode:0o700}).catch(error=>{if(!exists(error))throw error;});}
      if((await lstat(root)).isSymbolicLink())throw new OperationError('OFE_CAREER_FILE_PATH','Private Career file directories cannot be symbolic links.',403);
    }
    return join(root,path.split('/').at(-1)!);
  }
  private async read(file:string){
    let handle;
    try{
      if((await lstat(file)).isSymbolicLink())throw new OperationError('OFE_CAREER_FILE_PATH','Private Markdown cannot be a symbolic link.',403);
      handle=await open(file,constants.O_RDONLY|constants.O_NOFOLLOW);
      const info=await handle.stat();
      if(!info.isFile()||info.size>1_000_000)throw new OperationError('OFE_CAREER_FILE_SIZE','Career Markdown must be a regular file smaller than 1 MB.',413);
      const buffer=Buffer.alloc(1_000_001);let size=0;
      while(size<buffer.length){const result=await handle.read(buffer,size,buffer.length-size,null);if(!result.bytesRead)break;size+=result.bytesRead;}
      if(size>1_000_000)throw new OperationError('OFE_CAREER_FILE_SIZE','Career Markdown grew beyond the 1 MB read budget.',413);
      return buffer.subarray(0,size).toString('utf8');
    }catch(error){if(missing(error))return undefined;throw error;}
    finally{await handle?.close();}
  }
  private async disk(path:string){return this.read(await this.filename(path));}
  private async backups(path:string){
    const file=await this.filename(path),prefix=`.${basename(file)}.ofe-recovery.`;
    const entries=(await readdir(dirname(file))).filter(name=>name.startsWith(prefix)&&z.uuid().safeParse(name.slice(prefix.length)).success);
    if(entries.length>100)throw new OperationError('OFE_CAREER_RECOVERY_LIMIT','Private Markdown has over 100 displaced files. Review server recovery storage before writing more.',413);
    return Promise.all(entries.map(async name=>{const file=join(dirname(await this.filename(path)),name),content=await this.read(file);return{file,content};}));
  }
  async list(){
    return this.repository.transaction(async client=>(await client.query('SELECT * FROM career_files WHERE workspace_id=$1 AND user_id=$2 ORDER BY path',this.scope())).rows.map(row=>careerFileSchema.parse({path:row.path,status:row.status,version:row.version,desiredHash:row.desired_hash,diskHash:row.projected_hash,updatedAt:new Date(row.updated_at).toISOString()})));
  }
  async history(){
    return this.repository.transaction(async client=>(await client.query('SELECT * FROM career_file_versions WHERE workspace_id=$1 AND user_id=$2 ORDER BY created_at DESC LIMIT 40',this.scope())).rows.map(row=>careerFileVersionSchema.parse({id:row.id,path:row.path,content:row.content.length>8000?`${row.content.slice(0,8000)}\n[History preview truncated; recovery uses the full stored version.]`:row.content,hash:row.content_hash,origin:row.origin,createdAt:new Date(row.created_at).toISOString()})));
  }
  private async saveVersion(client:PoolClient,path:string,content:string,origin:'records'|'external'){
    await client.query('INSERT INTO career_file_versions(workspace_id,user_id,id,path,content,content_hash,origin) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(workspace_id,user_id,path,content_hash,origin) DO NOTHING',[...this.scope(),randomUUID(),path,content,digest(content),origin]);
  }
  private async write(path:string,content:string,expected:string|undefined){
    const file=await this.filename(path),temporary=join(dirname(file),`${randomUUID()}.tmp`);
    const backup=join(dirname(file),`.${basename(file)}.ofe-recovery.${randomUUID()}`);
    let displaced:string|undefined;
    try{
      await writeFile(temporary,content,{flag:'wx',mode:0o600});
      try{await rename(file,backup);displaced=await this.read(backup);}catch(error){if(!missing(error))throw error;}
      if(displaced!==expected){
        if(displaced!==undefined)await link(backup,file).catch(error=>{if(!exists(error))throw error;});
        return{written:false,backup:displaced===undefined?undefined:{file:backup,content:displaced}};
      }
      try{await link(temporary,file);}
      catch(error){
        if(!exists(error))throw error;
        return{written:false,backup:displaced===undefined?undefined:{file:backup,content:displaced}};
      }
      return{written:true,backup:displaced===undefined?undefined:{file:backup,content:displaced}};
    }finally{await rm(temporary,{force:true});}
  }
  async project(state:CareerState){
    const files=projections(state.records);
    for(const file of files){
      if(Buffer.byteLength(file.content)>1_000_000)throw new OperationError('OFE_CAREER_FILE_SIZE','Committed Career text exceeds the private Markdown projection budget.',413);
      const preserved:string[]=[];
      try{await this.repository.transaction(async client=>{
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`${this.scope().join(':')}:${file.path}:career-file`]);
        const previous=(await client.query('SELECT * FROM career_files WHERE workspace_id=$1 AND user_id=$2 AND path=$3 FOR UPDATE',[...this.scope(),file.path])).rows[0];
        if(previous&&Number(previous.source_revision)>(state.revision??0))return;
        const disk=await this.disk(file.path),hash=digest(file.content);
        const conflict=disk!==undefined&&digest(disk)!==hash&&(previous?.status==='external'||digest(disk)!==previous?.projected_hash);
        await client.query('INSERT INTO career_files(workspace_id,user_id,path,desired_content,desired_hash,projected_hash,status,source_revision) VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(workspace_id,user_id,path) DO UPDATE SET desired_content=excluded.desired_content,desired_hash=excluded.desired_hash,status=excluded.status,source_revision=excluded.source_revision,version=career_files.version+1,updated_at=now()',[...this.scope(),file.path,file.content,hash,previous?.projected_hash??null,conflict?'conflict':'ready',state.revision??0]);
        await this.saveVersion(client,file.path,file.content,'records');
        if(disk!==undefined)await this.saveVersion(client,file.path,disk,'external');
        for(const backup of await this.backups(file.path)){if(backup.content!==undefined)await this.saveVersion(client,file.path,backup.content,'external');preserved.push(backup.file);}
        if(conflict)return;
        const current=await this.disk(file.path);
        if(current!==disk){if(current!==undefined)await this.saveVersion(client,file.path,current,'external');await client.query("UPDATE career_files SET status='conflict' WHERE workspace_id=$1 AND user_id=$2 AND path=$3",[...this.scope(),file.path]);return;}
        if(disk!==file.content){
          const result=await this.write(file.path,file.content,disk);
          if(result.backup){await this.saveVersion(client,file.path,result.backup.content,'external');preserved.push(result.backup.file);}
          if(!result.written){const current=await this.disk(file.path);if(current!==undefined)await this.saveVersion(client,file.path,current,'external');await client.query("UPDATE career_files SET status='conflict' WHERE workspace_id=$1 AND user_id=$2 AND path=$3",[...this.scope(),file.path]);return;}
        }
        await client.query("UPDATE career_files SET projected_hash=$4,status='ready' WHERE workspace_id=$1 AND user_id=$2 AND path=$3",[...this.scope(),file.path,hash]);
      });}catch(error){await this.repository.transaction(client=>client.query("UPDATE career_files SET status='error',version=version+1,updated_at=now() WHERE workspace_id=$1 AND user_id=$2 AND path=$3",[...this.scope(),file.path]));throw error;}
      for(const backup of preserved)await rm(backup,{force:true});
    }
    return this.list();
  }
  async resolve(input:unknown){
    const data=z.object({path:pathSchema,expectedVersion:z.number().int().positive(),expectedDiskHash:z.string().regex(/^[a-f0-9]{64}$/).nullable(),action:z.enum(['project-records','restore-history']),historyId:z.uuid().optional()}).strict().parse(input);
    const preserved:string[]=[];let changed=false;
    await this.repository.transaction(async client=>{
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`${this.scope().join(':')}:${data.path}:career-file`]);
      const file=(await client.query('SELECT * FROM career_files WHERE workspace_id=$1 AND user_id=$2 AND path=$3 FOR UPDATE',[...this.scope(),data.path])).rows[0];
      if(!file||file.version!==data.expectedVersion)throw new OperationError('OFE_CAREER_FILE_STALE','The private file state changed. Reload before recovery.',409);
      const disk=await this.disk(data.path);if((disk===undefined?null:digest(disk))!==data.expectedDiskHash)throw new OperationError('OFE_CAREER_FILE_STALE','The external Markdown changed after review. Reload its history before recovery.',409);
      let content=z.string().parse(file.desired_content);
      if(data.action==='project-records'){
        const current=await client.query("SELECT kind,body FROM career_records WHERE workspace_id=$1 AND user_id=$2 AND kind IN ('brag','weekly','source') ORDER BY created_at,id",this.scope());
        const records=z.array(z.object({kind:z.enum(['brag','weekly','source']),body:z.record(z.string(),z.unknown())})).parse(current.rows).map(row=>({kind:row.kind,data:row.body}));
        const desired=projections(records).find(file=>file.path===data.path);
        if(!desired||digest(desired.content)!==file.desired_hash)throw new OperationError('OFE_CAREER_FILE_STALE','Saved records changed or the weekly artifact was removed. Project current Career records and reload before recovery.',409);
      }
      if(data.action==='restore-history'){
        const version=(await client.query('SELECT content FROM career_file_versions WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND path=$4',[...this.scope(),data.historyId??null,data.path])).rows[0];
        if(!version)throw new OperationError('OFE_CAREER_FILE_HISTORY','The selected private history version is unavailable.',404);content=z.string().parse(version.content);
      }
      if(disk!==undefined)await this.saveVersion(client,data.path,disk,'external');
      for(const backup of await this.backups(data.path)){if(backup.content!==undefined)await this.saveVersion(client,data.path,backup.content,'external');preserved.push(backup.file);}
      const result=await this.write(data.path,content,disk);
      if(result.backup){await this.saveVersion(client,data.path,result.backup.content,'external');preserved.push(result.backup.file);}
      if(!result.written){const current=await this.disk(data.path);if(current!==undefined)await this.saveVersion(client,data.path,current,'external');await client.query("UPDATE career_files SET status='conflict',version=version+1 WHERE workspace_id=$1 AND user_id=$2 AND path=$3",[...this.scope(),data.path]);changed=true;return;}
      await client.query('UPDATE career_files SET status=$4,projected_hash=$5,version=version+1,updated_at=now() WHERE workspace_id=$1 AND user_id=$2 AND path=$3',[...this.scope(),data.path,data.action==='project-records'?'ready':'external',data.action==='project-records'?digest(content):null]);
      await client.query('INSERT INTO audit_events(workspace_id,user_id,action,metadata) VALUES($1,$2,$3,$4)',[...this.scope(),`career.file.${data.action}`,{path:data.path}]);
    });
    for(const backup of preserved)await rm(backup,{force:true});
    if(changed)throw new OperationError('OFE_CAREER_FILE_STALE','An external edit arrived during recovery. Both versions were preserved; reload file state/history.',409);
    return this.observed();
  }
  async observed(){
    const files=await this.list();
    return Promise.all(files.map(async file=>{
      try{const disk=await this.disk(file.path);return{...file,status:file.status==='ready'?(disk===undefined?'error' as const:digest(disk)!==file.desiredHash?'conflict' as const:file.status):file.status,diskHash:disk===undefined?null:digest(disk)};}
      catch(error){logFailure('Private Markdown inspection',error);throw error;}
    }));
  }
}
