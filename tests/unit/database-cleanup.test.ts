import {describe,expect,it} from 'vitest';
import pg from 'pg';
import {dropTestDatabase} from '../support/database';

describe('isolated database cleanup',()=>{
  it('never connects to or drops production/development database names',async()=>{
    const pool=new pg.Pool({connectionString:'postgres://fixture:unused@127.0.0.1:1/ofe_development'});
    try{
      for(const name of['ofe','ofe_development','ofe_test_not-a-generated-uuid']){
        await expect(dropTestDatabase(pool,name)).rejects.toThrow(/not generated for an isolated test/);
      }
    }finally{await pool.end();}
  });
});
