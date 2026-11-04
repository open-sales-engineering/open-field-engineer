import {describe,it,expect} from 'vitest';
import {generateKeyPairSync,randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {mkdtemp,mkdir,writeFile,rm,lstat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import pg from 'pg';
import {testServer,TestClient} from '../support/server';
import {createApplication} from '../../apps/server/src/app';
import {readConfig} from '../../apps/server/src/config';
import {storagePolicySchema,storageKeyFingerprint,signStorageReceipt,type StorageReceipt} from '../../packages/platform/src/protected-storage';

describe('protected runtime admission and operator-private configuration',()=>{
  it('requires fresh exact signed mount proof before business files, fences later loss and cannot be bypassed by environment or runtime SQL',async()=>{
    const fixture=await testServer(),root=await mkdtemp(join(tmpdir(),'ofe-protected-runtime-')),http=createServer();
    const url=new URL(process.env.MIGRATION_DATABASE_URL!);url.pathname=`/${fixture.databaseName}`;const admin=new pg.Pool({connectionString:url.toString(),max:1});
    let application:Awaited<ReturnType<typeof createApplication>>|undefined;
    try{
      await fixture.application.close();
      await new Promise<void>((resolve,reject)=>{http.once('error',reject);http.listen(0,'127.0.0.1',resolve);});const address=http.address();if(!address||typeof address==='string')throw new Error('Synthetic protected listener failed.');const origin=`http://127.0.0.1:${address.port}`;
      const keys=generateKeyPairSync('ed25519'),installation=randomUUID(),publicKey=keys.publicKey.export({format:'pem',type:'spki'}).toString(),data=join(root,'business'),policyFile=join(root,'policy.json'),receiptFile=join(root,'receipt.json'),config=readConfig({NODE_ENV:'test',DATABASE_URL:fixture.application.config.DATABASE_URL,OFE_MASTER_KEY:fixture.application.config.OFE_MASTER_KEY,OFE_PUBLIC_URL:origin,OFE_DATA_DIR:data,OFE_STORAGE_POLICY_FILE:policyFile});
      await admin.query('UPDATE installation_protection SET installation_id=$1,protected=true,signer_fingerprint=$2',[installation,storageKeyFingerprint(publicKey)]);
      await expect(createApplication(config)).rejects.toThrow(/storage admission/);await expect(lstat(data)).rejects.toMatchObject({code:'ENOENT'});
      const policy=storagePolicySchema.parse({format:'open-field-engineer-luks2',version:1,installationId:installation,generationId:randomUUID(),launchId:randomUUID(),publicKey,receiptFile,database:fixture.databaseName,dataDirectory:data});
      const {publicKey:_,receiptFile:__,...scope}=policy;void _;void __;
      const payload:StorageReceipt={...scope,state:'protected',luksUuid:randomUUID(),mountId:901,device:'253:9',issuedAt:new Date().toISOString(),expiresAt:new Date(Date.now()+15_000).toISOString()};
      await writeFile(policyFile,JSON.stringify(policy),{mode:0o600});await writeFile(receiptFile,JSON.stringify(signStorageReceipt(payload,keys.privateKey)),{mode:0o600});await mkdir(data);
      application=await createApplication(config);http.on('request',application.app);
      const client=new TestClient(origin);await client.login();const response=await client.request('/api/v1/operations'),value=(await response.json()).value;
      expect(value.storage).toMatchObject({mode:'operator-protected',state:'verified'});expect(JSON.stringify(value)).not.toContain(receiptFile);
      await writeFile(receiptFile,JSON.stringify(signStorageReceipt({...payload,launchId:randomUUID()},keys.privateKey)));
      const failure=await client.request('/api/v1/health');expect(failure.status).toBe(503);expect((await failure.json()).error.code).toBe('OFE_STORAGE_FENCED');
      await writeFile(receiptFile,JSON.stringify(signStorageReceipt(payload,keys.privateKey)));expect((await client.request('/api/v1/health')).status).toBe(503);
      const runtimeFile=join(root,'runtime.json');await writeFile(runtimeFile,JSON.stringify({DATABASE_URL:'synthetic',MIGRATION_DATABASE_URL:'forbidden-admin-secret'}),{mode:0o600});
      expect(()=>readConfig({OFE_SERVER_CONFIG_FILE:runtimeFile})).toThrow(/administrative/);
    }finally{http.closeAllConnections();await new Promise<void>(resolve=>http.close(()=>resolve()));await application?.close();await admin.end();await fixture.close();await rm(root,{recursive:true,force:true});}
  },30_000);
});
