import {lstat,realpath,readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {z} from 'zod';
import {StorageError} from '../../../../packages/platform/src/protected-storage.js';
import {operatorCommand,type OperatorCommand} from './commands.js';

export const linuxStorageConfigSchema=z.object({
  mountDirectory:z.string().min(2).max(4096),mapperName:z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/),luksUuid:z.uuid(),
}).strict();
export type LinuxStorageConfig=z.infer<typeof linuxStorageConfigSchema>;
export interface LinuxStorageProof{luksUuid:string;mountId:number;device:string;checkedAt:string;}
export interface StorageProbe{verify():Promise<LinuxStorageProof>;}
export class LinuxStorageProbe implements StorageProbe{
  constructor(readonly config:LinuxStorageConfig,readonly run:OperatorCommand=operatorCommand){}
  async verify(){
    if(process.platform!=='linux'||process.getuid?.()!==0)throw new StorageError('OFE_OPERATOR_PLATFORM','Protected deployment requires an explicitly launched trusted root operator on Linux. No mount, format or privilege escalation is attempted.');
    const powerStates=await readFile('/sys/power/state','utf8');
    validateHostMemoryPolicy({swaps:await readFile('/proc/swaps','utf8'),powerStates,resume:powerStates.trim().split(/\s+/).includes('disk')?await readFile('/sys/power/resume','utf8'):undefined,corePattern:await readFile('/proc/sys/kernel/core_pattern','utf8'),limits:await readFile('/proc/self/limits','utf8')});
    const root=resolve(this.config.mountDirectory),info=await lstat(root);
    if(root==='/'||root!==this.config.mountDirectory||await realpath(root)!==root||!info.isDirectory()||info.isSymbolicLink()||info.uid!==0||(info.mode&0o077)!==0)throw new StorageError('OFE_STORAGE_ROOT','Use a dedicated canonical root-owned private encrypted mount, not a parent filesystem, link or shared directory.');
    const observed=JSON.parse(await this.run('/usr/bin/findmnt',['--json','--submounts','--target',root,'--output','TARGET,SOURCE,FSTYPE,OPTIONS,MAJ:MIN,ID']));
    const mapper=`/dev/mapper/${this.config.mapperName}`;
    const realDevice=await realpath(mapper);
    const status=await this.run('/usr/sbin/cryptsetup',['status',this.config.mapperName]);
    const device=status.match(/^\s*device:\s*(\/dev\/[A-Za-z0-9_./-]+)\s*$/m)?.[1];
    if(!device||device.split('/').includes('..')||!/^\s*type:\s*LUKS2\s*$/m.test(status))throw new StorageError('OFE_STORAGE_LUKS','The selected active mapper is not positively verified LUKS2 storage.');
    const luksUuid=(await this.run('/usr/sbin/cryptsetup',['luksUUID',device])).trim().toLowerCase();
    const mount=validateMountObservation(observed,{root,mapper,realDevice,luksUuid,expectedLuksUuid:this.config.luksUuid});
    const kernel=(await readFile(`/sys/dev/block/${mount.device}/dm/uuid`,'utf8')).trim();
    if(!kernel.startsWith(`CRYPT-LUKS2-${luksUuid.replaceAll('-','')}-`))throw new StorageError('OFE_STORAGE_TOPOLOGY','Kernel block topology does not prove that the exact mounted device is the selected LUKS2 mapper.');
    return{...mount,luksUuid,checkedAt:new Date().toISOString()};
  }
}
export function validateHostMemoryPolicy(input:{swaps:string;powerStates:string;resume?:string;corePattern:string;limits:string}){
  if(input.swaps.trim().split('\n').length!==1||input.powerStates.trim().split(/\s+/).includes('disk')&&input.resume?.trim()!=='0:0'||input.corePattern.trim().startsWith('|')||!/^Max core file size\s+0\s+0\s+/m.test(input.limits))throw new StorageError('OFE_STORAGE_MEMORY','This profile requires no active swap or hibernation resume device, no piped host core collector, and zero soft/hard operator core limits. Prepare the host explicitly; the application never changes those settings.');
}
export function validateMountObservation(input:unknown,expected:{root:string;mapper:string;realDevice:string;luksUuid:string;expectedLuksUuid:string}){
  const value=z.object({filesystems:z.array(z.object({target:z.string(),source:z.string(),fstype:z.string(),options:z.string(),'maj:min':z.string().regex(/^\d+:\d+$/),id:z.coerce.number().int().positive(),children:z.array(z.unknown()).optional()})).length(1)}).parse(input),mount=value.filesystems[0]!,options=new Set(mount.options.split(','));
  if(mount.target!==expected.root||![expected.mapper,expected.realDevice].includes(mount.source)||mount.fstype!=='ext4'||mount.children?.length||!['rw','nodev','nosuid','noexec'].every(option=>options.has(option))||expected.luksUuid!==expected.expectedLuksUuid.toLowerCase())throw new StorageError('OFE_STORAGE_TOPOLOGY','The dedicated ext4 mount must be the exact pinned LUKS2 mapper, writable with nodev/nosuid/noexec and no nested filesystems. No ordinary-directory fallback is allowed.');
  return{mountId:mount.id,device:mount['maj:min']};
}
