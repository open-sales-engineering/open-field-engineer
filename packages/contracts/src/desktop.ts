import {z} from 'zod';
import type {Result} from './index.js';
import {nativeDiagnosticsSchema} from './diagnostics.js';
import type {CustodyBridge} from './custody.js';
import {desktopPreferencesInputSchema,desktopPreferencesStateSchema} from './desktop-preferences.js';
import type {UpdateBridge} from './updates.js';

export const desktopScopeSchema=z.object({userId:z.uuid(),workspaceId:z.uuid()}).strict();
export const nativeEditorSchema=z.enum(['system','vscode','obsidian']);
export type NativeEditor=z.infer<typeof nativeEditorSchema>;
export const desktopFolderSchema=z.object({id:z.uuid(),name:z.string().min(1).max(255)}).strict();
export const desktopFileSchema=z.object({
  id:z.uuid(),name:z.string().min(1).max(255),relativePath:z.string().min(1).max(1000),
  purpose:z.enum(['markdown','transcript']),bytes:z.number().int().min(0).max(1_000_000),
  modifiedAt:z.iso.datetime(),
}).strict();
export const desktopContentSchema=desktopFileSchema.extend({content:z.string().max(500_000),contentHash:z.string().regex(/^[a-f0-9]{64}$/)}).strict();
export const desktopResourceSchema=z.discriminatedUnion('kind',[
  z.object({kind:z.literal('document'),id:z.uuid(),version:z.number().int().positive()}).strict(),
  z.object({kind:z.literal('transcript'),callId:z.uuid(),id:z.uuid(),callUpdatedAt:z.iso.datetime()}).strict(),
]);
const scope={scope:desktopScopeSchema};
export const desktopRequestSchema=z.discriminatedUnion('action',[
  z.object({action:z.literal('folder-current'),...scope}).strict(),
  z.object({action:z.literal('folder-select'),...scope}).strict(),
  z.object({action:z.literal('folder-list'),...scope,folderId:z.uuid()}).strict(),
  z.object({action:z.literal('file-select'),...scope,purpose:z.enum(['markdown','transcript'])}).strict(),
  z.object({action:z.literal('file-read'),...scope,fileId:z.uuid()}).strict(),
  z.object({action:z.literal('file-open'),...scope,fileId:z.uuid(),expectedHash:z.string().regex(/^[a-f0-9]{64}$/),editor:nativeEditorSchema.default('system')}).strict(),
  z.object({action:z.literal('resource-bind'),...scope,fileId:z.uuid(),resource:desktopResourceSchema}).strict(),
  z.object({action:z.literal('resource-file'),...scope,resource:desktopResourceSchema}).strict(),
  z.object({action:z.literal('document-export'),...scope,folderId:z.uuid(),documentId:z.uuid(),expectedVersion:z.number().int().positive(),keepBoth:z.boolean().default(false)}).strict(),
  z.object({action:z.literal('diagnostics'),...scope}).strict(),
  z.object({action:z.literal('preferences-get'),...scope}).strict(),
  z.object({action:z.literal('preferences-save'),...scope,input:desktopPreferencesInputSchema}).strict(),
  z.object({action:z.literal('session-forget'),scope:desktopScopeSchema.optional(),lockProfile:z.boolean().default(false)}).strict(),
]);
export type DesktopScope=z.infer<typeof desktopScopeSchema>;
export type DesktopFolder=z.infer<typeof desktopFolderSchema>;
export type DesktopFile=z.infer<typeof desktopFileSchema>;
export type DesktopContent=z.infer<typeof desktopContentSchema>;
export type DesktopResource=z.infer<typeof desktopResourceSchema>;
export type DesktopRequest=z.infer<typeof desktopRequestSchema>;
export interface DesktopBridge{
  readonly version:1;
  currentFolder(scope:DesktopScope):Promise<Result<DesktopFolder|null>>;
  selectFolder(scope:DesktopScope):Promise<Result<DesktopFolder|null>>;
  listFiles(scope:DesktopScope,folderId:string):Promise<Result<DesktopFile[]>>;
  selectFile(scope:DesktopScope,purpose:DesktopFile['purpose']):Promise<Result<DesktopContent|null>>;
  readFile(scope:DesktopScope,fileId:string):Promise<Result<DesktopContent>>;
  openFile(scope:DesktopScope,fileId:string,expectedHash:string,editor?:NativeEditor):Promise<Result<null>>;
  bindResource(scope:DesktopScope,fileId:string,resource:DesktopResource):Promise<Result<DesktopFile>>;
  resourceFile(scope:DesktopScope,resource:DesktopResource):Promise<Result<DesktopFile|null>>;
  exportDocument(scope:DesktopScope,folderId:string,documentId:string,expectedVersion:number,keepBoth?:boolean):Promise<Result<DesktopContent>>;
  forgetSession(scope?:DesktopScope,lockProfile?:boolean):Promise<Result<null>>;
  diagnostics(scope:DesktopScope):Promise<Result<z.infer<typeof nativeDiagnosticsSchema>>>;
  readonly custody:CustodyBridge;
  readonly updates:UpdateBridge;
  preferences(scope:DesktopScope):Promise<Result<z.infer<typeof desktopPreferencesStateSchema>>>;
  savePreferences(scope:DesktopScope,input:z.infer<typeof desktopPreferencesInputSchema>):Promise<Result<z.infer<typeof desktopPreferencesStateSchema>>>;
}
