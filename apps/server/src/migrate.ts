import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { z } from 'zod';
import { readConfig } from './config.js';

export class MigrationHistoryError extends Error{
  readonly code='OFE_MIGRATION_HISTORY';
  constructor(){super('This database migration history/checksums are incompatible with this checkout. No application schema was changed. Older prototype databases require explicit recreation after the baseline PR is merged; see docs/environments.md#prototype-baseline-reset. Do not edit applied checksums or roll back the old schema with these files.');this.name='MigrationHistoryError';}
}
export async function migrate(connectionString: string, runtimePassword?: string, rollback = false,protection?:{installationId:string;fingerprint:string}): Promise<void> {
  const pool = new pg.Pool({ connectionString, max: 1, connectionTimeoutMillis: 5000 });
  let client:pg.PoolClient;
  try{client=await pool.connect();}catch(error){await pool.end();throw error;}
  try {
    await client.query("SELECT pg_advisory_lock(426117, 1)");
    if(!(await client.query('SELECT pg_try_advisory_lock(426117,9001) AS admitted')).rows[0]?.admitted)throw new Error('Stop this database application runtimes before trusted maintenance; their lifetime fences are still active.');
    const owner=await client.query('SELECT rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user');
    if(!owner.rows[0]?.rolsuper&&!owner.rows[0]?.rolbypassrls)throw new Error('Use a trusted BYPASSRLS migration owner for the minimal background-worker routing functions. Never use that role for the HTTP server.');
    await client.query('CREATE TABLE IF NOT EXISTS schema_migrations(version text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())');
    const { createHash } = await import('node:crypto');
    const directory = new URL('../migrations/', import.meta.url);
    const files = (await readdir(directory)).filter((name) => /^\d+_.+\.sql$/.test(name) && !name.endsWith('.down.sql')).sort();
    if(!files.length)throw new Error('The deployment is missing its versioned application schema. No empty migration success was substituted.');
    const definitions=await Promise.all(files.map(async version=>{
      const sql=await readFile(new URL(version,directory),'utf8');
      return{version,sql,checksum:createHash('sha256').update(sql).digest('hex')};
    }));
    const appliedRows = await client.query('SELECT version, checksum FROM schema_migrations ORDER BY version');
    const applied = z.array(z.object({ version: z.string(), checksum: z.string() })).parse(appliedRows.rows);
    if(applied.some((migration,index)=>migration.version!==definitions[index]?.version||migration.checksum!==definitions[index]?.checksum))throw new MigrationHistoryError();
    if(runtimePassword){
      if(!/^[A-Za-z0-9_-]{32,}$/.test(runtimePassword))throw new Error('Runtime database passwords must be generated base64url/hex strings of at least 32 characters.');
      const role=await client.query("SELECT rolname FROM pg_roles WHERE rolname='ofe_app'");
      if(!role.rowCount)await client.query(`CREATE ROLE ofe_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD '${runtimePassword}'`);
    }
    if (rollback) {
      const last = applied.at(-1);
      if (!last) throw new Error('There is no migration to roll back.');
      const sql = await readFile(new URL(last.version.replace(/\.sql$/, '.down.sql'), directory), 'utf8');
      await client.query('BEGIN');
      try { await client.query(sql); await client.query('DELETE FROM schema_migrations WHERE version=$1', [last.version]); await client.query('COMMIT'); }
      catch (error) { await client.query('ROLLBACK'); throw error; }
    } else for (const {version:file,sql,checksum} of definitions) {
      const existing = applied.find((item) => item.version === file);
      if (existing) {
        continue;
      }
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations(version, checksum) VALUES($1,$2)', [file, checksum]);
        await client.query('COMMIT');
      } catch (error) { await client.query('ROLLBACK'); throw error; }
      console.info(`Applied migration ${file}.`);
    }
    if (!rollback && runtimePassword) {
      await client.query('GRANT USAGE ON SCHEMA public TO ofe_app');
      await client.query('GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO ofe_app');
      await client.query('REVOKE ALL ON schema_migrations FROM ofe_app');
      if((await client.query("SELECT to_regclass('public.installation_protection') AS table_name")).rows[0]?.table_name)await client.query('REVOKE INSERT,UPDATE,DELETE ON installation_protection FROM ofe_app');
      await client.query('GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO ofe_app');
    }
    if(!rollback&&protection){
      z.object({installationId:z.uuid(),fingerprint:z.string().regex(/^[a-f0-9]{64}$/)}).parse(protection);
      const current=(await client.query('SELECT * FROM installation_protection WHERE singleton')).rows[0];
      if(current?.protected&&(current.installation_id!==protection.installationId||current.signer_fingerprint!==protection.fingerprint))throw new Error('The existing database belongs to a different protected installation/operator.');
      await client.query('UPDATE installation_protection SET installation_id=$1,protected=true,signer_fingerprint=$2 WHERE singleton',[protection.installationId,protection.fingerprint]);
    }
  } finally {
    try{await client.query('SELECT pg_advisory_unlock_all()');}
    finally{client.release();await pool.end();}
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const config = readConfig(process.env,true);
  try {
    if(Boolean(config.OFE_PROTECTED_INSTALLATION_ID)!==Boolean(config.OFE_STORAGE_SIGNER_SHA256))throw new Error('Both protected installation identity fields are required.');
    await migrate(config.MIGRATION_DATABASE_URL ?? config.DATABASE_URL, config.OFE_RUNTIME_DB_PASSWORD, process.argv.includes('--down'),config.OFE_PROTECTED_INSTALLATION_ID&&config.OFE_STORAGE_SIGNER_SHA256?{installationId:config.OFE_PROTECTED_INSTALLATION_ID,fingerprint:config.OFE_STORAGE_SIGNER_SHA256}:undefined);
  } catch(error) {
    console.error(error instanceof MigrationHistoryError?`[${error.code}] ${error.message}`:'[OFE_MIGRATION] Database migration failed. Verify the migration connection, runtime role and migration checksums.');
    process.exitCode = 1;
  }
}
