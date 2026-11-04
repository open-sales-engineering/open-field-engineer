import {lstat,readFile,realpath} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {z} from 'zod';
import {StorageError} from '../../../../packages/platform/src/protected-storage.js';
import {linuxStorageConfigSchema} from './linux-storage.js';

const publicUrl=z.url().refine(value=>{const url=new URL(value);return!url.username&&!url.password&&!url.search&&!url.hash&&url.pathname==='/'&&(url.protocol==='https:'||url.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(url.hostname));},'Use an HTTPS public origin, or an explicit loopback development origin.');
const initialEnvironment=z.object({
  OFE_OIDC_ISSUER:z.url().optional(),OFE_OIDC_CLIENT_ID:z.string().max(1000).optional(),OFE_OIDC_CLIENT_SECRET:z.string().max(8000).optional(),
  OFE_GOOGLE_CLIENT_ID:z.string().max(1000).optional(),OFE_GOOGLE_CLIENT_SECRET:z.string().max(8000).optional(),
  OFE_MICROSOFT_CLIENT_ID:z.string().max(1000).optional(),OFE_MICROSOFT_CLIENT_SECRET:z.string().max(8000).optional(),OFE_MICROSOFT_TENANT:z.string().regex(/^[A-Za-z0-9._-]+$/).optional(),
  OFE_TRUST_PROXY:z.enum(['0','1']).default('0'),
}).strict();
export const operatorConfigSchema=z.object({
  version:z.literal(1),storage:linuxStorageConfigSchema,backupDirectory:z.string().min(2).max(4096),
  project:z.string().regex(/^ofe-[a-z0-9][a-z0-9-]{1,39}$/),serverImage:z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:/@-]{1,199}$/),
  postgresImage:z.literal('postgres:18-bookworm').default('postgres:18-bookworm'),
  publicUrl,webPort:z.number().int().min(1024).max(65535).default(4310),consolePort:z.number().int().min(1024).max(65535).default(6411),
  bootstrap:z.object({email:z.email(),password:z.string().min(16).max(200)}).strict().optional(),
  initialEnvironment:initialEnvironment.default({OFE_TRUST_PROXY:'0'}),
}).strict().superRefine((value,context)=>{
  for(const [name,path]of[['mountDirectory',value.storage.mountDirectory],['backupDirectory',value.backupDirectory]]as const)if(resolve(path)!==path||path==='/'||/[\p{Cc},$]/u.test(path))context.addIssue({code:'custom',path:[name],message:'Use a canonical absolute non-root operator path without control characters, Docker mount separators or Compose interpolation.'});
  if(value.backupDirectory===value.storage.mountDirectory||value.backupDirectory.startsWith(`${value.storage.mountDirectory}/`)||value.storage.mountDirectory.startsWith(`${value.backupDirectory}/`))context.addIssue({code:'custom',path:['backupDirectory'],message:'Encrypted archives must be outside the live storage tree, not included recursively or in the same failure copy.'});
  if(Boolean(value.initialEnvironment.OFE_OIDC_ISSUER)!==Boolean(value.initialEnvironment.OFE_OIDC_CLIENT_ID))context.addIssue({code:'custom',path:['initialEnvironment'],message:'OIDC issuer and client identity must be configured together.'});
});
export type OperatorConfig=z.infer<typeof operatorConfigSchema>;
export async function readOperatorConfig(path:string){
  if(process.platform!=='linux'||process.getuid?.()!==0)throw new StorageError('OFE_OPERATOR_PLATFORM','The production operator must be explicitly launched as root on Linux. No privilege escalation or laptop storage operation is attempted.');
  const resolved=resolve(path),info=await lstat(resolved);
  if(await realpath(resolved)!==resolved||!info.isFile()||info.isSymbolicLink()||info.nlink!==1||info.size>65536||info.uid!==0||(info.mode&0o077)!==0)throw new StorageError('OFE_OPERATOR_CONFIG','Use a canonical bounded root-owned private operator configuration file.');
  const config=operatorConfigSchema.parse(JSON.parse(await readFile(resolved,'utf8')));
  if(resolved!==join(config.storage.mountDirectory,'operator.json'))throw new StorageError('OFE_OPERATOR_CONFIG','Keep operator.json at the root of the pinned encrypted mount. Initial account/OAuth secrets must not live on an unprotected host filesystem.');
  return config;
}
