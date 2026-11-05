import {z} from 'zod';
import {workspaceSchema} from './index.js';
import {documentSchema} from './domain.js';
import {desktopScopeSchema} from './desktop.js';
import type {DesktopScope} from './desktop.js';
import type {Result} from './index.js';
import type {UpdateBridge} from './updates.js';

export const custodyScopeSchema=desktopScopeSchema.extend({origin:z.url().refine(value=>new URL(value).origin===value,'Use an exact server origin.')}).strict();
export const custodyProfileSchema=z.object({
  id:z.uuid(),scope:custodyScopeSchema,version:z.number().int().positive(),hint:z.string().max(240),
  locked:z.boolean(),snapshotAt:z.iso.datetime().optional(),createdAt:z.iso.datetime(),updatedAt:z.iso.datetime(),
}).strict();
export const offlineSelectionSchema=z.object({accountId:z.uuid().optional(),documentIds:z.array(z.uuid()).max(20).default([])}).strict();
export const offlineSnapshotSchema=z.object({
  format:z.literal('open-field-engineer-offline'),schemaVersion:z.literal(1),scope:custodyScopeSchema,
  capturedAt:z.iso.datetime(),workspace:z.lazy(()=>workspaceSchema),documents:z.array(z.lazy(()=>documentSchema)).max(20),
  accountId:z.uuid().optional(),coverage:z.string().min(1).max(2000),
}).strict();
const password=z.string().min(12).max(1024);
export const custodyRequestSchema=z.discriminatedUnion('action',[
  z.object({action:z.literal('status'),scope:desktopScopeSchema}).strict(),
  z.object({action:z.literal('setup'),scope:desktopScopeSchema,passphrase:password,hint:z.string().max(240),confirmed:z.literal(true)}).strict(),
  z.object({action:z.literal('unlock'),scope:desktopScopeSchema,profileId:z.uuid(),passphrase:password}).strict(),
  z.object({action:z.literal('change'),scope:desktopScopeSchema,profileId:z.uuid(),expectedVersion:z.number().int().positive(),currentPassphrase:password,passphrase:password,hint:z.string().max(240)}).strict(),
  z.object({action:z.literal('capture'),scope:desktopScopeSchema,profileId:z.uuid(),expectedVersion:z.number().int().positive(),selection:offlineSelectionSchema,confirmed:z.literal(true)}).strict(),
  z.object({action:z.literal('lock')}).strict(),
]);
export const custodyResultSchema=z.object({profile:custodyProfileSchema,recoveryKit:z.string().min(32).max(200).optional()}).strict();
export const recoveryRequestSchema=z.discriminatedUnion('action',[
  z.object({action:z.literal('profiles')}).strict(),
  z.object({action:z.literal('unlock'),profileId:z.uuid(),passphrase:password}).strict(),
  z.object({action:z.literal('recover'),profileId:z.uuid(),expectedVersion:z.number().int().positive(),recoveryKit:z.string().min(32).max(200),passphrase:password,hint:z.string().max(240)}).strict(),
  z.object({action:z.literal('snapshot'),profileId:z.uuid()}).strict(),
  z.object({action:z.literal('connect'),profileId:z.uuid().optional()}).strict(),
  z.object({action:z.literal('lock')}).strict(),
]);
export type CustodyScope=z.infer<typeof custodyScopeSchema>;
export type CustodyProfile=z.infer<typeof custodyProfileSchema>;
export type OfflineSnapshot=z.infer<typeof offlineSnapshotSchema>;
export type OfflineSelection=z.infer<typeof offlineSelectionSchema>;
export type CustodyRequest=z.infer<typeof custodyRequestSchema>;
export type RecoveryRequest=z.infer<typeof recoveryRequestSchema>;
export type CustodyResult=z.infer<typeof custodyResultSchema>;
export interface CustodyBridge{
  status(scope:DesktopScope):Promise<Result<CustodyProfile|null>>;
  setup(scope:DesktopScope,passphrase:string,hint:string):Promise<Result<CustodyResult>>;
  unlock(scope:DesktopScope,profileId:string,passphrase:string):Promise<Result<CustodyResult>>;
  change(scope:DesktopScope,profileId:string,expectedVersion:number,currentPassphrase:string,passphrase:string,hint:string):Promise<Result<CustodyResult>>;
  capture(scope:DesktopScope,profileId:string,expectedVersion:number,selection:OfflineSelection):Promise<Result<CustodyResult>>;
  lock():Promise<Result<null>>;
}
export interface RecoveryBridge{
  profiles():Promise<Result<CustodyProfile[]>>;
  unlock(profileId:string,passphrase:string):Promise<Result<CustodyResult>>;
  recover(profileId:string,expectedVersion:number,recoveryKit:string,passphrase:string,hint:string):Promise<Result<CustodyResult>>;
  snapshot(profileId:string):Promise<Result<OfflineSnapshot>>;
  connect(profileId?:string):Promise<Result<null>>;
  lock():Promise<Result<null>>;
  readonly updates:UpdateBridge;
}
