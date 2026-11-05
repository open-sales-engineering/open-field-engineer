import {describe,it,expect} from 'vitest';
import {randomUUID} from 'node:crypto';
import {validateMountObservation,validateHostMemoryPolicy} from '../../apps/server/src/operator/linux-storage';

describe('real Linux LUKS mount proof parsing',()=>{
  it('requires the exact pinned writable ext4 crypt mapper with no subordinate mounts or unprotected directory fallback',()=>{
    const uuid=randomUUID(),expected={root:'/srv/ofe-encrypted',mapper:'/dev/mapper/ofe-data',realDevice:'/dev/dm-3',luksUuid:uuid,expectedLuksUuid:uuid},mount={target:expected.root,source:expected.mapper,fstype:'ext4',options:'rw,nodev,nosuid,noexec,relatime','maj:min':'253:3',id:38};
    expect(validateMountObservation({filesystems:[mount]},expected)).toEqual({mountId:38,device:'253:3'});
    for(const change of[{target:'/srv'},{source:'/dev/sda1'},{fstype:'overlay'},{options:'rw,nodev,nosuid'},{children:[{target:'/srv/ofe-encrypted/plain'}]}])expect(()=>validateMountObservation({filesystems:[{...mount,...change}]},expected)).toThrow(/exact pinned/);
    expect(()=>validateMountObservation({filesystems:[mount]},{...expected,luksUuid:randomUUID()})).toThrow(/exact pinned/);
  });
  it('refuses cleartext swap, hibernation and core-dump escape paths without modifying the host',()=>{
    const healthy={swaps:'Filename Type Size Used Priority\n',powerStates:'freeze mem disk\n',resume:'0:0\n',corePattern:'core\n',limits:'Max core file size        0                    0                    bytes\n'};
    expect(()=>validateHostMemoryPolicy(healthy)).not.toThrow();
    for(const changed of[{swaps:'Filename Type Size Used Priority\n/swapfile file 1000 0 -2\n'},{resume:'8:2\n'},{corePattern:'|/usr/lib/systemd/systemd-coredump\n'},{limits:'Max core file size 0 unlimited bytes\n'}])expect(()=>validateHostMemoryPolicy({...healthy,...changed})).toThrow(/swap or hibernation/);
    expect(()=>validateHostMemoryPolicy({...healthy,powerStates:'freeze mem',resume:undefined})).not.toThrow();
  });
});
