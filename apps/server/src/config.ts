import { resolve } from 'node:path';
import {lstatSync,readFileSync} from 'node:fs';
import { z } from 'zod';
import {operationalLogDirectorySchema,operationalLogOptionsSchema} from '@ofe/contracts/domain';
import {operationalLogDirectory} from '../../../packages/platform/src/operational-log.js';

const configSchema = z.object({
  DATABASE_URL: z.string().min(1),
  MIGRATION_DATABASE_URL: z.string().min(1).optional(),
  OFE_ENVIRONMENT:z.enum(['development','production']).optional(),
  OFE_DATABASE_NAME:z.string().min(1).max(200).optional(),
  OFE_MASTER_KEY: z.string().refine((value) => Buffer.from(value, 'base64').length === 32, 'Set OFE_MASTER_KEY to a base64-encoded random 32-byte key.'),
  OFE_PUBLIC_URL: z.url().default('http://127.0.0.1:4310'),
  OFE_HOST: z.string().default('127.0.0.1'),
  OFE_PORT: z.coerce.number().int().min(1).max(65535).default(4310),
  OFE_DATA_DIR: z.string().default('.ofe-data'),
  OFE_LOG_DIR:operationalLogDirectorySchema.optional(),
  OFE_LOG_MAX_BYTES:z.coerce.number().pipe(operationalLogOptionsSchema.shape.maxBytes.unwrap()).optional(),
  OFE_LOG_RETENTION_DAYS:z.coerce.number().pipe(operationalLogOptionsSchema.shape.retentionDays.unwrap()).optional(),
  OFE_LOG_MAX_QUEUED_RECORDS:z.coerce.number().pipe(operationalLogOptionsSchema.shape.maxQueuedRecords.unwrap()).optional(),
  OFE_LOG_FILE_LIMIT:z.coerce.number().pipe(operationalLogOptionsSchema.shape.files.unwrap()).optional(),
  OFE_STORAGE_POLICY_FILE:z.string().optional(),
  OFE_PROTECTED_INSTALLATION_ID:z.uuid().optional(),
  OFE_STORAGE_SIGNER_SHA256:z.string().regex(/^[a-f0-9]{64}$/).optional(),
  OFE_BOOTSTRAP_EMAIL: z.email().optional(),
  OFE_BOOTSTRAP_PASSWORD: z.string().min(1).max(1024).optional(),
  OFE_RUNTIME_DB_PASSWORD: z.string().regex(/^[A-Za-z0-9_-]{32,}$/).optional(),
  OFE_TRUST_PROXY: z.enum(['0', '1']).default('0'),
  OFE_OIDC_ISSUER: z.url().optional(),
  OFE_OIDC_CLIENT_ID: z.string().optional(),
  OFE_OIDC_CLIENT_SECRET: z.string().optional(),
  OFE_ENVIRONMENT_KEY_ALLOWLIST: z.string().default(''),
  OFE_GOOGLE_CLIENT_ID:z.string().optional(),
  OFE_GOOGLE_CLIENT_SECRET:z.string().optional(),
  OFE_MICROSOFT_CLIENT_ID:z.string().optional(),
  OFE_MICROSOFT_CLIENT_SECRET:z.string().optional(),
  OFE_MICROSOFT_TENANT:z.string().regex(/^[A-Za-z0-9._-]+$/).default('common'),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
});

export function readConfig(environment: NodeJS.ProcessEnv = process.env,administrative=false) {
  let stored:Record<string,string>={};
  if(environment.OFE_SERVER_CONFIG_FILE){
    const info=lstatSync(environment.OFE_SERVER_CONFIG_FILE);
    if(!info.isFile()||info.isSymbolicLink()||info.nlink!==1||info.size>65536||process.platform!=='win32'&&(info.mode&0o077)!==0)throw new Error('Server configuration requires a small private regular non-linked file.');
    stored=z.record(z.string(),z.string().max(8000)).parse(JSON.parse(readFileSync(environment.OFE_SERVER_CONFIG_FILE,'utf8')));
    const forbidden=['MIGRATION_DATABASE_URL','OFE_RUNTIME_DB_PASSWORD','OFE_PROTECTED_INSTALLATION_ID','OFE_STORAGE_SIGNER_SHA256'];
    if(Object.keys(stored).some(name=>!Object.hasOwn(configSchema.shape,name)||!administrative&&forbidden.includes(name)))throw new Error('The server configuration contains unknown or administrative fields. Runtime and migration files must remain separate.');
  }
  const normalized={...stored,...environment};
  for(const name of ['MIGRATION_DATABASE_URL','OFE_RUNTIME_DB_PASSWORD','OFE_BOOTSTRAP_EMAIL','OFE_BOOTSTRAP_PASSWORD','OFE_OIDC_ISSUER','OFE_OIDC_CLIENT_ID','OFE_OIDC_CLIENT_SECRET','OFE_GOOGLE_CLIENT_ID','OFE_GOOGLE_CLIENT_SECRET','OFE_MICROSOFT_CLIENT_ID','OFE_MICROSOFT_CLIENT_SECRET','OFE_STORAGE_POLICY_FILE','OFE_PROTECTED_INSTALLATION_ID','OFE_STORAGE_SIGNER_SHA256'])if(normalized[name]==='')delete normalized[name];
  const parsed = configSchema.safeParse(normalized);
  if (!parsed.success) throw new Error(`Server configuration is invalid: ${parsed.error.issues.map((issue) => issue.path.join('.')).join(', ')}`);
  const config = parsed.data;
  if(config.OFE_ENVIRONMENT&&config.NODE_ENV!=='test'&&config.OFE_ENVIRONMENT!==config.NODE_ENV)throw new Error('Server environment and database profile do not match.');
  const developmentBootstrap=config.NODE_ENV==='development'&&config.OFE_BOOTSTRAP_PASSWORD==='admin';
  if(developmentBootstrap&&!config.OFE_BOOTSTRAP_EMAIL)throw new Error('Development bootstrap requires the administrator email.');
  if(config.OFE_BOOTSTRAP_PASSWORD&&config.OFE_BOOTSTRAP_PASSWORD.length<12&&!developmentBootstrap)throw new Error('Bootstrap passwords require at least 12 characters; the initial admin password is development-only.');
  if(developmentBootstrap&&!['127.0.0.1','localhost','::1'].includes(config.OFE_HOST))throw new Error('The development bootstrap login requires a loopback-only server.');
  if(config.OFE_DATABASE_NAME){
    for(const connection of[config.DATABASE_URL,config.MIGRATION_DATABASE_URL].filter((value):value is string=>Boolean(value))){
      const url=URL.parse(connection);
      if(!url||!['postgres:','postgresql:'].includes(url.protocol)||decodeURIComponent(url.pathname.slice(1))!==config.OFE_DATABASE_NAME)throw new Error('The database connection does not match the selected environment database name.');
    }
    if(config.NODE_ENV==='development'&&config.OFE_DATABASE_NAME!=='ofe_development'||config.NODE_ENV==='production'&&config.OFE_DATABASE_NAME==='ofe_development')throw new Error('Development and production database targets must remain separate.');
  }
  const publicUrl = new URL(config.OFE_PUBLIC_URL);
  if(developmentBootstrap&&!['127.0.0.1','localhost','[::1]'].includes(publicUrl.hostname))throw new Error('The development bootstrap login requires a loopback public origin.');
  if (publicUrl.username || publicUrl.password || publicUrl.search || publicUrl.hash ||
    (publicUrl.protocol !== 'https:' && !(publicUrl.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(publicUrl.hostname)))) {
    throw new Error('OFE_PUBLIC_URL must use HTTPS, or HTTP on loopback, without credentials or query parameters.');
  }
  if (Boolean(config.OFE_OIDC_ISSUER) !== Boolean(config.OFE_OIDC_CLIENT_ID)) {
    throw new Error('Configure both OFE_OIDC_ISSUER and OFE_OIDC_CLIENT_ID for SSO.');
  }
  const allowedEnvironmentKeys = config.OFE_ENVIRONMENT_KEY_ALLOWLIST.split(',').map((name) => name.trim()).filter(Boolean);
  if (allowedEnvironmentKeys.some((name) => !/^(OPENAI_API_KEY|ANTHROPIC_API_KEY|GEMINI_API_KEY|OPENAI_COMPATIBLE_API_KEY|OFE_SHARED_PROVIDER_[A-Z0-9_]+)$/.test(name))) {
    throw new Error('The environment key allowlist contains a forbidden server variable.');
  }
  return {
    ...config,
    developmentBootstrap,
    publicOrigin: publicUrl.origin,
    dataDirectory: resolve(config.OFE_DATA_DIR),
    logDirectory:operationalLogDirectory(resolve(config.OFE_DATA_DIR),config.OFE_LOG_DIR),
    logOptions:operationalLogOptionsSchema.parse({maxBytes:config.OFE_LOG_MAX_BYTES,retentionDays:config.OFE_LOG_RETENTION_DAYS,maxQueuedRecords:config.OFE_LOG_MAX_QUEUED_RECORDS,...(config.OFE_LOG_FILE_LIMIT!==undefined?{files:config.OFE_LOG_FILE_LIMIT}:{})}),
    secureCookies: publicUrl.protocol === 'https:',
    allowedEnvironmentKeys,
  };
}
export type ServerConfig = ReturnType<typeof readConfig>;
