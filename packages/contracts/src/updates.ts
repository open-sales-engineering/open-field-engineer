import {z} from 'zod';
import type {Result} from './index.js';
import {appVersionSchema} from './version.js';
export const nativeVersionSchema=appVersionSchema;
const version=nativeVersionSchema;
const targetPath=z.string().min(1).max(300).refine(value=>value.split('/').every(part=>/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(part)),'Use a fixed relative target path.');
const endpoint=z.url().refine(value=>{const url=new URL(value);return!url.username&&!url.password&&!url.search&&!url.hash&&(url.protocol==='https:'||url.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(url.hostname));});
export const updateArchiveSchema=z.object({
  format:z.literal('zip'),root:z.enum(['Open Field Engineer.app','open-field-engineer']),
  executable:z.enum(['Contents/MacOS/open-field-engineer','open-field-engineer.exe','open-field-engineer']),
}).strict();
export type UpdateArchive=z.infer<typeof updateArchiveSchema>;
export function nativeArchiveLayout(platform:'darwin'|'win32'|'linux'):UpdateArchive{
  return{format:'zip',root:platform==='darwin'?'Open Field Engineer.app':'open-field-engineer',executable:platform==='darwin'?'Contents/MacOS/open-field-engineer':platform==='win32'?'open-field-engineer.exe':'open-field-engineer'};
}
export const updateTargetSchema=z.object({
  appVersion:version,channel:z.enum(['stable','preview']),platform:z.enum(['darwin','win32','linux']),arch:z.enum(['x64','arm64']),appId:z.literal('org.opensalesengineering.fieldengineer'),
  archive:updateArchiveSchema.optional(),
}).strict().superRefine((value,context)=>{
  const expected=nativeArchiveLayout(value.platform);
  if(value.archive&&(value.archive.root!==expected.root||value.archive.executable!==expected.executable))context.addIssue({code:'custom',path:['archive'],message:'Use the fixed application archive layout belonging to this platform.'});
});
export const updatePolicySchema=z.object({
  format:z.literal('open-field-engineer-tuf'),schemaVersion:z.literal(1),
  metadataUrl:endpoint,targetsUrl:endpoint,targetPath,bootstrapSha256:z.string().regex(/^[a-f0-9]{64}$/),
  platform:z.enum(['darwin','win32','linux']),arch:z.enum(['x64','arm64']),channel:z.enum(['stable','preview']),
  appId:z.literal('org.opensalesengineering.fieldengineer'),
  delivery:z.enum(['installer','archive']).optional(),unsignedDevelopment:z.literal(true).optional(),
  signer:z.discriminatedUnion('kind',[
    z.object({kind:z.literal('apple'),teamId:z.string().regex(/^[A-Z0-9]{10}$/)}).strict(),
    z.object({kind:z.literal('authenticode'),certificateThumbprint:z.string().regex(/^[A-F0-9]{40}$/)}).strict(),
    z.object({kind:z.literal('tuf')}).strict(),
  ]),
}).strict().superRefine((value,context)=>{
  const development=value.unsignedDevelopment===true&&value.delivery==='archive'&&value.channel==='preview'&&value.signer.kind==='tuf';
  if(value.unsignedDevelopment&&!development)context.addIssue({code:'custom',path:['unsignedDevelopment'],message:'Explicit unsigned development updates require preview-channel TUF-authenticated application archives.'});
  if(!development&&(value.platform==='darwin'&&value.signer.kind!=='apple'||value.platform==='win32'&&value.signer.kind!=='authenticode'||value.platform==='linux'&&value.signer.kind!=='tuf'))context.addIssue({code:'custom',path:['signer'],message:'Choose the native signature policy belonging to this platform.'});
  if(value.delivery==='archive'&&!value.targetPath.endsWith('.zip'))context.addIssue({code:'custom',path:['targetPath'],message:'Application archive delivery requires its exact authorized ZIP target.'});
});
export const updatePreviewSchema=z.object({
  id:z.uuid(),version,targetPath,bytes:z.number().int().min(1).max(536_870_912),sha256:z.string().regex(/^[a-f0-9]{64}$/),
  checkedAt:z.iso.datetime(),expiresAt:z.iso.datetime(),channel:z.enum(['stable','preview']),
  delivery:z.enum(['installer','archive']).optional(),
}).strict();
export const updatePreferencesSchema=z.object({checkAtStartup:z.boolean().default(false),downloadAutomatically:z.boolean().default(false)}).strict().refine(value=>!value.downloadAutomatically||value.checkAtStartup,'Automatic downloads require authenticated startup checks.');
export const updateInstallationStateSchema=z.enum(['prepared','staging','staged','applying','old-moved','awaiting-ready','accepted','rolled-back','recovery-required']);
export const updateStateSchema=z.object({
  configured:z.boolean(),
  stage:z.enum(['unconfigured','ready','checking','current','available','downloading','extracting','staging','verified','restarting','recovered','recovery-required','install-requested','unknown','failed']),
  currentVersion:version,preview:updatePreviewSchema.optional(),message:z.string().max(2000),
  trust:z.object({client:z.string(),specification:z.literal('1.0'),rootVersion:z.number().int().positive().optional(),failedRole:z.enum(['root','timestamp','snapshot','targets','native','unknown']).optional()}).strict().optional(),
  progress:z.object({phase:z.enum(['download','extract','stage','helper']),completed:z.number().int().nonnegative(),total:z.number().int().positive(),unit:z.enum(['bytes','files'])}).strict().refine(value=>value.completed<=value.total,'Progress cannot exceed its exact phase total.').optional(),
  installation:z.object({id:z.uuid(),version,previousVersion:version,state:updateInstallationStateSchema,restartConfirmed:z.boolean(),failureCode:z.string().regex(/^OFE_[A-Z0-9_]+$/).optional()}).strict().optional(),
}).strict();
export const updateRequestSchema=z.discriminatedUnion('action',[
  z.object({action:z.literal('status')}).strict(),
  z.object({action:z.literal('check')}).strict(),
  z.object({action:z.literal('download'),id:z.uuid()}).strict(),
  z.object({action:z.literal('install'),id:z.uuid(),sha256:z.string().regex(/^[a-f0-9]{64}$/),confirmed:z.literal(true)}).strict(),
  z.object({action:z.literal('cancel')}).strict(),
  z.object({action:z.literal('recover'),id:z.uuid(),confirmed:z.literal(true)}).strict(),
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
  recover(id:string):Promise<Result<UpdateState>>;
}
