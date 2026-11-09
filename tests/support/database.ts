import type {Pool} from 'pg';
import {setTimeout as delay} from 'node:timers/promises';

export async function dropTestDatabase(admin:Pool,name:string){
  if(!/^ofe_(?:test|migration)_[a-f0-9]{32}$/.test(name))throw new Error('Refusing to drop a database that was not generated for an isolated test.');
  const deadline=Date.now()+5000;
  while(Number((await admin.query('SELECT count(*)::integer AS connections FROM pg_stat_activity WHERE datname=$1',[name])).rows[0]?.connections)>0){
    if(Date.now()>=deadline)throw new Error('Isolated test database connections did not drain. No connection was forcibly terminated.');
    await delay(50);
  }
  await admin.query(`DROP DATABASE IF EXISTS "${name}"`);
}
