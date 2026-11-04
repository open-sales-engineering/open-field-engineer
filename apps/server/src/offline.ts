import {offlineSelectionSchema,offlineSnapshotSchema} from '@ofe/contracts/domain';
import {WorkspaceRepository} from './repository.js';
import {vaultDocumentFromRow} from './vault.js';
import {OperationError} from './errors.js';

export class OfflineSnapshotService{
  constructor(readonly repository:WorkspaceRepository){}
  async capture(input:unknown){
    const selection=offlineSelectionSchema.parse(input);
    if(new Set(selection.documentIds).size!==selection.documentIds.length)throw new OperationError('OFE_OFFLINE_SCOPE','Choose every saved offline document once.');
    return this.repository.transaction(async client=>{
      await client.query('SELECT id FROM workspaces WHERE id=$1 FOR SHARE',[this.repository.principal.workspaceId]);
      const current=await this.repository.snapshotWith(client),accountId=selection.accountId;
      if(accountId&&!current.accounts.some(account=>account.id===accountId))throw new OperationError('OFE_NOT_FOUND','Selected offline customer not found.',404);
      const documents=(await client.query('SELECT * FROM workspace_documents WHERE workspace_id=$1 AND id=ANY($2::uuid[]) ORDER BY id',[this.repository.principal.workspaceId,selection.documentIds])).rows.map(vaultDocumentFromRow);
      if(documents.length!==selection.documentIds.length||documents.some(document=>accountId&&document.accountId&&document.accountId!==accountId))throw new OperationError('OFE_OFFLINE_SCOPE','A selected saved document is absent or belongs to a different customer. No substitute was cached.',409);
      const workspace=accountId?{...current,accounts:current.accounts.filter(account=>account.id===accountId),opportunities:current.opportunities.filter(record=>record.accountId===accountId),engagements:current.engagements.filter(record=>record.accountId===accountId),tasks:current.tasks.filter(record=>record.accountId===accountId),artifacts:current.artifacts.filter(record=>record.accountId===accountId),threads:current.threads.filter(record=>record.accountId===accountId)}:current;
      const snapshot=offlineSnapshotSchema.parse({format:'open-field-engineer-offline',schemaVersion:1,scope:{origin:this.repository.config.publicOrigin,userId:this.repository.principal.user.id,workspaceId:this.repository.principal.workspaceId},capturedAt:new Date().toISOString(),workspace,documents,accountId,coverage:'Explicit read-only copy of authorized committed core records, this owner conversations and exact selected saved Vault documents. Dedicated Career ledgers/evidence, RFI libraries, credentials, sessions, provider/source configuration, pending jobs and automatic/outbound authority are excluded. This is last-authorized offline data, not current membership or live source proof. No provider, scheduler or queued action was invoked.'});
      if(Buffer.byteLength(JSON.stringify(snapshot))>8_388_608)throw new OperationError('OFE_OFFLINE_LIMIT','This offline snapshot exceeds 8 MB. Choose a narrower customer/document scope; no data was truncated.',413);
      return snapshot;
    });
  }
}
