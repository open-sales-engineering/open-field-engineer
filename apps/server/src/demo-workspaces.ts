import {randomUUID} from 'node:crypto';
import {rm} from 'node:fs/promises';
import {join} from 'node:path';
import {z} from 'zod';
import type {PoolClient} from 'pg';
import {demoDatasetVersion,demoWorkspaceCreateSchema,demoWorkspaceResetSchema,idSchema} from '@ofe/contracts';
import {demoWorkspaceResultSchema} from '@ofe/contracts/runtime';
import type {AuthService,AuthenticatedSession} from './auth.js';
import {demoWorkspaceInfo} from './database.js';
import {OperationError,logFailure} from './errors.js';
import {seedDemoWorkspace} from './demo-data.js';

export class DemoWorkspaceService{
  constructor(readonly auth:AuthService){}
  private async transaction<T>(session:AuthenticatedSession,action:(client:PoolClient)=>Promise<T>){
    const database=this.auth.database;
    await database.assertAdmission();
    const client=await database.pool.connect();
    try{
      await client.query('BEGIN');
      const active=await client.query("SELECT u.id FROM users u JOIN sessions s ON s.user_id=u.id WHERE u.id=$1 AND u.is_active AND s.id_hash=$2 AND s.expires_at>now() AND s.last_seen_at>now()-interval '12 hours' FOR UPDATE OF u",[session.user.id,session.hash]);
      if(!active.rowCount)throw new OperationError('OFE_AUTH_REQUIRED','Your session expired. Sign in again.',401);
      const result=await action(client);
      await database.assertAdmission();
      await client.query('COMMIT');
      return result;
    }catch(error){await client.query('ROLLBACK');throw error;}
    finally{client.release();}
  }
  private async populate(client:PoolClient,id:string,userId:string,now:Date,revision=1){
    await client.query("SELECT set_config('ofe.user_id',$1,true),set_config('ofe.workspace_id',$2,true)",[userId,id]);
    await client.query("INSERT INTO memberships(workspace_id,user_id,role) VALUES($1,$2,'owner') ON CONFLICT DO NOTHING",[id,userId]);
    await seedDemoWorkspace(client,id,userId,now,revision);
  }
  async create(session:AuthenticatedSession,input:unknown){
    demoWorkspaceCreateSchema.parse(input);
    return this.transaction(session,async client=>{
      let row=(await client.query('SELECT * FROM workspaces WHERE demo_owner_id=$1 FOR UPDATE',[session.user.id])).rows[0];
      const created=!row;
      if(!row){
        const id=randomUUID(),now=new Date();
        row=(await client.query('INSERT INTO workspaces(id,name,demo_owner_id,demo_dataset_version,demo_generation,demo_seeded_at) VALUES($1,$2,$3,$4,1,$5) RETURNING *',[id,'Demo workspace',session.user.id,demoDatasetVersion,now])).rows[0];
        await this.populate(client,id,session.user.id,now);
        await client.query('UPDATE workspaces SET revision=1 WHERE id=$1',[id]);
      }
      const value=demoWorkspaceResultSchema.parse({workspaceId:row.id,demo:demoWorkspaceInfo(row),session:await this.auth.sessionData(session,client)});
      return{created,value};
    });
  }
  async reset(session:AuthenticatedSession,workspaceId:string,input:unknown){
    idSchema.parse(workspaceId);
    const data=demoWorkspaceResetSchema.parse(input);
    const result=await this.transaction(session,async client=>{
      const row=(await client.query('SELECT * FROM workspaces WHERE id=$1 AND demo_owner_id=$2 FOR UPDATE',[workspaceId,session.user.id])).rows[0];
      if(!row)throw new OperationError('OFE_NOT_FOUND','Your demo workspace was not found.',404);
      const previous=demoWorkspaceInfo(row);
      if(previous?.generation!==data.expectedGeneration)throw new OperationError('OFE_DEMO_STALE','This demo was already reset in another client. Reload before confirming another reset.',409);
      const now=new Date();
      await client.query("SELECT set_config('ofe.user_id',$1,true),set_config('ofe.workspace_id',$2,true)",[session.user.id,workspaceId]);
      // Keep workspace/membership identities stable while their scoped data is reset.
      const roots=z.array(z.object({table_name:z.string().regex(/^[a-z_][a-z0-9_]*$/)})).parse((await client.query(`
        SELECT DISTINCT child.relname AS table_name
        FROM pg_constraint fk JOIN pg_class child ON child.oid=fk.conrelid
        JOIN pg_namespace ns ON ns.oid=child.relnamespace
        JOIN pg_attribute column_name ON column_name.attrelid=child.oid AND column_name.attname='workspace_id' AND column_name.attnum=ANY(fk.conkey)
        WHERE fk.contype='f' AND fk.confrelid='public.workspaces'::regclass
          AND ns.nspname='public' AND child.relname<>'memberships'
        ORDER BY child.relname
      `)).rows);
      for(const root of roots)await client.query(`DELETE FROM "${root.table_name}" WHERE workspace_id=$1`,[workspaceId]);
      const next=(await client.query('UPDATE workspaces SET revision=revision+1,demo_dataset_version=$2,demo_generation=demo_generation+1,demo_seeded_at=$3,updated_at=now() WHERE id=$1 RETURNING *',[workspaceId,demoDatasetVersion,now])).rows[0];
      await this.populate(client,workspaceId,session.user.id,now,Number(next.revision));
      return demoWorkspaceResultSchema.parse({workspaceId,demo:demoWorkspaceInfo(next),session:await this.auth.sessionData(session,client)});
    });
    try{await rm(join(this.auth.config.dataDirectory,'workspaces',workspaceId,'demo',String(data.expectedGeneration)),{recursive:true,force:true});}
    catch(error){
      logFailure('Obsolete demo file cleanup',error);
      result.warning='The demo data was reset, but obsolete demo files could not be removed. They cannot be reopened by this generation. Ask the server operator to clean up demo storage.';
    }
    return result;
  }
}
