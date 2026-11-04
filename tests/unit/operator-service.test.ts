import {describe,it,expect} from 'vitest';
import {readFile,writeFile,mkdir,lstat} from 'node:fs/promises';
import {join} from 'node:path';
import {operatorFixture} from '../support/operator';
import {OperatorService} from '../../apps/server/src/operator/service';
import {protectedCompose} from '../../apps/server/src/operator/compose';
import {operatorConfigSchema} from '../../apps/server/src/operator/config';
import {storagePolicySchema,verifyStorageReceipt} from '../../packages/platform/src/protected-storage';
import type {OperatorAction,OperatorPlan} from '@ofe/contracts/domain';

async function prepare(fixture:Awaited<ReturnType<typeof operatorFixture>>,action:OperatorAction,backupId?:string){
  const status=await fixture.service.status();return fixture.service.plan({action,expectedRevision:status.revision,...(backupId?{backupId}:{})});
}
async function execute(fixture:Awaited<ReturnType<typeof operatorFixture>>,plan:OperatorPlan,passphrase?:string){
  return fixture.service.execute({planId:plan.id,confirmation:plan.confirmation,...(passphrase?{passphrase}:{}),sourceFenced:plan.requiresSourceFenced});
}
describe('isolated operator whole-state lifecycle',()=>{
  it('pins real private keys, exact receipts/images, whole archives and a non-overwriting quarantined generation behind separate approvals',async()=>{
    const fixture=await operatorFixture(),passphrase='Synthetic independent archive passphrase 42!';
    try{
      await expect(new OperatorService(fixture.config,fixture.dependencies).open()).rejects.toThrow(/operator/);
      const first=await fixture.service.status(),init=await prepare(fixture,'initialize');
      await expect(fixture.service.execute({planId:init.id,confirmation:'wrong'})).rejects.toThrow(/exact/);
      expect((await fixture.service.status()).revision).toBe(first.revision);
      await execute(fixture,init);const original=await fixture.active(),originalDirectory=fixture.generation(original.generationId),runtime=await readFile(join(originalDirectory,'secrets/runtime.json'),'utf8');
      const compose=protectedCompose(fixture.config,originalDirectory,join(fixture.storage,'control/public'),{postgresImage:`sha256:${'a'.repeat(64)}`,serverImage:`sha256:${'b'.repeat(64)}`},(await fixture.service.status()).installationId!);
      expect(compose.services.server?.environment).toEqual({NODE_ENV:'production',OFE_SERVER_CONFIG_FILE:'/run/secrets/runtime.json'});
      expect(JSON.stringify(compose.services.server)).not.toContain('migration.json');expect(JSON.stringify(compose.services.server)).not.toContain('operator-key.pem');
      expect(compose.services.postgres.user).toBe('999:999');expect(compose.services.server?.user).toBe('1000:1000');
      await execute(fixture,await prepare(fixture,'start'));
      const policy=storagePolicySchema.parse(JSON.parse(await readFile(join(fixture.storage,'control/public/storage-policy.json'),'utf8'))),receipt=JSON.parse(await readFile(join(fixture.storage,'control/public/storage-receipt.json'),'utf8'));
      expect(verifyStorageReceipt(receipt,policy).state).toBe('protected');
      await mkdir(join(originalDirectory,'business/private'),{mode:0o700});await writeFile(join(originalDirectory,'business/private/peer.md'),'Synthetic peer-private whole-state ledger',{mode:0o600});
      const backed=await execute(fixture,await prepare(fixture,'backup'),passphrase);expect(backed.running).toBe(false);expect(backed.backups).toHaveLength(1);
      const archive=backed.backups[0]!,cipher=await readFile(join(fixture.archives,`${archive.id}.ofebkp`));expect(cipher.includes(Buffer.from(runtime))).toBe(false);
      const preview=await prepare(fixture,'restore',archive.id);
      await expect(fixture.service.execute({planId:preview.id,confirmation:preview.confirmation,passphrase,sourceFenced:false})).rejects.toThrow(/fencing/);
      const restored=await execute(fixture,preview,passphrase);expect(restored.needsReview).toBe(true);expect(restored.running).toBe(false);
      const current=await fixture.active();expect(current.generationId).not.toBe(original.generationId);const copy=fixture.generation(current.generationId);
      expect(await readFile(join(copy,'secrets/runtime.json'),'utf8')).toBe(runtime);expect(await readFile(join(copy,'business/private/peer.md'),'utf8')).toBe('Synthetic peer-private whole-state ledger');
      expect(await readFile(join(originalDirectory,'business/private/peer.md'),'utf8')).toBe('Synthetic peer-private whole-state ledger');
      await expect(prepare(fixture,'start')).rejects.toThrow(/reviewed/);
      await execute(fixture,await prepare(fixture,'activate'));expect((await fixture.service.status()).running).toBe(false);
      const start=await prepare(fixture,'start');await execute(fixture,start);await expect(execute(fixture,start)).rejects.toThrow(/exact/);
      expect(fixture.commands.every(command=>command.executable==='/usr/bin/docker'&&command.args.includes('unix:///var/run/docker.sock'))).toBe(true);
    }finally{await fixture.close();}
  },30_000);
  it('rejects dirty storage, changed archive bytes, stale reviews and foreign writers without stopping or overwriting them',async()=>{
    const fixture=await operatorFixture(),passphrase='Synthetic independent failure archive passphrase 42!';
    try{
      await execute(fixture,await prepare(fixture,'initialize'));await execute(fixture,await prepare(fixture,'start'));
      fixture.dirtyDatabase(true);await expect(execute(fixture,await prepare(fixture,'backup'),passphrase)).rejects.toThrow(/clean stopped/);expect((await fixture.service.status()).backups).toHaveLength(0);
      fixture.dirtyDatabase(false);const result=await execute(fixture,await prepare(fixture,'backup'),passphrase),backup=result.backups[0]!,plan=await prepare(fixture,'restore',backup.id);
      const file=join(fixture.archives,`${backup.id}.ofebkp`),bytes=await readFile(file);bytes[60]=bytes[60]!^1;await writeFile(file,bytes);
      await expect(execute(fixture,plan,passphrase)).rejects.toThrow(/changed/);
      const old=await fixture.active();expect((await lstat(fixture.generation(old.generationId))).isDirectory()).toBe(true);
      const stale=await prepare(fixture,'stop'),foreign=fixture.addForeignWriter();
      await expect(execute(fixture,stale)).rejects.toThrow(/changed/);await expect(execute(fixture,await prepare(fixture,'stop'))).rejects.toThrow(/running/);
      expect(foreign.State.Running).toBe(true);expect(fixture.commands.filter(command=>command.args.includes('stop')).every(command=>!command.args.includes(foreign.Id))).toBe(true);
    }finally{await fixture.close();}
  },30_000);
  it('refuses Compose path interpolation and even stopped project collisions instead of replacing unrelated containers',async()=>{
    const fixture=await operatorFixture();
    try{
      expect(()=>operatorConfigSchema.parse({...fixture.config,storage:{...fixture.config.storage,mountDirectory:'/srv/$HOME/encrypted'}})).toThrow(/interpolation/);
      await execute(fixture,await prepare(fixture,'initialize'));
      const foreign=fixture.addForeignWriter({project:fixture.config.project,running:false,inside:false});
      await expect(execute(fixture,await prepare(fixture,'start'))).rejects.toThrow(/not positively owned/);
      expect(foreign.State.Running).toBe(false);expect(fixture.commands.filter(command=>command.args.includes('stop')).every(command=>!command.args.includes(foreign.Id))).toBe(true);
    }finally{await fixture.close();}
  });
});
