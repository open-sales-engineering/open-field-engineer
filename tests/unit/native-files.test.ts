import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {mkdtemp,mkdir,writeFile,readFile,rm,symlink,link,rename,readdir,realpath} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID,createHash} from 'node:crypto';
import {documentSchema,desktopRequestSchema} from '@ofe/contracts/domain';
import {NativeFiles,NativeError,nativeEditorUri,type NativeAuthority} from '../../apps/desktop/src/native-files';

const digest=(content:string)=>createHash('sha256').update(content).digest('hex');
describe('opaque native local file permissions without server filesystem authority',()=>{
  let base:string,root:string,chosen:string,files:NativeFiles,authority:NativeAuthority,document:ReturnType<typeof documentSchema.parse>;
  const opener=vi.fn<(path:string)=>Promise<string>>();
  beforeEach(async()=>{
    base=await mkdtemp(join(tmpdir(),'ofe-native-files-'));root=join(base,'selected-vault');await mkdir(root);chosen=join(root,'local.md');opener.mockReset().mockResolvedValue('');
    document=documentSchema.parse({id:randomUUID(),title:'Synthetic server note',path:'knowledge/topic.md',content:'# Synthetic server content\n',contentHash:digest('# Synthetic server content\n'),kind:'knowledge',version:3,projection:'ready',updatedAt:'2026-01-05T12:00:00.000Z'});
    authority={scope:{userId:randomUUID(),workspaceId:randomUUID()},key:'synthetic-owned-session-workspace',verify:vi.fn(async()=>{}),resource:vi.fn(async resource=>{if(resource.kind!=='document'||resource.id!==document.id||resource.version!==document.version)throw new NativeError('OFE_NATIVE_STALE','Synthetic source changed.');return document;})};
    files=new NativeFiles({chooseFolder:async()=>root,chooseFile:async()=>chosen,openPath:opener});
  });
  afterEach(async()=>{await rm(base,{recursive:true,force:true});});
  it('returns metadata-only inventories and explicitly selected UTF-8 content without absolute paths',async()=>{
    await writeFile(chosen,'# Synthetic local source\n');const folder=await files.selectFolder(authority);expect(folder).toMatchObject({name:'selected-vault'});expect(await files.currentFolder(authority)).toEqual(folder);
    const inventory=await files.listFiles(authority,folder!.id);expect(inventory).toHaveLength(1);expect(inventory[0]).not.toHaveProperty('content');expect(JSON.stringify(inventory)).not.toContain(base);
    const selected=await files.readFile(authority,inventory[0]!.id);expect(selected.content).toBe('# Synthetic local source\n');expect(selected.contentHash).toBe(digest(selected.content));expect(opener).not.toHaveBeenCalled();
  });
  it('rejects cross-session/workspace handles and raw renderer filesystem paths',async()=>{
    await writeFile(chosen,'Synthetic private local text');const selected=await files.selectFile(authority,'markdown'),other={...authority,key:'different-synthetic-workspace'};
    await expect(files.readFile(other,selected!.id)).rejects.toMatchObject({code:'OFE_NATIVE_SCOPE'});
    expect(desktopRequestSchema.safeParse({action:'file-read',scope:authority.scope,fileId:selected!.id,path:chosen}).success).toBe(false);expect(opener).not.toHaveBeenCalled();
    files.clear();await expect(files.readFile(authority,selected!.id)).rejects.toMatchObject({code:'OFE_NATIVE_SCOPE'});
  });
  it('rejects symbolic links, hard links and replaced folder anchors without reading outside a grant',async()=>{
    const outside=join(base,'outside.md');await writeFile(outside,'Synthetic outside source');await symlink(outside,chosen);
    await expect(files.selectFile(authority,'markdown')).rejects.toMatchObject({code:'OFE_NATIVE_PATH'});await rm(chosen);await link(outside,chosen);
    await expect(files.selectFile(authority,'markdown')).rejects.toMatchObject({code:'OFE_NATIVE_FILE'});await rm(chosen);await writeFile(chosen,'Synthetic inside source');
    const folder=await files.selectFolder(authority);await rename(root,join(base,'displaced-vault'));await mkdir(root);
    await expect(files.listFiles(authority,folder!.id)).rejects.toMatchObject({code:'OFE_NATIVE_RELINK'});
  });
  it('permits a regular editor atomic save but requires the current content hash before opening',async()=>{
    await writeFile(chosen,'Synthetic first version');const first=await files.selectFile(authority,'markdown');const temporary=join(root,'replacement.tmp');await writeFile(temporary,'Synthetic reviewed second version');await rename(temporary,chosen);
    const second=await files.readFile(authority,first!.id);expect(second.contentHash).not.toBe(first!.contentHash);
    await expect(files.openFile(authority,first!.id,first!.contentHash)).rejects.toMatchObject({code:'OFE_NATIVE_STALE'});expect(opener).not.toHaveBeenCalled();
    await files.openFile(authority,first!.id,second.contentHash);expect(opener).toHaveBeenCalledExactlyOnceWith(await realpath(chosen));
  });
  it('never overwrites local edits and creates a separate explicitly requested server copy',async()=>{
    await mkdir(join(root,'knowledge'));await writeFile(join(root,document.path),'# Synthetic local edits\n');const folder=await files.selectFolder(authority);
    await expect(files.exportDocument(authority,folder!.id,document.id,document.version)).rejects.toMatchObject({code:'OFE_NATIVE_CONFLICT'});
    const exported=await files.exportDocument(authority,folder!.id,document.id,document.version,true);
    expect(await readFile(join(root,document.path),'utf8')).toBe('# Synthetic local edits\n');expect(exported.relativePath).toContain('.server-v3-');expect(exported.content).toBe(document.content);
    expect(await files.resourceFile(authority,{kind:'document',id:document.id,version:document.version})).toMatchObject({id:exported.id});expect((await readdir(join(root,'knowledge'))).some(path=>path.startsWith('.ofe-export'))).toBe(false);
  });
  it('does not relabel changed content or open a stale server binding',async()=>{
    await writeFile(chosen,'# Different synthetic content\n');const selected=await files.selectFile(authority,'markdown'),resource={kind:'document' as const,id:document.id,version:document.version};
    await expect(files.bindResource(authority,selected!.id,resource)).rejects.toMatchObject({code:'OFE_NATIVE_CONTENT'});
    await writeFile(chosen,document.content);const matching=await files.readFile(authority,selected!.id);await files.bindResource(authority,matching.id,resource);document={...document,version:4};
    await expect(files.openFile(authority,matching.id,matching.contentHash)).rejects.toMatchObject({code:'OFE_NATIVE_STALE'});expect(opener).not.toHaveBeenCalled();
  });
  it('reports a created-but-unlinked copy explicitly if source authority changes after export',async()=>{
    const original=authority.resource;let checks=0;authority.resource=async resource=>{if(++checks===3)throw new NativeError('OFE_NATIVE_STALE','Synthetic source changed.');return original(resource);};const folder=await files.selectFolder(authority);
    await expect(files.exportDocument(authority,folder!.id,document.id,document.version)).rejects.toMatchObject({code:'OFE_NATIVE_PARTIAL'});
    expect(await readFile(join(root,document.path),'utf8')).toBe(document.content);expect((await readdir(join(root,'knowledge'))).some(path=>path.startsWith('.ofe-export'))).toBe(false);
    authority.resource=original;expect(await files.resourceFile(authority,{kind:'document',id:document.id,version:document.version})).toBeNull();
  });
  it('enforces real byte, character and encoding limits instead of truncating selected files',async()=>{
    await writeFile(chosen,Buffer.from([0xff,0xff]));await expect(files.selectFile(authority,'markdown')).rejects.toMatchObject({code:'OFE_NATIVE_ENCODING'});
    await writeFile(chosen,'x'.repeat(1_000_001));await expect(files.selectFile(authority,'markdown')).rejects.toMatchObject({code:'OFE_NATIVE_FILE'});
    chosen=join(root,'attachment.txt');await writeFile(chosen,'x'.repeat(250_001));await expect(files.selectFile(authority,'transcript')).rejects.toMatchObject({code:'OFE_NATIVE_LIMIT'});
  });
  it('accepts the exact UTF-8 byte/character boundary and refuses unsafe server paths',async()=>{
    const content='\u00e9'.repeat(500_000);await writeFile(chosen,content);expect((await files.selectFile(authority,'markdown'))?.bytes).toBe(1_000_000);
    document={...document,path:'../outside.md'};const folder=await files.selectFolder(authority);await expect(files.exportDocument(authority,folder!.id,document.id,document.version)).rejects.toMatchObject({code:'OFE_NATIVE_PATH'});
  });
  it('admits exactly two hundred Markdown files and refuses the next rather than silently omitting it',async()=>{
    for(let i=0;i<200;i++)await writeFile(join(root,`${String(i).padStart(3,'0')}.md`),'Synthetic bounded inventory.');
    const folder=await files.selectFolder(authority);expect(await files.listFiles(authority,folder!.id)).toHaveLength(200);
    await writeFile(join(root,'201.md'),'Synthetic overflow.');await expect(files.listFiles(authority,folder!.id)).rejects.toMatchObject({code:'OFE_NATIVE_LIMIT'});
  });
  it('bounds visited entries even when none are Markdown and does not traverse hidden private directories',async()=>{
    await mkdir(join(root,'.private'));await writeFile(join(root,'.private','synthetic-private.md'),'Synthetic excluded private source.');
    for(let i=0;i<1999;i++)await writeFile(join(root,`${i}.txt`),'Synthetic non-Markdown entry.');
    const folder=await files.selectFolder(authority);expect(await files.listFiles(authority,folder!.id)).toEqual([]);
    await writeFile(join(root,'entry-overflow.txt'),'Synthetic overflow.');await expect(files.listFiles(authority,folder!.id)).rejects.toMatchObject({code:'OFE_NATIVE_LIMIT'});
  });
  it('does not retain a folder permission when identity changes while the picker is pending',async()=>{
    authority.verify=async()=>{throw new NativeError('OFE_NATIVE_STALE','Synthetic session changed while choosing a folder.');};
    await expect(files.selectFolder(authority)).rejects.toMatchObject({code:'OFE_NATIVE_STALE'});expect(await files.currentFolder(authority)).toBeNull();
  });
  it('builds only fixed encoded specialized-editor file URIs without content, commands or callbacks',()=>{
    const path='/synthetic local vault/note%2Fnot-a-subdirectory?#data.md',vscode=new URL(nativeEditorUri(path,'vscode')),obsidian=new URL(nativeEditorUri(path,'obsidian'));
    expect(vscode.protocol).toBe('vscode:');expect(vscode.hostname).toBe('file');expect(decodeURIComponent(vscode.pathname)).toBe(path);expect(vscode.search).toBe('');expect(vscode.hash).toBe('');
    expect(obsidian.protocol).toBe('obsidian:');expect(obsidian.hostname).toBe('open');expect([...obsidian.searchParams.keys()]).toEqual(['path']);expect(obsidian.searchParams.get('path')).toBe(path);
  });
  it('uses the fixed specialized open action and rejects an incompatible transcript editor without launching anything',async()=>{
    const external=vi.fn<(url:string)=>Promise<void>>().mockResolvedValue(undefined),service=new NativeFiles({chooseFolder:async()=>root,chooseFile:async()=>chosen,openPath:opener,openExternal:external});
    await writeFile(chosen,'# Synthetic registered-vault note');const selected=await service.selectFile(authority,'markdown');await service.openFile(authority,selected!.id,selected!.contentHash,'obsidian');
    expect(new URL(external.mock.calls[0]![0]).searchParams.get('path')).toBe(await realpath(chosen));expect(opener).not.toHaveBeenCalled();external.mockClear();
    chosen=join(root,'attachment.txt');await writeFile(chosen,'Synthetic transcript.');const transcript=await service.selectFile(authority,'transcript');await expect(service.openFile(authority,transcript!.id,transcript!.contentHash,'obsidian')).rejects.toMatchObject({code:'OFE_NATIVE_EDITOR'});expect(external).not.toHaveBeenCalled();
  });
});
