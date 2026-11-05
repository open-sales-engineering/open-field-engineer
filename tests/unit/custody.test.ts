import {afterEach,beforeEach,describe,expect,it} from 'vitest';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID,createHash} from 'node:crypto';
import {DeviceCustody} from '../../apps/desktop/src/custody';
import type {OfflineSnapshot} from '@ofe/contracts/domain';

describe('device passphrase custody and single-use active-profile recovery',()=>{
  let base:string,store:DeviceCustody;
  const scope={origin:'https://app.example.test',userId:randomUUID(),workspaceId:randomUUID()},passphrase='Synthetic first device passphrase!',next='Synthetic second device passphrase!',third='Synthetic recovered device passphrase!';
  const snapshot=():OfflineSnapshot=>({format:'open-field-engineer-offline',schemaVersion:1,scope,capturedAt:'2026-01-05T12:00:00.000Z',workspace:{revision:1,accounts:[],opportunities:[],engagements:[],tasks:[],artifacts:[],threads:[]},documents:[{id:randomUUID(),title:'Synthetic private offline note',path:'knowledge/synthetic.md',content:'synthetic-private-cache-content',contentHash:createHash('sha256').update('synthetic-private-cache-content').digest('hex'),kind:'knowledge',version:1,projection:'ready',updatedAt:'2026-01-05T12:00:00.000Z',archived:false}],coverage:'Synthetic committed owned snapshot; read only.'});
  beforeEach(async()=>{base=await mkdtemp(join(tmpdir(),'ofe-device-custody-'));store=new DeviceCustody(join(base,'profiles'));await store.initialize();});
  afterEach(async()=>{store.lock();await rm(base,{recursive:true,force:true});});
  it('encrypts the actual snapshot, locks active keys and unlocks only with the original passphrase/scope',async()=>{
    const created=await store.setup(scope,passphrase,'Synthetic non-secret hint'),saved=await store.capture(created.profile.id,1,snapshot(),scope),file=await readFile(join(base,'profiles',`${created.profile.id}.json`),'utf8');
    expect(file).not.toContain('synthetic-private-cache-content');expect(file).not.toContain(passphrase);expect(file).not.toContain(created.recoveryKit);expect(saved.profile.snapshotAt).toBe('2026-01-05T12:00:00.000Z');
    store.lock();await expect(store.snapshot(created.profile.id)).rejects.toMatchObject({code:'OFE_CUSTODY_LOCKED'});
    await expect(store.unlock(created.profile.id,'Synthetic incorrect passphrase',scope)).rejects.toMatchObject({code:'OFE_CUSTODY_PASSPHRASE'});
    await expect(store.unlock(created.profile.id,passphrase,{...scope,userId:randomUUID()})).rejects.toMatchObject({code:'OFE_CUSTODY_SCOPE'});
    await store.unlock(created.profile.id,passphrase,scope);expect((await store.snapshot(created.profile.id)).documents[0]?.content).toBe('synthetic-private-cache-content');
  },15_000);
  it('changes passphrases/hints, rotates recovery kits and preserves committed encrypted data',async()=>{
    const created=await store.setup(scope,passphrase,''),saved=await store.capture(created.profile.id,1,snapshot(),scope),changed=await store.change(created.profile.id,saved.profile.version,passphrase,next,'Synthetic updated hint',scope);
    expect(changed.recoveryKit).not.toBe(created.recoveryKit);expect(changed.profile.hint).toBe('Synthetic updated hint');store.lock();
    await expect(store.unlock(created.profile.id,passphrase,scope)).rejects.toMatchObject({code:'OFE_CUSTODY_PASSPHRASE'});await store.unlock(created.profile.id,next,scope);
    const recovered=await store.recover(created.profile.id,changed.profile.version,changed.recoveryKit,third,'Recovered synthetic hint');
    expect((await store.snapshot(created.profile.id)).documents[0]?.content).toBe('synthetic-private-cache-content');expect(recovered.recoveryKit).not.toBe(changed.recoveryKit);
    await expect(store.recover(created.profile.id,recovered.profile.version,changed.recoveryKit,next,'')).rejects.toMatchObject({code:'OFE_CUSTODY_RECOVERY'});
    await expect(store.change(created.profile.id,changed.profile.version,third,next,'',scope)).rejects.toMatchObject({code:'OFE_CUSTODY_CONFLICT'});
  },20_000);
  it('does not resurrect a key from work queued before an OS/device lock',async()=>{
    const pending=store.setup(scope,passphrase,'');store.lock();await expect(pending).rejects.toMatchObject({code:'OFE_CUSTODY_LOCKED'});expect(await store.profiles()).toEqual([]);
    const created=await store.setup(scope,passphrase,'');store.lock();const unlock=store.unlock(created.profile.id,passphrase,scope);store.lock();await expect(unlock).rejects.toMatchObject({code:'OFE_CUSTODY_LOCKED'});expect(store.isUnlocked(created.profile.id)).toBe(false);
  },15_000);
  it('binds ciphertext to original profile/owner metadata and preserves a tampered file for recovery',async()=>{
    const created=await store.setup(scope,passphrase,''),saved=await store.capture(created.profile.id,1,snapshot(),scope),path=join(base,'profiles',`${created.profile.id}.json`),body=JSON.parse(await readFile(path,'utf8'));body.scope.userId=randomUUID();await writeFile(path,JSON.stringify(body),{mode:0o600});
    expect(saved.profile.version).toBe(2);await expect(store.snapshot(created.profile.id)).rejects.toMatchObject({code:'OFE_CUSTODY_INTEGRITY'});expect(JSON.parse(await readFile(path,'utf8')).scope.userId).toBe(body.scope.userId);
  },15_000);
});
