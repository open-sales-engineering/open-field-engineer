import {z} from 'zod';
import type {Result} from './index.js';
export const nativeVersionSchema=z.string().regex(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/).max(100).refine(value=>{const plain=value.split('+')[0]!,separator=plain.indexOf('-');return separator<0||plain.slice(separator+1).split('.').every(part=>!/^\d+$/.test(part)||part==='0'||!part.startsWith('0'));},'Numeric prerelease identifiers cannot have leading zeroes.');
const version=nativeVersionSchema;
const targetPath=z.string().min(1).max(300).refine(value=>value.split('/').every(part=>/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(part)),'Use a fixed relative target path.');
const endpoint=z.url().refine(value=>{const url=new URL(value);return!url.username&&!url.password&&!url.search&&!url.hash&&(url.protocol==='https:'||url.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(url.hostname));});
export const updateTargetSchema=z.object({
  appVersion:version,channel:z.enum(['stable','preview']),platform:z.enum(['darwin','win32','linux']),arch:z.enum(['x64','arm64']),appId:z.literal('org.opensalesengineering.fieldengineer'),
}).strict();
export const updatePolicySchema=z.object({
  format:z.literal('open-field-engineer-tuf'),schemaVersion:z.literal(1),
  metadataUrl:endpoint,targetsUrl:endpoint,targetPath,bootstrapSha256:z.string().regex(/^[a-f0-9]{64}$/),
  platform:z.enum(['darwin','win32','linux']),arch:z.enum(['x64','arm64']),channel:z.enum(['stable','preview']),
  appId:z.literal('org.opensalesengineering.fieldengineer'),
  signer:z.discriminatedUnion('kind',[
    z.object({kind:z.literal('apple'),teamId:z.string().regex(/^[A-Z0-9]{10}$/)}).strict(),
    z.object({kind:z.literal('authenticode'),certificateThumbprint:z.string().regex(/^[A-F0-9]{40}$/)}).strict(),
    z.object({kind:z.literal('tuf')}).strict(),
  ]),
}).strict().superRefine((value,context)=>{if(value.platform==='darwin'&&value.signer.kind!=='apple'||value.platform==='win32'&&value.signer.kind!=='authenticode'||value.platform==='linux'&&value.signer.kind!=='tuf')context.addIssue({code:'custom',path:['signer'],message:'Choose the native signature policy belonging to this platform.'});});
export const updatePreviewSchema=z.object({
  id:z.uuid(),version,targetPath,bytes:z.number().int().min(1).max(536_870_912),sha256:z.string().regex(/^[a-f0-9]{64}$/),
  checkedAt:z.iso.datetime(),expiresAt:z.iso.datetime(),channel:z.enum(['stable','preview']),
}).strict();
export const updateStateSchema=z.object({
  configured:z.boolean(),
  stage:z.enum(['unconfigured','ready','checking','current','available','downloading','verified','install-requested','unknown','failed']),
  currentVersion:version,preview:updatePreviewSchema.optional(),message:z.string().max(2000),
  trust:z.object({client:z.string(),specification:z.literal('1.0'),rootVersion:z.number().int().positive().optional(),failedRole:z.enum(['root','timestamp','snapshot','targets','native','unknown']).optional()}).strict().optional(),
}).strict();
export const updateRequestSchema=z.discriminatedUnion('action',[
  z.object({action:z.literal('status')}).strict(),
  z.object({action:z.literal('check')}).strict(),
  z.object({action:z.literal('download'),id:z.uuid()}).strict(),
  z.object({action:z.literal('install'),id:z.uuid(),sha256:z.string().regex(/^[a-f0-9]{64}$/),confirmed:z.literal(true)}).strict(),
  z.object({action:z.literal('cancel')}).strict(),
]);
export type UpdatePolicy=z.infer<typeof updatePolicySchema>;
export type UpdatePreview=z.infer<typeof updatePreviewSchema>;
export type UpdateState=z.infer<typeof updateStateSchema>;
export interface UpdateBridge{
  status():Promise<Result<UpdateState>>;
  check():Promise<Result<UpdateState>>;
  download(id:string):Promise<Result<UpdateState>>;
  install(id:string,sha256:string):Promise<Result<UpdateState>>;
  cancel():Promise<Result<UpdateState>>;
}
