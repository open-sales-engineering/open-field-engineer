import {z} from 'zod';
import {storagePolicySchema,storageKeyFingerprint,readStorageJson,verifyStorageReceipt,type StoragePolicy} from '../../../packages/platform/src/protected-storage.js';
import type {ServerConfig} from './config.js';
import type {Database} from './database.js';
import {OperationError} from './errors.js';

export class ProtectedStorage{
  private policy?:StoragePolicy;
  private lastIssued=0;
  private checkedAt?:string;
  private failed=false;
  private timer?:ReturnType<typeof setInterval>;
  async initialize(database:Database,config:ServerConfig){
    const row=z.object({installation_id:z.uuid(),protected:z.boolean(),signer_fingerprint:z.string().nullable(),recovery_review_required:z.boolean(),database:z.string()}).parse((await database.pool.query('SELECT *,current_database() AS database FROM installation_protection WHERE singleton')).rows[0]);
    if(row.recovery_review_required)throw new OperationError('OFE_RESTORE_REVIEW','The restored installation is quarantined. Its trusted operator must review recovery before starting normal services.',503);
    if(!row.protected&&!config.OFE_STORAGE_POLICY_FILE)return;
    if(!row.protected||!config.OFE_STORAGE_POLICY_FILE)throw new OperationError('OFE_STORAGE_REQUIRED','This database and its pinned operator storage policy must both require protection. Ordinary runtime configuration cannot remove that boundary.',503);
    try{
      const policy=storagePolicySchema.parse(await readStorageJson(config.OFE_STORAGE_POLICY_FILE));
      if(policy.installationId!==row.installation_id||storageKeyFingerprint(policy.publicKey)!==row.signer_fingerprint||policy.database!==row.database||policy.dataDirectory!==config.dataDirectory||config.logDirectory!==`${config.dataDirectory}/logs`)throw new Error('Storage identity mismatch.');
      this.policy=policy;await this.assert();
    }catch{throw new OperationError('OFE_STORAGE_ADMISSION','Authenticated fresh storage admission failed. Check the trusted Linux operator, encrypted mount and original installation binding.',503);}
  }
  async assert(){
    if(!this.policy)return;
    if(this.failed)throw new OperationError('OFE_STORAGE_FENCED','This runtime lost trusted encrypted-storage admission. Restart it through the operator after repairing the cause.',503);
    try{const receipt=verifyStorageReceipt(await readStorageJson(this.policy.receiptFile),this.policy,Date.now(),this.lastIssued);this.lastIssued=Date.parse(receipt.issuedAt);this.checkedAt=new Date().toISOString();}
    catch{this.failed=true;throw new OperationError('OFE_STORAGE_FENCED','The encrypted-storage receipt expired, changed or entered maintenance. New work is fenced; no unprotected fallback is used.',503);}
  }
  watch(onFailure:(error:unknown)=>Promise<void>){
    if(!this.policy)return;
    let checking=false;
    this.timer=setInterval(()=>{if(checking)return;checking=true;void this.assert().catch(async error=>{this.stop();try{await onFailure(error);}catch{console.error('[OFE_STORAGE_DRAIN] Lost storage admission could not drain cleanly. The runtime remains fenced; inspect interrupted work before restarting.');}}).finally(()=>{checking=false;});},1000);this.timer.unref();
  }
  stop(){if(this.timer)clearInterval(this.timer);}
  status(){return{mode:this.policy?'operator-protected' as const:'operator-unconfigured' as const,state:this.failed?'fenced' as const:this.policy?'verified' as const:'unconfigured' as const,checkedAt:this.checkedAt,coverage:this.policy?'Fresh pinned operator proof covers the dedicated LUKS2 PostgreSQL cluster, server files, logs and keys. Full recovery is available only in the separately authenticated local operator console.':'Whole-storage encryption is not configured for this installation. Credential encryption and native offline protection are separate; an operator must deploy protected Linux storage.'};}
}
