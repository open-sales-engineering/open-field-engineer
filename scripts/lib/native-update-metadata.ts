import {createHash,createPublicKey,sign,type KeyObject} from 'node:crypto';
import {Key,Metadata,MetadataKind,MetaFile,Root,Signature,Snapshot,TargetFile,Targets,Timestamp} from '@tufjs/models';
import {updateTargetSchema} from '@ofe/contracts/domain';

type Signed=Root|Targets|Snapshot|Timestamp;
export class UpdatePublicationError extends Error{constructor(message:string,options?:ErrorOptions){super(message,options);this.name='UpdatePublicationError';}}
export interface UpdateSigner{key:Key;sign(data:Buffer):Signature;}
export type UpdateRoles={root:UpdateSigner[];targets:UpdateSigner[];snapshot:UpdateSigner[];timestamp:UpdateSigner[];};
export const sha256=(value:Buffer|string)=>createHash('sha256').update(value).digest('hex');
export function updateSigner(privateKey:KeyObject):UpdateSigner{
  if(privateKey.type!=='private'||privateKey.asymmetricKeyType!=='ed25519')throw new UpdatePublicationError('Native update metadata requires an explicit Ed25519 private signer.');
  const keyVal={public:createPublicKey(privateKey).export({format:'pem',type:'spki'}).toString()},key=new Key({keyID:sha256(JSON.stringify({keytype:'ed25519',scheme:'ed25519',keyval:keyVal})),keyType:'ed25519',scheme:'ed25519',keyVal});
  return{key,sign:data=>new Signature({keyID:key.keyID,sig:sign(null,data,privateKey).toString('hex')})};
}
function signMetadata<T extends Signed>(metadata:Metadata<T>,signers:UpdateSigner[]){for(const signer of signers)metadata.sign(data=>signer.sign(data));return metadata;}
export function createNativeUpdateRoot(roles:UpdateRoles,expires:string,options:{version?:number;thresholds?:Partial<Record<keyof UpdateRoles,number>>;previous?:Metadata<Root>;previousSigners?:UpdateSigner[]}={}){
  if(!Number.isFinite(Date.parse(expires))||Date.parse(expires)<=Date.now())throw new UpdatePublicationError('An operator must explicitly renew the future root expiry.');
  const version=options.version??1;
  if(version!==(options.previous?options.previous.signed.version+1:1))throw new UpdatePublicationError('Root rotation must be sequential from the authenticated previous version.');
  const keys:Record<string,Key>={},definitions:Record<string,{keyids:string[];threshold:number}>={},all:string[]=[];
  for(const name of['root','targets','snapshot','timestamp']as const){
    const signers=roles[name],ids=signers.map(signer=>signer.key.keyID),threshold=options.thresholds?.[name]??1;
    if(!ids.length||new Set(ids).size!==ids.length||threshold<1||threshold>ids.length)throw new UpdatePublicationError('Every role requires a real unique signer set and satisfiable threshold.');
    for(const signer of signers){keys[signer.key.keyID]=signer.key;all.push(signer.key.keyID);}definitions[name]={keyids:ids,threshold};
  }
  if(new Set(all).size!==all.length)throw new UpdatePublicationError('Root, targets, snapshot and timestamp use distinct role keys; duplicate custodians do not create an independent threshold.');
  const root=signMetadata(new Metadata(Root.fromJSON({_type:'root',version,spec_version:'1.0.31',expires,keys:Object.fromEntries(Object.entries(keys).map(([id,key])=>[id,key.toJSON()])),roles:definitions,consistent_snapshot:true})),roles.root);
  if(options.previous){signMetadata(root,options.previousSigners??[]);options.previous.verifyDelegate(MetadataKind.Root,root);}root.verifyDelegate(MetadataKind.Root,root);return root;
}
export function nativeUpdateTarget(path:string,bytes:Buffer,custom:unknown){
  const metadata=updateTargetSchema.parse(custom);
  if(!path.split('/').every(part=>/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(part))||bytes.length<1||bytes.length>536_870_912)throw new UpdatePublicationError('Native artifact path or byte budget is invalid.');
  return new TargetFile({path,length:bytes.length,hashes:{sha256:sha256(bytes)},unrecognizedFields:{custom:{...metadata}}});
}
export function createNativeUpdateRepository(input:{
  root:Metadata<Root>;keys:Pick<UpdateRoles,'targets'|'snapshot'|'timestamp'>;targets:TargetFile[];
  versions:{targets:number;snapshot:number;timestamp:number};expires:{targets:string;snapshot:string;timestamp:string};
}){
  input.root.verifyDelegate(MetadataKind.Root,input.root);
  if(new Set(input.targets.map(target=>target.path)).size!==input.targets.length)throw new UpdatePublicationError('Every authorized target path must be unique; no artifact was silently replaced.');
  for(const value of Object.values(input.expires))if(!Number.isFinite(Date.parse(value))||Date.parse(value)<=Date.now())throw new UpdatePublicationError('Release metadata requires explicit future expiries.');
  const targets=signMetadata(new Metadata(new Targets({version:input.versions.targets,specVersion:'1.0.31',expires:input.expires.targets,targets:Object.fromEntries(input.targets.map(target=>[target.path,target]))})),input.keys.targets);
  input.root.verifyDelegate(MetadataKind.Targets,targets);const targetsBytes=Buffer.from(JSON.stringify(targets.toJSON()));
  const snapshot=signMetadata(new Metadata(new Snapshot({version:input.versions.snapshot,specVersion:'1.0.31',expires:input.expires.snapshot,meta:{'targets.json':new MetaFile({version:input.versions.targets,length:targetsBytes.length,hashes:{sha256:sha256(targetsBytes)}})}})),input.keys.snapshot);
  input.root.verifyDelegate(MetadataKind.Snapshot,snapshot);const snapshotBytes=Buffer.from(JSON.stringify(snapshot.toJSON()));
  const timestamp=signMetadata(new Metadata(new Timestamp({version:input.versions.timestamp,specVersion:'1.0.31',expires:input.expires.timestamp,snapshotMeta:new MetaFile({version:input.versions.snapshot,length:snapshotBytes.length,hashes:{sha256:sha256(snapshotBytes)}})})),input.keys.timestamp);
  input.root.verifyDelegate(MetadataKind.Timestamp,timestamp);
  return{root:input.root,targets,snapshot,timestamp,files:new Map<string,Buffer>([[`${input.root.signed.version}.root.json`,Buffer.from(JSON.stringify(input.root.toJSON()))],[`${input.versions.targets}.targets.json`,targetsBytes],[`${input.versions.snapshot}.snapshot.json`,snapshotBytes],['timestamp.json',Buffer.from(JSON.stringify(timestamp.toJSON()))]])};
}
