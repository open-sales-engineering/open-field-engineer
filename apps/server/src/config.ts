import { resolve,join } from 'node:path';
import { z } from 'zod';

const configSchema = z.object({
  DATABASE_URL: z.string().min(1),
  MIGRATION_DATABASE_URL: z.string().min(1).optional(),
  OFE_MASTER_KEY: z.string().refine((value) => Buffer.from(value, 'base64').length === 32, 'Set OFE_MASTER_KEY to a base64-encoded random 32-byte key.'),
  OFE_PUBLIC_URL: z.url().default('http://127.0.0.1:4310'),
  OFE_HOST: z.string().default('127.0.0.1'),
  OFE_PORT: z.coerce.number().int().min(1).max(65535).default(4310),
  OFE_DATA_DIR: z.string().default('.ofe-data'),
  OFE_LOG_DIR:z.string().optional(),
  OFE_BOOTSTRAP_EMAIL: z.email().optional(),
  OFE_BOOTSTRAP_PASSWORD: z.string().min(12).optional(),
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

export function readConfig(environment: NodeJS.ProcessEnv = process.env) {
  const normalized={...environment};
  for(const name of ['MIGRATION_DATABASE_URL','OFE_RUNTIME_DB_PASSWORD','OFE_BOOTSTRAP_EMAIL','OFE_BOOTSTRAP_PASSWORD','OFE_OIDC_ISSUER','OFE_OIDC_CLIENT_ID','OFE_OIDC_CLIENT_SECRET','OFE_GOOGLE_CLIENT_ID','OFE_GOOGLE_CLIENT_SECRET','OFE_MICROSOFT_CLIENT_ID','OFE_MICROSOFT_CLIENT_SECRET','OFE_LOG_DIR'])if(normalized[name]==='')delete normalized[name];
  const parsed = configSchema.safeParse(normalized);
  if (!parsed.success) throw new Error(`Server configuration is invalid: ${parsed.error.issues.map((issue) => issue.path.join('.')).join(', ')}`);
  const config = parsed.data;
  const publicUrl = new URL(config.OFE_PUBLIC_URL);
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
    publicOrigin: publicUrl.origin,
    dataDirectory: resolve(config.OFE_DATA_DIR),
    logDirectory:resolve(config.OFE_LOG_DIR??join(config.OFE_DATA_DIR,'logs')),
    secureCookies: publicUrl.protocol === 'https:',
    allowedEnvironmentKeys,
  };
}
export type ServerConfig = ReturnType<typeof readConfig>;
