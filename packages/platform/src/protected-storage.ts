import {createHash,createPublicKey,sign,verify,type KeyObject} from 'node:crypto';
import {lstat,readFile} from 'node:fs/promises';
import {z} from 'zod';

export class StorageError extends Error{
  constructor(readonly code:string,message:string,options?:ErrorOptions){super(message,options);this.name='StorageError';}
}
export const storagePolicySchema=z.object({
  format:z.literal('open-field-engineer-luks2'),version:z.literal(1),
  installationId:z.uuid(),generationId:z.uuid(),launchId:z.uuid(),
  publicKey:z.string().min(60).max(2048),receiptFile:z.string().min(1).max(4096),
  database:z.string().regex(/^[a-zA-Z0-9_]{1,63}$/),dataDirectory:z.string().min(1).max(4096),
}).strict();
export const storageReceiptSchema=storagePolicySchema.omit({publicKey:true,receiptFile:true}).extend({
  state:z.enum(['protected','maintenance']),luksUuid:z.uuid(),mountId:z.number().int().positive(),
  device:z.string().regex(/^\d+:\d+$/),issuedAt:z.iso.datetime(),expiresAt:z.iso.datetime(),
}).strict();
export const signedStorageReceiptSchema=z.object({payload:storageReceiptSchema,signature:z.string().regex(/^[A-Za-z0-9_-]{86}$/)}).strict();
export type StoragePolicy=z.infer<typeof storagePolicySchema>;
export type StorageReceipt=z.infer<typeof storageReceiptSchema>;
export function storageKeyFingerprint(publicKey:string){
  const key=createPublicKey(publicKey);if(key.asymmetricKeyType!=='ed25519')throw new StorageError('OFE_STORAGE_KEY','Protected storage requires the pinned Ed25519 operator identity.');
  return createHash('sha256').update(key.export({format:'der',type:'spki'})).digest('hex');
}
export function signStorageReceipt(input:StorageReceipt,key:KeyObject){
  const payload=storageReceiptSchema.parse(input);
  return signedStorageReceiptSchema.parse({payload,signature:sign(null,Buffer.from(JSON.stringify(payload)),key).toString('base64url')});
}
export function verifyStorageReceipt(input:unknown,policy:StoragePolicy,now=Date.now(),lastIssued=0){
  const receipt=signedStorageReceiptSchema.parse(input),payload=receipt.payload;
  if(!verify(null,Buffer.from(JSON.stringify(payload)),createPublicKey(policy.publicKey),Buffer.from(receipt.signature,'base64url')))throw new StorageError('OFE_STORAGE_SIGNATURE','The storage receipt is not authenticated by this installation operator.');
  for(const name of['format','version','installationId','generationId','launchId','database','dataDirectory']as const)if(payload[name]!==policy[name])throw new StorageError('OFE_STORAGE_SCOPE','The storage receipt belongs to a different installation, generation, launch, database or file root.');
  const issued=Date.parse(payload.issuedAt),expires=Date.parse(payload.expiresAt);
  if(issued>now+5000||issued<lastIssued||expires<=now||expires<=issued||expires-issued>30_000)throw new StorageError('OFE_STORAGE_FRESHNESS','The storage receipt is expired, rolled back or outside its bounded validity window.');
  if(payload.state!=='protected')throw new StorageError('OFE_STORAGE_MAINTENANCE','The trusted operator has fenced this installation for maintenance. No new business work is admitted.');
  return payload;
}
export async function readStorageJson(path:string,max=16384):Promise<unknown>{
  const info=await lstat(path);
  if(!info.isFile()||info.isSymbolicLink()||info.nlink!==1||info.size>max)throw new StorageError('OFE_STORAGE_FILE','Storage policy/receipts must remain bounded regular non-linked files.');
  return JSON.parse(await readFile(path,'utf8'));
}
