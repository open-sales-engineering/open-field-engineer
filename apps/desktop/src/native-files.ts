import {randomUUID,createHash} from 'node:crypto';
import {constants} from 'node:fs';
import {open,lstat,realpath,opendir,mkdir,link,rm} from 'node:fs/promises';
import {basename,dirname,extname,isAbsolute,join,parse,relative,sep} from 'node:path';
import {homedir} from 'node:os';
import type {z} from 'zod';
import {desktopFolderSchema,desktopFileSchema,desktopContentSchema,type DesktopScope,type DesktopFolder,type DesktopFile,type DesktopContent,type DesktopResource,type NativeEditor} from '@ofe/contracts/domain';
import type {documentSchema,transcriptSchema} from '@ofe/contracts/domain';

export class NativeError extends Error{
  constructor(readonly code:string,message:string){super(message);this.name='NativeError';}
}
type Document=z.infer<typeof documentSchema>;
type Transcript=z.infer<typeof transcriptSchema>;
export interface NativeAuthority{
  key:string;scope:DesktopScope;
  verify():Promise<void>;
  resource(resource:DesktopResource):Promise<Document|Transcript>;
}
export interface NativeFileDependencies{
  chooseFolder():Promise<string|undefined>;
  chooseFile(purpose:DesktopFile['purpose']):Promise<string|undefined>;
  openPath(path:string):Promise<string>;
  openExternal?(url:string):Promise<void>;
}
type Root={id:string;name:string;path:string;dev:number;ino:number;scopeKey:string};
type File={id:string;root:Root;path:string;purpose:DesktopFile['purpose'];resource?:DesktopResource};
const digest=(content:string)=>createHash('sha256').update(content).digest('hex');
const inside=(root:string,path:string)=>{const child=relative(root,path);return child!==''&&child!=='..'&&!child.startsWith(`..${sep}`)&&!isAbsolute(child);};
const resourceKey=(resource:DesktopResource)=>resource.kind==='document'?`document:${resource.id}`:`transcript:${resource.callId}:${resource.id}`;
export function nativeEditorUri(path:string,editor:Exclude<NativeEditor,'system'>){
  if(editor==='obsidian')return`obsidian://open?path=${encodeURIComponent(path)}`;
  const uri=new URL('vscode://file');uri.pathname=path.replaceAll('\\','/').split('/').map(segment=>encodeURIComponent(segment)).join('/');return uri.toString();
}

export class NativeFiles{
  private readonly roots=new Map<string,Root>();
  private readonly files=new Map<string,File>();
  private readonly bindings=new Map<string,string>();
  constructor(readonly dependencies:NativeFileDependencies){}
  clear(){this.roots.clear();this.files.clear();this.bindings.clear();}
  private async root(path:string,authority:NativeAuthority,selected=true){
    if(!isAbsolute(path)||path===parse(path).root||selected&&path===homedir())throw new NativeError('OFE_NATIVE_FOLDER','Choose a dedicated local folder, not the filesystem root or your whole home directory.');
    const info=await lstat(path);
    if(info.isSymbolicLink()||!info.isDirectory())throw new NativeError('OFE_NATIVE_FOLDER','The selected local folder must be a real directory, not a symbolic link.');
    return{id:randomUUID(),name:basename(path),path:await realpath(path),dev:info.dev,ino:info.ino,scopeKey:authority.key};
  }
  private async checkRoot(root:Root,authority:NativeAuthority){
    if(root.scopeKey!==authority.key)throw new NativeError('OFE_NATIVE_SCOPE','This local file/folder permission belongs to another authenticated session or workspace.');
    const info=await lstat(root.path);
    if(info.isSymbolicLink()||!info.isDirectory()||info.dev!==root.dev||info.ino!==root.ino||await realpath(root.path)!==root.path)throw new NativeError('OFE_NATIVE_RELINK','The selected local folder moved or was replaced. Choose it again before reading or writing.');
  }
  private folder(id:string,authority:NativeAuthority){
    const root=this.roots.get(id);
    if(!root||root.scopeKey!==authority.key)throw new NativeError('OFE_NATIVE_SCOPE','Choose a local folder for this authenticated workspace first.');
    return root;
  }
  private file(id:string,authority:NativeAuthority){
    const file=this.files.get(id);
    if(!file||file.root.scopeKey!==authority.key)throw new NativeError('OFE_NATIVE_SCOPE','This opaque local file permission is absent or belongs to another authenticated workspace.');
    return file;
  }
  private remember(root:Root,path:string,purpose:DesktopFile['purpose']):File{
    const existing=[...this.files.values()].find(file=>file.root.id===root.id&&file.path===path&&file.purpose===purpose);if(existing)return existing;
    if(this.files.size>=1000)throw new NativeError('OFE_NATIVE_LIMIT','This desktop session reached one thousand selected file permissions. Sign out or restart before selecting more.');
    const file={id:randomUUID(),root,path,purpose};this.files.set(file.id,file);return file;
  }
  private async filename(file:File,authority:NativeAuthority){
    await this.checkRoot(file.root,authority);
    if(!inside(file.root.path,file.path))throw new NativeError('OFE_NATIVE_PATH','The local file escaped its explicitly selected folder.');
    let parent=file.root.path;
    for(const segment of relative(file.root.path,dirname(file.path)).split(sep).filter(Boolean)){
      parent=join(parent,segment);const info=await lstat(parent);if(info.isSymbolicLink()||!info.isDirectory())throw new NativeError('OFE_NATIVE_PATH','Local file permissions never follow symbolic-link directories.');
    }
    if(!inside(file.root.path,await realpath(file.path)))throw new NativeError('OFE_NATIVE_PATH','The local file no longer belongs to the original selected folder.');
    const info=await lstat(file.path),extensions=file.purpose==='markdown'?['.md']:['.md','.txt','.vtt','.srt'];
    if(info.isSymbolicLink()||!info.isFile()||info.nlink!==1||!extensions.includes(extname(file.path).toLowerCase())||info.size>1_000_000)throw new NativeError('OFE_NATIVE_FILE','Choose a regular, non-linked supported text file no larger than 1 MB.');
    return info;
  }
  private async read(file:File,authority:NativeAuthority):Promise<DesktopContent>{
    const before=await this.filename(file,authority),handle=await open(file.path,constants.O_RDONLY|constants.O_NOFOLLOW);
    try{
      const actual=await handle.stat();
      if(actual.dev!==before.dev||actual.ino!==before.ino||actual.size!==before.size||actual.mtimeMs!==before.mtimeMs)throw new NativeError('OFE_NATIVE_STALE','The local file changed during selection. Read its current version again.');
      const chunks:Buffer[]=[];let total=0;
      while(true){const buffer=Buffer.alloc(64_000),{bytesRead}=await handle.read(buffer,0,buffer.length,null);if(!bytesRead)break;total+=bytesRead;if(total>1_000_000)throw new NativeError('OFE_NATIVE_LIMIT','The selected text file exceeded 1 MB while being read.');chunks.push(buffer.subarray(0,bytesRead));}
      const after=await this.filename(file,authority),final=await handle.stat();
      if(after.dev!==actual.dev||after.ino!==actual.ino||after.size!==total||after.mtimeMs!==actual.mtimeMs||final.size!==total||final.mtimeMs!==actual.mtimeMs)throw new NativeError('OFE_NATIVE_STALE','The local file changed while being read. No mixed version was returned.');
      let content:string;try{content=new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks));}catch{throw new NativeError('OFE_NATIVE_ENCODING','The selected file is not valid UTF-8 text. Convert it explicitly before importing.');}
      if(content.includes('\0')||content.length>(file.purpose==='transcript'?250_000:500_000))throw new NativeError('OFE_NATIVE_LIMIT','The selected file exceeds the supported text budget or contains binary null characters.');
      return desktopContentSchema.parse({...this.dto(file,after),content,contentHash:digest(content)});
    }finally{await handle.close();}
  }
  private dto(file:File,info:{size:number;mtime:Date}):DesktopFile{const path=relative(file.root.path,file.path).split(sep).join('/');if(path.length>1000)throw new NativeError('OFE_NATIVE_LIMIT','The selected relative filename exceeds the supported path budget.');return desktopFileSchema.parse({id:file.id,name:basename(file.path),relativePath:path,purpose:file.purpose,bytes:info.size,modifiedAt:info.mtime.toISOString()});}
  async currentFolder(authority:NativeAuthority):Promise<DesktopFolder|null>{
    const root=[...this.roots.values()].filter(root=>root.scopeKey===authority.key).at(-1);if(!root)return null;await this.checkRoot(root,authority);await authority.verify();return desktopFolderSchema.parse({id:root.id,name:root.name});
  }
  async selectFolder(authority:NativeAuthority){
    const path=await this.dependencies.chooseFolder();if(!path)return null;
    const root=await this.root(path,authority);await authority.verify();
    for(const[id,old]of this.roots)if(old.scopeKey===authority.key){this.roots.delete(id);for(const[fileId,file]of this.files)if(file.root.id===id)this.files.delete(fileId);}
    for(const[key,fileId]of this.bindings)if(!this.files.has(fileId))this.bindings.delete(key);
    this.roots.set(root.id,root);return desktopFolderSchema.parse({id:root.id,name:root.name});
  }
  async listFiles(authority:NativeAuthority,id:string){
    const root=this.folder(id,authority);await this.checkRoot(root,authority);const output:DesktopFile[]=[];let visited=0;
    const walk=async(directory:string,depth:number)=>{
      if(depth>8)throw new NativeError('OFE_NATIVE_LIMIT','The selected folder exceeds eight directory levels.');
      for await(const entry of await opendir(directory)){
        if(++visited>2000)throw new NativeError('OFE_NATIVE_LIMIT','The selected inventory exceeds two thousand directory entries. Choose a narrower local Markdown folder.');
        if(entry.name.startsWith('.'))continue;
        if(entry.isSymbolicLink())throw new NativeError('OFE_NATIVE_PATH','This folder contains a symbolic link. Choose a dedicated non-linked Markdown folder.');
        const path=join(directory,entry.name);if(entry.isDirectory())await walk(path,depth+1);
        else if(entry.isFile()&&extname(path).toLowerCase()==='.md'){
          const file=this.remember(root,path,'markdown'),info=await this.filename(file,authority);output.push(this.dto(file,info));if(output.length>200)throw new NativeError('OFE_NATIVE_LIMIT','This local inventory exceeds two hundred Markdown files. Choose a narrower folder.');
        }
      }
    };
    await walk(root.path,0);await authority.verify();return output.sort((a,b)=>a.relativePath.localeCompare(b.relativePath));
  }
  async selectFile(authority:NativeAuthority,purpose:DesktopFile['purpose']){
    const path=await this.dependencies.chooseFile(purpose);if(!path)return null;
    const root=await this.root(dirname(path),authority,false),file=this.remember(root,join(root.path,basename(path)),purpose),value=await this.read(file,authority);await authority.verify();return value;
  }
  async readFile(authority:NativeAuthority,id:string){const value=await this.read(this.file(id,authority),authority);await authority.verify();return value;}
  async bindResource(authority:NativeAuthority,id:string,resource:DesktopResource){
    const file=this.file(id,authority),content=await this.read(file,authority),saved=await authority.resource(resource);
    if(saved.contentHash!==content.contentHash)throw new NativeError('OFE_NATIVE_CONTENT','The chosen local file differs from the current saved source. Import its reviewed content or select the matching file; no source was relabeled.');
    await authority.verify();file.resource=resource;this.bindings.set(`${authority.key}:${resourceKey(resource)}`,file.id);return this.dto(file,{size:content.bytes,mtime:new Date(content.modifiedAt)});
  }
  async resourceFile(authority:NativeAuthority,resource:DesktopResource){
    const id=this.bindings.get(`${authority.key}:${resourceKey(resource)}`);if(!id)return null;
    const file=this.file(id,authority);await authority.resource(resource);const info=await this.filename(file,authority);await authority.verify();return this.dto(file,info);
  }
  async openFile(authority:NativeAuthority,id:string,expectedHash:string,editor:NativeEditor='system'){
    const file=this.file(id,authority),value=await this.read(file,authority);
    if(value.contentHash!==expectedHash)throw new NativeError('OFE_NATIVE_STALE','The local file changed. Inspect its current version before opening it.');
    if(file.resource)await authority.resource(file.resource);await authority.verify();
    if(editor==='system'){
      const error=await this.dependencies.openPath(file.path);if(error)throw new NativeError('OFE_NATIVE_EDITOR','The system default editor could not open this selected text file. Check its file association and permissions.');
    }else{
      if(editor==='obsidian'&&extname(file.path).toLowerCase()!=='.md')throw new NativeError('OFE_NATIVE_EDITOR','Obsidian opens Markdown notes; choose the system editor or VS Code for this transcript format.');
      if(editor==='obsidian'&&/[#^]/.test(file.path))throw new NativeError('OFE_NATIVE_EDITOR','This filename conflicts with Obsidian heading/block URI syntax. Use the system editor or rename the selected local file.');
      if(!this.dependencies.openExternal)throw new NativeError('OFE_NATIVE_EDITOR','This desktop does not have a supported specialized editor launcher.');
      try{await this.dependencies.openExternal(nativeEditorUri(file.path,editor));}catch{throw new NativeError('OFE_NATIVE_EDITOR','The selected specialized editor could not be opened. Install/register its URI handler or choose the system editor.');}
    }
    return null;
  }
  async exportDocument(authority:NativeAuthority,folderId:string,id:string,version:number,keepBoth=false){
    const root=this.folder(folderId,authority),resource:DesktopResource={kind:'document',id,version},saved=await authority.resource(resource);
    if(!('path'in saved))throw new NativeError('OFE_NATIVE_SCOPE','A native Markdown export requires a current server document.');
    const parts=saved.path.split('/');if(parts.length>8||!saved.path.endsWith('.md')||parts.some(part=>!/^[A-Za-z0-9][A-Za-z0-9._ -]*$/.test(part)))throw new NativeError('OFE_NATIVE_PATH','The saved document path is not a safe relative Markdown path.');
    await this.checkRoot(root,authority);let parent=root.path;
    for(const part of parts.slice(0,-1)){parent=join(parent,part);await mkdir(parent,{mode:0o700,recursive:true});const info=await lstat(parent);if(info.isSymbolicLink()||!info.isDirectory())throw new NativeError('OFE_NATIVE_PATH','Native exports never follow linked directories.');}
    let destination=join(parent,parts.at(-1)!);
    const existing=async(path:string)=>{try{return await this.read(this.remember(root,path,'markdown'),authority);}catch(error){if(error&&typeof error==='object'&&'code'in error&&error.code==='ENOENT')return null;throw error;}};
    let previous=await existing(destination);
    if(previous&&previous.contentHash!==saved.contentHash){
      if(!keepBoth)throw new NativeError('OFE_NATIVE_CONFLICT','Both versions were preserved. The chosen folder has a different file at this path. Explicitly export a separate server copy or review/import the local version.');
      destination=join(parent,`${basename(destination,'.md')}.server-v${saved.version}-${saved.contentHash.slice(0,12)}.md`);previous=await existing(destination);
    }
    if(previous&&previous.contentHash!==saved.contentHash)throw new NativeError('OFE_NATIVE_CONFLICT','The separate server-copy filename also contains different content. Neither local file was overwritten.');
    let created=false;
    if(!previous){
      await authority.verify();await authority.resource(resource);
      const temporary=join(parent,`.ofe-export-${randomUUID()}.tmp`);
      try{
        const handle=await open(temporary,'wx',0o600);
        try{await handle.writeFile(saved.content,'utf8');await handle.sync();}finally{await handle.close();}
        await link(temporary,destination);created=true;
      }finally{await rm(temporary,{force:true});}
    }
    const file=this.remember(root,destination,'markdown');
    try{
      const value=await this.read(file,authority);await authority.resource(resource);await authority.verify();file.resource=resource;this.bindings.set(`${authority.key}:${resourceKey(resource)}`,file.id);return value;
    }catch(error){if(created)throw new NativeError('OFE_NATIVE_PARTIAL','A new local copy was created before the source/session changed. No new source association was retained. Inspect the selected folder; existing files were preserved.');throw error;}
  }
}
