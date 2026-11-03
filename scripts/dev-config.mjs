import { randomBytes } from 'node:crypto';
import { writeFile, readFile } from 'node:fs/promises';
import { parseEnv } from 'node:util';

try {
  const contents = await readFile('.env.local', 'utf8');
  const values = parseEnv(contents);
  if (!values.MIGRATION_DATABASE_URL && values.DATABASE_URL && values.OFE_DATABASE_PASSWORD) {
    const url = new URL(values.DATABASE_URL);
    if (url.username !== 'ofe' || !['127.0.0.1', 'localhost'].includes(url.hostname) || url.pathname !== '/ofe') {
      throw new Error('Existing configuration is not the generated local profile. Configure a non-superuser DATABASE_URL and separate MIGRATION_DATABASE_URL manually.');
    }
    const runtimePassword = randomBytes(32).toString('hex');
    const migrationUrl = values.DATABASE_URL;
    url.username = 'ofe_app';
    url.password = runtimePassword;
    const updated = contents.replace(/^DATABASE_URL=.*$/m, `DATABASE_URL=${url}`) +
      `MIGRATION_DATABASE_URL=${migrationUrl}\nOFE_RUNTIME_DB_PASSWORD=${runtimePassword}\n`;
    await writeFile('.env.local', updated, { mode: 0o600 });
    console.log('Upgraded the generated local configuration to separate runtime/migration database roles. Existing encryption and login credentials were preserved.');
  } else console.log('.env.local already exists. Existing credentials were preserved.');
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
  const databasePassword = randomBytes(24).toString('hex');
  const runtimePassword = randomBytes(32).toString('hex');
  await writeFile('.env.local', [
    `OFE_DATABASE_PASSWORD=${databasePassword}`,
    'OFE_DATABASE_PORT=55432',
    `DATABASE_URL=postgres://ofe_app:${runtimePassword}@127.0.0.1:55432/ofe`,
    `MIGRATION_DATABASE_URL=postgres://ofe:${databasePassword}@127.0.0.1:55432/ofe`,
    `OFE_RUNTIME_DB_PASSWORD=${runtimePassword}`,
    `OFE_MASTER_KEY=${randomBytes(32).toString('base64')}`,
    'OFE_PUBLIC_URL=http://127.0.0.1:4310',
    'OFE_BOOTSTRAP_EMAIL=admin@example.test',
    `OFE_BOOTSTRAP_PASSWORD=${randomBytes(24).toString('base64url')}`,
    'OFE_DATA_DIR=.ofe-data',
    '',
  ].join('\n'), { mode: 0o600, flag: 'wx' });
  console.log('Created private .env.local with random database, encryption and bootstrap credentials. Read it locally to obtain the initial login.');
}
