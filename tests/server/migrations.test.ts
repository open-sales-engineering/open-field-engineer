import {describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {migrate} from '../../apps/server/src/migrate';
import {dropTestDatabase} from '../support/database';

describe('ordered reversible PostgreSQL migrations',()=>{
  it('upgrades topic metadata without changing existing call labels, identities or timestamps',async()=>{
    const connection=process.env.MIGRATION_DATABASE_URL;if(!connection)throw new Error('Configure the isolated local migration database.');
    const url=new URL(connection);if(!['localhost','127.0.0.1'].includes(url.hostname))throw new Error('Migration fixtures require a loopback database.');
    const name=`ofe_migration_${randomUUID().replaceAll('-','')}`,admin=new pg.Pool({connectionString:connection,max:1});url.pathname=`/${name}`;
    try{
      await admin.query(`CREATE DATABASE "${name}"`);
      await migrate(url.toString(),process.env.OFE_RUNTIME_DB_PASSWORD);
      const client=new pg.Pool({connectionString:url.toString(),max:1});
      try{
        const beforeCompany=async()=>{
          while((await client.query("SELECT 1 FROM schema_migrations WHERE version='047_company_configuration.sql'")).rowCount)await migrate(url.toString(),process.env.OFE_RUNTIME_DB_PASSWORD,true);
        };
        await beforeCompany();
        const workspaceId=randomUUID(),userId=randomUUID(),accountId=randomUUID(),topicId=randomUUID(),callId=randomUUID();
        await client.query("INSERT INTO users(id,email,display_name) VALUES($1,'migration-company@example.test','Synthetic migration owner')",[userId]);
        await client.query("INSERT INTO workspaces(id,name) VALUES($1,'Synthetic migration workspace')",[workspaceId]);
        await client.query("INSERT INTO memberships(workspace_id,user_id,role) VALUES($1,$2,'owner')",[workspaceId,userId]);
        await client.query('INSERT INTO accounts(workspace_id,id,body,created_by) VALUES($1,$2,$3,$4)',[workspaceId,accountId,{id:accountId,name:'Synthetic migration customer'},userId]);
        await client.query("INSERT INTO workspace_catalog(workspace_id,id,kind,body,created_by) VALUES($1,$2,'topic',$3,$4)",[workspaceId,topicId,{name:'Synthetic historical topic',description:'Original description'},userId]);
        const call={id:callId,accountId,title:'Synthetic historical call',kind:'demo',topic:'Synthetic historical topic',date:'2026-03-25',notes:'Original evidence.',createdAt:'2026-03-25T10:00:00.000Z',updatedAt:'2026-03-25T10:00:00.000Z'};
        await client.query("INSERT INTO entries(workspace_id,id,kind,account_id,body,created_by) VALUES($1,$2,'engagement',$3,$4,$5)",[workspaceId,callId,accountId,call,userId]);
        const before=(await client.query('SELECT body,updated_at FROM entries WHERE workspace_id=$1 AND id=$2',[workspaceId,callId])).rows[0];
        await migrate(url.toString(),process.env.OFE_RUNTIME_DB_PASSWORD);
        const catalog=(await client.query('SELECT id,version,body FROM workspace_catalog WHERE workspace_id=$1',[workspaceId])).rows[0];
        expect(catalog).toEqual({id:topicId,version:1,body:{name:'Synthetic historical topic',description:'Original description',position:0,retired:false}});
        expect((await client.query('SELECT body,updated_at FROM entries WHERE workspace_id=$1 AND id=$2',[workspaceId,callId])).rows[0]).toEqual(before);
        await beforeCompany();
        expect((await client.query('SELECT body,updated_at FROM entries WHERE workspace_id=$1 AND id=$2',[workspaceId,callId])).rows[0]).toEqual(before);
        await migrate(url.toString(),process.env.OFE_RUNTIME_DB_PASSWORD);
      }finally{await client.end();}
    }finally{try{await dropTestDatabase(admin,name);}finally{await admin.end();}}
  },30_000);
  it('applies, rolls back and reapplies the complete schema in an isolated database',async()=>{
    const connection=process.env.MIGRATION_DATABASE_URL;if(!connection)throw new Error('Configure the isolated local migration database.');
    const url=new URL(connection);if(!['localhost','127.0.0.1'].includes(url.hostname))throw new Error('Migration fixtures require a loopback database.');
    const name=`ofe_migration_${randomUUID().replaceAll('-','')}`;const admin=new pg.Pool({connectionString:connection,max:1});url.pathname=`/${name}`;
    try{
      await admin.query(`CREATE DATABASE "${name}"`);
      await migrate(url.toString(),process.env.OFE_RUNTIME_DB_PASSWORD);
      const schema=new pg.Pool({connectionString:url.toString(),max:1});
      let count:number;
      try{count=Number((await schema.query('SELECT count(*) FROM schema_migrations')).rows[0]?.count);expect(count).toBeGreaterThanOrEqual(14);}
      finally{await schema.end();}
      for(let index=0;index<count;index++)await migrate(url.toString(),process.env.OFE_RUNTIME_DB_PASSWORD,true);
      const empty=new pg.Pool({connectionString:url.toString(),max:1});
      try{expect((await empty.query("SELECT to_regclass('public.users') AS name")).rows[0]?.name).toBeNull();}
      finally{await empty.end();}
      await migrate(url.toString(),process.env.OFE_RUNTIME_DB_PASSWORD);
    }finally{try{await dropTestDatabase(admin,name);}finally{await admin.end();}}
  },30_000);
});
