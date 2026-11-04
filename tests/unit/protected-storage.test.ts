import {describe,it,expect} from 'vitest';
import {generateKeyPairSync,randomUUID} from 'node:crypto';
import {storagePolicySchema,signStorageReceipt,verifyStorageReceipt,storageKeyFingerprint,type StorageReceipt} from '../../packages/platform/src/protected-storage';

describe('operator-pinned fresh encrypted storage admission',()=>{
  it('binds exact installation/generation/launch/database/root and rejects maintenance, replay, expiry and substituted keys',()=>{
    const keys=generateKeyPairSync('ed25519'),other=generateKeyPairSync('ed25519'),now=Date.now(),policy=storagePolicySchema.parse({format:'open-field-engineer-luks2',version:1,installationId:randomUUID(),generationId:randomUUID(),launchId:randomUUID(),publicKey:keys.publicKey.export({format:'pem',type:'spki'}).toString(),receiptFile:'/run/ofe/receipt.json',database:'ofe',dataDirectory:'/data'});
    const {publicKey:_,receiptFile:__,...scope}=policy;void _;void __;
    const payload:StorageReceipt={...scope,state:'protected',luksUuid:randomUUID(),mountId:37,device:'253:2',issuedAt:new Date(now).toISOString(),expiresAt:new Date(now+10_000).toISOString()};
    const receipt=signStorageReceipt(payload,keys.privateKey);
    expect(verifyStorageReceipt(receipt,policy,now)).toEqual(payload);
    expect(storageKeyFingerprint(policy.publicKey)).toMatch(/^[a-f0-9]{64}$/);
    for(const changed of[{launchId:randomUUID()},{generationId:randomUUID()},{installationId:randomUUID()},{database:'other'},{dataDirectory:'/other'}])expect(()=>verifyStorageReceipt(receipt,{...policy,...changed},now)).toThrow(/different/);
    expect(()=>verifyStorageReceipt(receipt,policy,now+10_001)).toThrow(/expired/);
    expect(()=>verifyStorageReceipt(receipt,policy,now,now+1)).toThrow(/rolled back/);
    expect(()=>verifyStorageReceipt(signStorageReceipt({...payload,state:'maintenance'},keys.privateKey),policy,now)).toThrow(/maintenance/);
    expect(()=>verifyStorageReceipt(signStorageReceipt(payload,other.privateKey),policy,now)).toThrow(/authenticated/);
    expect(()=>verifyStorageReceipt(signStorageReceipt({...payload,expiresAt:new Date(now+31_000).toISOString()},keys.privateKey),policy,now)).toThrow(/window/);
  });
});
