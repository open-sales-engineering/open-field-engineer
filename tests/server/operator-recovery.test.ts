import {describe,it,expect} from 'vitest';
import {generateKeyPairSync,randomUUID} from 'node:crypto';
import pg from 'pg';
import {testServer,TestClient,testRepository} from '../support/server';
import {migrate} from '../../apps/server/src/migrate';
import {Database} from '../../apps/server/src/database';
import {createApplication} from '../../apps/server/src/app';
import {recoverySql,recoveryMigrations} from '../../apps/server/src/operator/recovery';
import {storageKeyFingerprint} from '../../packages/platform/src/protected-storage';

describe('real PostgreSQL whole-state recovery quarantine',()=>{
  it('preserves all saved owner IDs, dedicated records and encrypted keys while invalidating every old execution authority and retaining RLS',async()=>{
    const server=await testServer(),owner=new TestClient(server.origin);await owner.login();
    const connection=process.env.MIGRATION_DATABASE_URL;if(!connection)throw new Error('Use the isolated PostgreSQL fixture.');
    const url=new URL(connection);url.pathname=`/${server.databaseName}`;const admin=new pg.Pool({connectionString:url.toString(),max:1});
    let restored:Database|undefined;
    try{
      const invitation=(await(await owner.request('/api/v1/invitations','POST',{email:'synthetic-recovery-peer@example.test',role:'member'})).json()).value,peer=new TestClient(server.origin);await peer.acceptInvitation(new URL(invitation.url).searchParams.get('invite')!,'Synthetic recovery peer');
      const own=await testRepository(server,owner),other=await testRepository(server,peer,'synthetic-recovery-peer@example.test'),workspace=owner.workspaceId,configuration=randomUUID(),account=randomUUID(),call=randomUUID(),transcript=randomUUID(),followup=randomUUID(),keys=generateKeyPairSync('ed25519'),installation=randomUUID(),fingerprint=storageKeyFingerprint(keys.publicKey.export({format:'pem',type:'spki'}).toString()),context=`${workspace}:${other.principal.user.id}:${configuration}:synthetic-original-slot`,secret=server.application.auth.secrets.encrypt('Synthetic original private integration key',context);
      await admin.query("INSERT INTO configurations(workspace_id,user_id,id,kind,body) VALUES($1,$2,$3,'provider',$4)",[workspace,other.principal.user.id,configuration,{id:configuration,label:'Synthetic private provider',kind:'compatible',baseUrl:'http://127.0.0.1:11999/v1',model:'synthetic',keyMode:'stored'}]);
      await admin.query("INSERT INTO credentials(workspace_id,user_id,owner_id,slot,ciphertext) VALUES($1,$2,$3,'synthetic-original-slot',$4)",[workspace,other.principal.user.id,configuration,secret]);
      for(const principal of[own.principal,other.principal])await admin.query("INSERT INTO career_records(workspace_id,user_id,id,kind,body) VALUES($1,$2,$3,'brag',$4)",[workspace,principal.user.id,randomUUID(),{title:'Synthetic private career evidence',description:'Original owner-only content',date:'2026-03-02',sourceType:'manual',sourceId:randomUUID(),evidenceUrl:'',evidenceLabel:'Synthetic fixture'}]);
      await admin.query('INSERT INTO rfi_documents(workspace_id,id,body) VALUES($1,$2,$3)',[workspace,randomUUID(),{title:'Synthetic dedicated RFI',content:'Full-state dedicated module evidence'}]);
      await admin.query('INSERT INTO accounts(workspace_id,id,body,created_by) VALUES($1,$2,$3,$4)',[workspace,account,{name:'Synthetic full-state account'},own.principal.user.id]);
      await admin.query("INSERT INTO entries(workspace_id,id,kind,account_id,body,created_by) VALUES($1,$2,'engagement',$3,'{}',$4)",[workspace,call,account,own.principal.user.id]);
      await admin.query("INSERT INTO call_transcripts(workspace_id,id,call_id,account_id,content,content_hash,source_type,created_by) VALUES($1,$2,$3,$4,'Synthetic original transcript',$5,'manual',$6)",[workspace,transcript,call,account,'a'.repeat(64),own.principal.user.id]);
      await admin.query("INSERT INTO customer_followups(workspace_id,id,account_id,call_id,transcript_id,body,source_quote,source_fingerprint,created_by) VALUES($1,$2,$3,$4,$5,'{}','Synthetic original request',$6,$7)",[workspace,followup,account,call,transcript,'b'.repeat(64),own.principal.user.id]);
      await admin.query("INSERT INTO calendar_connections(workspace_id,user_id,id,provider,label) VALUES($1,$2,$3,'google','Synthetic original calendar')",[workspace,other.principal.user.id,configuration]);
      await admin.query("INSERT INTO mailbox_connections(workspace_id,user_id,id,provider,label,settings) VALUES($1,$2,$3,'google','Synthetic original mailbox','{}')",[workspace,other.principal.user.id,configuration]);
      for(const status of['ready','dispatched'])await admin.query("INSERT INTO native_actions(workspace_id,user_id,id,account_id,connector_id,kind,body,status,expires_at) VALUES($1,$2,$3,$4,$5,'account-plan-note','{}',$6,now()+interval '1 hour')",[workspace,other.principal.user.id,randomUUID(),account,configuration,status]);
      for(const status of['preview','dispatched']){
        await admin.query("INSERT INTO calendar_actions(workspace_id,user_id,id,connection_id,status,body,expires_at) VALUES($1,$2,$3,$4,$5,'{}',now()+interval '1 hour')",[workspace,other.principal.user.id,randomUUID(),configuration,status]);
        await admin.query("INSERT INTO calendar_responses(workspace_id,user_id,id,connection_id,source_id,body,status,expires_at) VALUES($1,$2,$3,$4,'synthetic-original-meeting','{}',$5,now()+interval '1 hour')",[workspace,other.principal.user.id,randomUUID(),configuration,status]);
        await admin.query("INSERT INTO mailbox_drafts(workspace_id,user_id,id,connection_id,followup_id,account_id,body,status,expires_at) VALUES($1,$2,$3,$4,$5,$6,'{}',$7,now()+interval '1 hour')",[workspace,other.principal.user.id,randomUUID(),configuration,followup,account,status]);
      }
      const job=randomUUID(),request={runId:job,threadId:job,providerId:configuration,prompt:'Synthetic unreplayed work',connectorIds:[],workflow:'chat'};
      await admin.query("INSERT INTO jobs(workspace_id,user_id,id,kind,status,request,approval,approval_decision,lease_owner,lease_expires_at) VALUES($1,$2,$3,'chat','waiting_approval',$4,$5,true,$6,now()+interval '5 minutes')",[workspace,other.principal.user.id,job,request,{approved:'Synthetic stale exact call'},randomUUID()]);
      await admin.query('INSERT INTO job_events(workspace_id,job_id,user_id,body) VALUES($1,$2,$3,$4)',[workspace,job,other.principal.user.id,{type:'approval',runId:job,callId:randomUUID(),tool:'synthetic',connector:'synthetic',arguments:'{}'}]);
      await admin.query("INSERT INTO task_schedules(workspace_id,user_id,id,name,request,interval_minutes,next_run_at,pending_request) VALUES($1,$2,$3,'Synthetic disabled-on-restore schedule',$4,60,now(),$4)",[workspace,other.principal.user.id,randomUUID(),request]);
      await admin.query("INSERT INTO oauth_states(state_hash,browser_hash,purpose,user_id,workspace_id,encrypted_payload,expires_at) VALUES($1,$2,'mcp',$3,$4,$5,now()+interval '1 hour')",[randomUUID(),randomUUID(),other.principal.user.id,workspace,secret]);
      await admin.query('UPDATE installation_protection SET installation_id=$1,protected=true,signer_fingerprint=$2 WHERE singleton',[installation,fingerprint]);
      const migrations=await recoveryMigrations(new URL('../../apps/server/migrations/',import.meta.url)),input={installationId:installation,fingerprint,migrations};
      await expect(migrate(url.toString(),process.env.OFE_RUNTIME_DB_PASSWORD)).rejects.toThrow(/lifetime fences/);
      await expect(admin.query(recoverySql(input,'quarantine'))).rejects.toThrow(/fence is occupied/);await admin.query('ROLLBACK');
      expect((await owner.request('/api/v1/operator/status')).status).toBe(404);
      await server.application.close();
      const tables=['users','memberships','career_records','rfi_documents','accounts','credentials','configurations','call_transcripts','customer_followups'],snapshot=async()=>Promise.all(tables.map(async table=>(await admin.query(`SELECT row_to_json(record) AS value FROM ${table} record ORDER BY row_to_json(record)::text`)).rows));
      const before=await snapshot(),result=await admin.query(recoverySql(input,'quarantine'));expect(result).toBeDefined();expect(await snapshot()).toEqual(before);
      expect((await admin.query('SELECT count(*)::int AS count FROM sessions')).rows[0].count).toBe(0);expect((await admin.query('SELECT count(*)::int AS count FROM oauth_states')).rows[0].count).toBe(0);
      expect((await admin.query("SELECT count(*)::int AS count FROM job_events WHERE body->>'type'='approval'")).rows[0].count).toBe(0);
      expect((await admin.query('SELECT status,approval,approval_decision,cancellation_requested,lease_owner FROM jobs WHERE id=$1',[job])).rows[0]).toEqual({status:'failed',approval:null,approval_decision:null,cancellation_requested:true,lease_owner:null});
      expect((await admin.query('SELECT is_enabled,pending_request FROM task_schedules')).rows[0]).toEqual({is_enabled:false,pending_request:null});
      for(const table of['native_actions','calendar_actions','calendar_responses','mailbox_drafts'])expect((await admin.query(`SELECT status FROM ${table} ORDER BY status`)).rows.map(row=>row.status)).toEqual(table==='native_actions'||table==='mailbox_drafts'?['failed','unknown']:['cancelled','unknown']);
      await expect(createApplication(server.application.config)).rejects.toThrow(/quarantined/);
      await admin.query(recoverySql(input,'activate'));await expect(createApplication(server.application.config)).rejects.toThrow(/must both require/);
      restored=new Database(server.application.config.DATABASE_URL);await restored.assertRuntimeRole();await restored.acquireRuntimeFence();
      expect((await restored.transaction(own.principal,client=>client.query('SELECT user_id FROM career_records'))).rows).toEqual([{user_id:own.principal.user.id}]);
      expect((await restored.transaction(own.principal,client=>client.query('SELECT ciphertext FROM credentials'))).rows).toEqual([]);
      const privateRows=await restored.transaction(other.principal,client=>client.query('SELECT ciphertext FROM credentials'));expect(server.application.auth.secrets.decrypt(privateRows.rows[0].ciphertext,context)).toBe('Synthetic original private integration key');
      await expect(restored.pool.query('UPDATE installation_protection SET protected=false,signer_fingerprint=NULL')).rejects.toThrow(/permission denied/);
    }finally{await restored?.close();await admin.end();await server.close();}
  },30_000);
});
