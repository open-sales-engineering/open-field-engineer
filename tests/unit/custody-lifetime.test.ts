import {describe,expect,it,vi} from 'vitest';
import type {BinaryLike,ScryptOptions} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';

const barrier=vi.hoisted(():{paused:boolean;entered?:()=>void;release?:Promise<void>;derived?:Buffer}=>({paused:false}));
vi.mock('node:crypto',async importOriginal=>{
  const original=await importOriginal<typeof import('node:crypto')>();
  return{...original,scrypt:(password:BinaryLike,salt:BinaryLike,length:number,options:ScryptOptions,callback:(error:Error|null,key:Buffer)=>void)=>{
    original.scrypt(password,salt,length,options,(error,key)=>{if(barrier.paused&&barrier.release){barrier.derived=key;barrier.entered?.();void barrier.release.then(()=>callback(error,key));}else callback(error,key);});
  }};
});
import {DeviceCustody} from '../../apps/desktop/src/custody';

describe('active device keys cannot return after an in-flight native derivation is locked',()=>{
  it('discards the actual late derived key and rejects the unlock after OS/device lock',async()=>{
    const root=await mkdtemp(join(tmpdir(),'ofe-custody-lifetime-')),store=new DeviceCustody(join(root,'profiles'));let release:()=>void=()=>{};
    try{
      await store.initialize();const scope={origin:'https://app.example.test',userId:'11111111-1111-4111-8111-111111111111',workspaceId:'22222222-2222-4222-8222-222222222222'},passphrase='Synthetic native lifetime passphrase!';
      const created=await store.setup(scope,passphrase,'');store.lock();
      const entered=new Promise<void>(resolve=>{barrier.entered=resolve;});barrier.release=new Promise<void>(resolve=>{release=resolve;});barrier.paused=true;
      const pending=store.unlock(created.profile.id,passphrase,scope);await entered;expect(barrier.derived?.some(byte=>byte!==0)).toBe(true);
      store.lock();release();await expect(pending).rejects.toMatchObject({code:'OFE_CUSTODY_LOCKED'});expect(store.isUnlocked(created.profile.id)).toBe(false);expect(barrier.derived?.every(byte=>byte===0)).toBe(true);
    }finally{barrier.paused=false;release();store.lock();await rm(root,{recursive:true,force:true});}
  },15_000);
});
