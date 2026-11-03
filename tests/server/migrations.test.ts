import {describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {migrate} from '../../apps/server/src/migrate';

describe('ordered reversible PostgreSQL migrations',()=>{
  it('applies, rolls back and reapplies the complete schema in an isolated database',async()=>{
    const connection=process.env.MIGRATION_DATABASE_URL;if(!connection)throw new Error('Configure the isolated local migration database.');
    const url=new URL(connection);if(!['localhost','127.0.0.1'].includes(url.hostname))throw new Error('Migration fixtures require a loopback database.');
    const name=`ofe_migration_${randomUUID().replaceAll('-','')}`;const admin=new pg.Pool({connectionString:connection,max:1});url.pathname=`/${name}`;
    try{
      await admin.query(`CREATE DATABASE "${name}"`);
      await migrate(url.toString(),process.env.OFE_RUNTIME_DB_PASSWORD);
      const schema=new pg.Pool({connectionString:url.toString(),max:1});
      let count:number;
      try{count=Number((await schema.query('SELECT count(*) FROM schema_migrations')).rows[0]?.count);expect(count).toBeGreaterThanOrEqual(12);}
      finally{await schema.end();}
      for(let index=0;index<count;index++)await migrate(url.toString(),process.env.OFE_RUNTIME_DB_PASSWORD,true);
      const empty=new pg.Pool({connectionString:url.toString(),max:1});
      try{expect((await empty.query("SELECT to_regclass('public.users') AS name")).rows[0]?.name).toBeNull();}
      finally{await empty.end();}
      await migrate(url.toString(),process.env.OFE_RUNTIME_DB_PASSWORD);
    }finally{await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);await admin.end();}
  },30_000);
});
