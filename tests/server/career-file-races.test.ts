import {beforeEach,afterEach,describe,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {readFile,writeFile,readdir,symlink} from 'node:fs/promises';
import {join} from 'node:path';
import {testServer,TestClient,testRepository} from '../support/server';
import {CareerFileService} from '../../apps/server/src/career-files';
import {CareerService} from '../../apps/server/src/career';

const hooks=vi.hoisted(()=>({beforeInstall:undefined as ((file:string)=>Promise<void>)|undefined}));
vi.mock('node:fs/promises',async()=>{
  const fs=await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises');
  return{...fs,link:async(from:string,to:string)=>{
    if(from.endsWith('.tmp')&&hooks.beforeInstall){const hook=hooks.beforeInstall;hooks.beforeInstall=undefined;await hook(to);}
    return fs.link(from,to);
  }};
});
describe('private Markdown displacement and rollback',()=>{
  let server:Awaited<ReturnType<typeof testServer>>,client:TestClient;
  beforeEach(async()=>{server=await testServer();client=new TestClient(server.origin);await client.login();});
  afterEach(async()=>{hooks.beforeInstall=undefined;vi.restoreAllMocks();await server.close();});
  async function setup(){
    await client.request('/api/v1/career/records','POST',{kind:'brag',data:{title:'Synthetic race evidence',description:'Original committed outcome.',date:'2026-03-16',sourceType:'manual',sourceId:randomUUID(),evidenceUrl:'',evidenceLabel:'Synthetic source'}});
    const repo=await testRepository(server,client),service=new CareerFileService(repo);
    const folder=join(repo.config.dataDirectory,'workspaces',client.workspaceId,'private',repo.principal.user.id,'career');
    return{repo,service,folder,path:join(folder,'impact-ledger.md')};
  }
  it('does not overwrite an external file installed between displacement and projection',async()=>{
    const {service,path}=await setup();const original=await readFile(path,'utf8');
    await writeFile(path,'Reviewed synthetic external version.');
    const file=(await service.observed()).find(file=>file.path==='impact-ledger.md')!;
    hooks.beforeInstall=target=>writeFile(target,'Late synthetic external version.');
    await expect(service.resolve({path:file.path,expectedVersion:file.version,expectedDiskHash:file.diskHash,action:'project-records'})).rejects.toMatchObject({code:'OFE_CAREER_FILE_STALE'});
    expect(await readFile(path,'utf8')).toBe('Late synthetic external version.');
    const history=await service.history();
    expect(history.some(row=>row.content==='Reviewed synthetic external version.')).toBe(true);
    expect(history.some(row=>row.content===original)).toBe(true);
  });
  it('retains displaced content on database rollback and imports it before later cleanup',async()=>{
    const {repo,service,path,folder}=await setup();const original=await readFile(path,'utf8');
    await repo.transaction(client=>client.query("UPDATE career_records SET body=jsonb_set(body,'{description}','\"New committed synthetic outcome.\"'),version=version+1 WHERE workspace_id=$1 AND user_id=$2 AND kind='brag'",[repo.principal.workspaceId,repo.principal.user.id]),true);
    const state=await new CareerService(repo).list(),transaction=repo.transaction.bind(repo);
    vi.spyOn(repo,'transaction').mockImplementationOnce(callback=>transaction(async client=>{await callback(client);throw new Error('Synthetic database rollback.');}));
    await expect(service.project(state)).rejects.toThrow('Synthetic database rollback.');
    expect((await readdir(folder)).some(file=>file.includes('.ofe-recovery.'))).toBe(true);
    await service.project(state);
    expect((await service.history()).some(row=>row.content===original)).toBe(true);
    expect((await readdir(folder)).some(file=>file.includes('.ofe-recovery.'))).toBe(false);
  });
  it('rejects a symbolic-link Markdown file rather than importing its target',async()=>{
    const {service,repo,folder}=await setup();const target=join(repo.config.dataDirectory,'synthetic-outside.md');
    await writeFile(target,'Synthetic outside content.');await symlink(target,join(folder,'weekly'));
    await expect(service.project({records:[{id:randomUUID(),kind:'weekly',data:{weekOf:'2026-03-16',title:'Synthetic week',bullets:Array.from({length:5},()=>({text:'Synthetic impact.',sourceIds:[randomUUID()]}))},version:1,createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()}]})).rejects.toMatchObject({code:'OFE_CAREER_FILE_PATH'});
  });
});
