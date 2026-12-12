import {describe,expect,it} from 'vitest';
import {randomUUID,createHash} from 'node:crypto';
import {readFile,readdir} from 'node:fs/promises';
import pg from 'pg';
import {migrate} from '../../apps/server/src/migrate';
import {dropTestDatabase} from '../support/database';

async function fixture(action:(scope:{url:string;owner:pg.Pool})=>Promise<void>){
  const connection=process.env.MIGRATION_DATABASE_URL;if(!connection)throw new Error('Configure the isolated local migration database.');
  const url=new URL(connection);if(!['localhost','127.0.0.1'].includes(url.hostname))throw new Error('Migration fixtures require a loopback database.');
  const name=`ofe_migration_${randomUUID().replaceAll('-','')}`,admin=new pg.Pool({connectionString:connection,max:1});url.pathname=`/${name}`;
  let owner:pg.Pool|undefined,failure:{error:unknown}|undefined;
  try{
    await admin.query(`CREATE DATABASE "${name}"`);owner=new pg.Pool({connectionString:url.toString(),max:1});
    await action({url:url.toString(),owner});
  }catch(error){failure={error};}
  const cleanup:unknown[]=[];
  for(const close of[async()=>{await owner?.end();},async()=>{await dropTestDatabase(admin,name);},async()=>{await admin.end();}])try{await close();}catch(error){cleanup.push(error);}
  if(cleanup.length)throw new AggregateError([...(failure?[failure.error]:[]),...cleanup],'Migration fixture cleanup failed after attempting every owned resource.',failure?{cause:failure.error}:undefined);
  if(failure)throw failure.error;
}
describe('consolidated prototype PostgreSQL baseline',()=>{
  it('checksums the baseline and incremental auth migration and preserves records on reapply',async()=>fixture(async({url,owner})=>{
    const files=(await readdir(new URL('../../apps/server/migrations/',import.meta.url))).filter(file=>file.endsWith('.sql')).sort();
    expect(files).toEqual(['001_initial.down.sql','001_initial.sql','002_initial_password_change.down.sql','002_initial_password_change.sql','003_workspace_vocabulary.down.sql','003_workspace_vocabulary.sql']);
    await migrate(url,process.env.OFE_RUNTIME_DB_PASSWORD);
    const applied=(await owner.query('SELECT version,checksum,applied_at FROM schema_migrations')).rows;
    expect(applied).toHaveLength(3);
    for(const migration of applied){
      const sql=await readFile(new URL(`../../apps/server/migrations/${migration.version}`,import.meta.url),'utf8');
      expect(migration.checksum).toBe(createHash('sha256').update(sql).digest('hex'));
    }
    expect((await owner.query('SELECT singleton,protected,signer_fingerprint,recovery_review_required FROM installation_protection')).rows).toEqual([{singleton:true,protected:false,signer_fingerprint:null,recovery_review_required:false}]);
    for(const table of['career_records','credentials','configurations','jobs','workspace_company_configurations','model_capability_snapshots']){
      const relation=(await owner.query("SELECT relrowsecurity,relforcerowsecurity FROM pg_class WHERE oid=to_regclass($1)",[`public.${table}`])).rows[0];
      expect(relation,table).toEqual({relrowsecurity:true,relforcerowsecurity:true});
    }
    expect((await owner.query("SELECT has_table_privilege('ofe_app','schema_migrations','SELECT') AS history,has_table_privilege('ofe_app','installation_protection','UPDATE') AS protection")).rows[0]).toEqual({history:false,protection:false});
    const id=randomUUID();await owner.query("INSERT INTO workspaces(id,name) VALUES($1,'Synthetic baseline workspace')",[id]);
    await migrate(url,process.env.OFE_RUNTIME_DB_PASSWORD);
    expect((await owner.query('SELECT name FROM workspaces WHERE id=$1',[id])).rows[0]?.name).toBe('Synthetic baseline workspace');
    expect((await owner.query('SELECT version,checksum,applied_at FROM schema_migrations')).rows).toEqual(applied);
  }));
  it('rolls back the complete populated migration chain and recreates it',async()=>fixture(async({url,owner})=>{
    await migrate(url,process.env.OFE_RUNTIME_DB_PASSWORD);
    const id=randomUUID(),userId=randomUUID(),accountId=randomUUID(),providerId=randomUUID(),callId=randomUUID(),jobId=randomUUID(),policyId=randomUUID();
    await owner.query("INSERT INTO users(id,email,display_name) VALUES($1,'baseline-rollback@example.test','Synthetic baseline owner')",[userId]);
    await owner.query("INSERT INTO workspaces(id,name,demo_owner_id,demo_dataset_version,demo_generation,demo_seeded_at) VALUES($1,'Synthetic disposable prototype',$2,1,1,now())",[id,userId]);
    await owner.query("INSERT INTO memberships(workspace_id,user_id,role) VALUES($1,$2,'owner')",[id,userId]);
    await owner.query("INSERT INTO accounts(workspace_id,id,body,created_by) VALUES($1,$2,'{}',$3)",[id,accountId,userId]);
    await owner.query("INSERT INTO configurations(workspace_id,user_id,id,kind,body) VALUES($1,$2,$3,'provider','{}')",[id,userId,providerId]);
    await owner.query("INSERT INTO entries(workspace_id,id,kind,account_id,body,created_by) VALUES($1,$2,'engagement',$3,'{}',$4)",[id,callId,accountId,userId]);
    await owner.query("INSERT INTO jobs(workspace_id,id,user_id,kind,status,request) VALUES($1,$2,$3,'synthetic','completed','{}')",[id,jobId,userId]);
    await owner.query("INSERT INTO preparation_policies(workspace_id,user_id,id,incarnation,account_id,provider_id,label,body) VALUES($1,$2,$3,$4,$5,$6,'Synthetic rollback policy','{}')",[id,userId,policyId,randomUUID(),accountId,providerId]);
    await owner.query("INSERT INTO preparation_admissions(workspace_id,user_id,id,policy_id,policy_version,call_id,source_key,request,proof,job_id) VALUES($1,$2,$3,$4,1,$5,'synthetic-rollback-source','{}','{}',$6)",[id,userId,randomUUID(),policyId,callId,jobId]);
    const catalogId=randomUUID();
    await owner.query("INSERT INTO workspace_catalog(workspace_id,id,kind,body,created_by) VALUES($1,$2,'stage',$3,$4)",[id,catalogId,{name:'Synthetic stage',outcome:'open'},userId]);
    await expect(migrate(url,process.env.OFE_RUNTIME_DB_PASSWORD,true)).rejects.toThrow(/Remove workspace-defined stages/);
    await owner.query('DELETE FROM workspace_catalog WHERE workspace_id=$1 AND id=$2',[id,catalogId]);
    for(let step=0;step<3;step++)await migrate(url,process.env.OFE_RUNTIME_DB_PASSWORD,true);
    expect((await owner.query('SELECT count(*)::integer AS count FROM schema_migrations')).rows[0]?.count).toBe(0);
    expect((await owner.query("SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename")).rows).toEqual([{tablename:'schema_migrations'}]);
    expect((await owner.query("SELECT proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public'")).rows).toEqual([]);
    await migrate(url,process.env.OFE_RUNTIME_DB_PASSWORD);
    expect((await owner.query('SELECT version FROM schema_migrations ORDER BY version')).rows).toEqual([{version:'001_initial.sql'},{version:'002_initial_password_change.sql'},{version:'003_workspace_vocabulary.sql'}]);
    expect((await owner.query('SELECT count(*)::integer AS count FROM workspaces')).rows[0]?.count).toBe(0);
  }));
  it('does not remove an outstanding initial-password restriction during rollback',async()=>fixture(async({url,owner})=>{
    await migrate(url,process.env.OFE_RUNTIME_DB_PASSWORD);
    const id=randomUUID();await owner.query("INSERT INTO users(id,email,display_name,password_change_required) VALUES($1,'synthetic-pending@example.test','Synthetic pending owner',true)",[id]);
    await migrate(url,process.env.OFE_RUNTIME_DB_PASSWORD,true);
    await expect(migrate(url,process.env.OFE_RUNTIME_DB_PASSWORD,true)).rejects.toThrow(/Complete initial password changes/);
    expect((await owner.query('SELECT password_change_required FROM users WHERE id=$1',[id])).rows[0]?.password_change_required).toBe(true);
    await owner.query('UPDATE users SET password_change_required=false WHERE id=$1',[id]);
    await migrate(url,process.env.OFE_RUNTIME_DB_PASSWORD,true);
    expect((await owner.query('SELECT id FROM users WHERE id=$1',[id])).rows).toHaveLength(1);
    await migrate(url,process.env.OFE_RUNTIME_DB_PASSWORD);
    expect((await owner.query('SELECT password_change_required FROM users WHERE id=$1',[id])).rows[0]?.password_change_required).toBe(false);
  }));
  it('refuses unknown or mixed prototype histories in either direction without applying schema or deleting records',async()=>fixture(async({url,owner})=>{
    await owner.query('CREATE TABLE schema_migrations(version text PRIMARY KEY,checksum text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now())');
    const sql=await readFile(new URL('../../apps/server/migrations/001_initial.sql',import.meta.url),'utf8');
    await owner.query("INSERT INTO schema_migrations(version,checksum) VALUES('001_initial.sql',$1),('048_demo_workspaces.sql',$2)",[createHash('sha256').update(sql).digest('hex'),'0'.repeat(64)]);
    await owner.query("CREATE TABLE legacy_sentinel(value text NOT NULL); INSERT INTO legacy_sentinel VALUES('Synthetic previous prototype data')");
    for(const rollback of[false,true])await expect(migrate(url,process.env.OFE_RUNTIME_DB_PASSWORD,rollback)).rejects.toMatchObject({code:'OFE_MIGRATION_HISTORY'});
    expect((await owner.query('SELECT value FROM legacy_sentinel')).rows).toEqual([{value:'Synthetic previous prototype data'}]);
    expect((await owner.query("SELECT to_regclass('public.users') AS name")).rows[0]?.name).toBeNull();
    expect((await owner.query('SELECT count(*)::integer AS count FROM schema_migrations')).rows[0]?.count).toBe(2);
  }));
  it('rejects changed checksums before up or down and preserves the existing baseline data',async()=>fixture(async({url,owner})=>{
    await migrate(url,process.env.OFE_RUNTIME_DB_PASSWORD);
    const id=randomUUID();await owner.query("INSERT INTO workspaces(id,name) VALUES($1,'Synthetic checksum sentinel')",[id]);
    await owner.query('UPDATE schema_migrations SET checksum=$1',['f'.repeat(64)]);
    for(const rollback of[false,true])await expect(migrate(url,process.env.OFE_RUNTIME_DB_PASSWORD,rollback)).rejects.toMatchObject({code:'OFE_MIGRATION_HISTORY'});
    expect((await owner.query('SELECT name FROM workspaces WHERE id=$1',[id])).rows[0]?.name).toBe('Synthetic checksum sentinel');
    expect((await owner.query('SELECT checksum FROM schema_migrations')).rows[0]?.checksum).toBe('f'.repeat(64));
  }));
});
