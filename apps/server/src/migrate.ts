import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { z } from 'zod';
import { readConfig } from './config.js';

export async function migrate(connectionString: string, runtimePassword?: string, rollback = false): Promise<void> {
  const pool = new pg.Pool({ connectionString, max: 1, connectionTimeoutMillis: 5000 });
  let client:pg.PoolClient;
  try{client=await pool.connect();}catch(error){await pool.end();throw error;}
  try {
    await client.query("SELECT pg_advisory_lock(426117, 1)");
    const owner=await client.query('SELECT rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user');
    if(!owner.rows[0]?.rolsuper&&!owner.rows[0]?.rolbypassrls)throw new Error('Use a trusted BYPASSRLS migration owner for the minimal background-worker routing functions. Never use that role for the HTTP server.');
    if(runtimePassword){
      if(!/^[A-Za-z0-9_-]{32,}$/.test(runtimePassword))throw new Error('Runtime database passwords must be generated base64url/hex strings of at least 32 characters.');
      const role=await client.query("SELECT rolname FROM pg_roles WHERE rolname='ofe_app'");
      if(!role.rowCount)await client.query(`CREATE ROLE ofe_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD '${runtimePassword}'`);
    }
    await client.query('CREATE TABLE IF NOT EXISTS schema_migrations(version text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())');
    const { createHash } = await import('node:crypto');
    const directory = new URL('../migrations/', import.meta.url);
    const files = (await readdir(directory)).filter((name) => /^\d+_.+\.sql$/.test(name) && !name.endsWith('.down.sql')).sort();
    const appliedRows = await client.query('SELECT version, checksum FROM schema_migrations ORDER BY version');
    const applied = z.array(z.object({ version: z.string(), checksum: z.string() })).parse(appliedRows.rows);
    if (rollback) {
      const last = applied.at(-1);
      if (!last) throw new Error('There is no migration to roll back.');
      const sql = await readFile(new URL(last.version.replace(/\.sql$/, '.down.sql'), directory), 'utf8');
      await client.query('BEGIN');
      try { await client.query(sql); await client.query('DELETE FROM schema_migrations WHERE version=$1', [last.version]); await client.query('COMMIT'); }
      catch (error) { await client.query('ROLLBACK'); throw error; }
    } else for (const file of files) {
      const sql = await readFile(new URL(file, directory), 'utf8');
      const checksum = createHash('sha256').update(sql).digest('hex');
      const existing = applied.find((item) => item.version === file);
      if (existing) {
        if (existing.checksum !== checksum) throw new Error('An applied migration changed. Create a new migration instead.');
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
      await client.query('GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO ofe_app');
    }
  } finally {
    try{await client.query('SELECT pg_advisory_unlock(426117, 1)');}
    finally{client.release();await pool.end();}
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const config = readConfig();
  try {
    await migrate(config.MIGRATION_DATABASE_URL ?? config.DATABASE_URL, config.OFE_RUNTIME_DB_PASSWORD, process.argv.includes('--down'));
  } catch {
    console.error('[OFE_MIGRATION] Database migration failed. Verify the migration connection, runtime role and migration checksums.');
    process.exitCode = 1;
  }
}
