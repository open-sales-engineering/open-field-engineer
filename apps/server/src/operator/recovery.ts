import {readdir,readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {z} from 'zod';
import {StorageError} from '../../../../packages/platform/src/protected-storage.js';

export async function recoveryMigrations(directory:URL){
  const names=(await readdir(directory)).filter(name=>/^\d+_.+\.sql$/.test(name)&&!name.endsWith('.down.sql')).sort();
  return Promise.all(names.map(async version=>({version,checksum:createHash('sha256').update(await readFile(new URL(version,directory))).digest('hex')})));
}
export function recoverySql(input:{installationId:string;fingerprint:string;migrations:{version:string;checksum:string}[]},action:'quarantine'|'activate'|'inspect'){
  const value=z.object({installationId:z.uuid(),fingerprint:z.string().regex(/^[a-f0-9]{64}$/),migrations:z.array(z.object({version:z.string().regex(/^\d+_[a-z0-9_]+\.sql$/),checksum:z.string().regex(/^[a-f0-9]{64}$/)})).min(1)}).parse(input);
  if(new Set(value.migrations.map(migration=>migration.version)).size!==value.migrations.length)throw new StorageError('OFE_RESTORE_SCHEMA','The recovery schema manifest has duplicate versions.');
  const expected=JSON.stringify(value.migrations);
  const admission=`
BEGIN;
SET LOCAL search_path=pg_catalog,public,pg_temp;
DO $guard$
BEGIN
  IF NOT pg_try_advisory_xact_lock(426117,9001) THEN RAISE EXCEPTION 'Runtime maintenance fence is occupied'; END IF;
  IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=current_user AND rolsuper) THEN RAISE EXCEPTION 'Dedicated PostgreSQL operator required'; END IF;
  IF NOT EXISTS(SELECT 1 FROM installation_protection WHERE singleton AND protected AND installation_id='${value.installationId}'::uuid AND signer_fingerprint='${value.fingerprint}') THEN RAISE EXCEPTION 'Installation identity mismatch'; END IF;
  IF (SELECT count(*) FROM schema_migrations)<>${value.migrations.length} OR EXISTS(
    SELECT 1 FROM jsonb_to_recordset('${expected}'::jsonb) AS expected(version text,checksum text)
    LEFT JOIN schema_migrations actual USING(version) WHERE actual.checksum IS DISTINCT FROM expected.checksum
  ) THEN RAISE EXCEPTION 'Exact application schema/checksums are required'; END IF;
END $guard$;
`;
  if(action==='inspect')return admission+"SELECT json_build_object('installationVerified',true,'automaticReplay',false); COMMIT;";
  if(action==='activate')return admission+`
DO $activation$
BEGIN
  IF NOT EXISTS(SELECT 1 FROM installation_protection WHERE singleton AND recovery_review_required) OR
     EXISTS(SELECT 1 FROM sessions) OR EXISTS(SELECT 1 FROM oauth_states) OR
     EXISTS(SELECT 1 FROM jobs WHERE status IN ('queued','running','waiting_approval')) OR
     EXISTS(SELECT 1 FROM task_schedules WHERE is_enabled OR pending_request IS NOT NULL) OR
     EXISTS(SELECT 1 FROM native_actions WHERE status IN ('ready','dispatched')) OR
     EXISTS(SELECT 1 FROM mailbox_drafts WHERE status IN ('preview','dispatched')) OR
     EXISTS(SELECT 1 FROM calendar_actions WHERE status IN ('preview','dispatched')) OR
     EXISTS(SELECT 1 FROM calendar_responses WHERE status IN ('preview','dispatched'))
  THEN RAISE EXCEPTION 'Recovery quarantine is not complete'; END IF;
END $activation$;
UPDATE installation_protection SET recovery_review_required=false WHERE singleton;
SELECT json_build_object('reviewRequired',false,'automaticReplay',false);
COMMIT;`;
  return admission+`
CREATE TEMP TABLE recovery_counts ON COMMIT DROP AS SELECT
  (SELECT count(*) FROM sessions) AS sessions,
  (SELECT count(*) FROM jobs WHERE status IN ('queued','running','waiting_approval')) AS tasks,
  (SELECT count(*) FROM task_schedules WHERE is_enabled OR pending_request IS NOT NULL) AS schedules;
DELETE FROM sessions;
DELETE FROM oauth_states;
UPDATE invitations SET expires_at=least(expires_at,now()) WHERE consumed_at IS NULL;
UPDATE jobs SET status='failed',progress='Restored task quarantined; no replay. Review any original external effects.',
  error='{"code":"OFE_RESTORE_INTERRUPTED","message":"Restored work is stopped. Inspect original external effects before explicitly starting a new task."}'::jsonb,
  approval=NULL,approval_decision=NULL,cancellation_requested=true,lease_owner=NULL,lease_expires_at=NULL,updated_at=now()
  WHERE status IN ('queued','running','waiting_approval');
DELETE FROM job_events WHERE body->>'type'='approval';
UPDATE task_schedules SET is_enabled=false,pending_request=NULL,last_error='Restored schedule disabled; explicitly review source scope before enabling.',updated_at=now();
UPDATE source_admission_batches SET status='cancelled' WHERE status<>'cancelled';
UPDATE native_actions SET status=CASE WHEN status='dispatched' THEN 'unknown' ELSE 'failed' END,
  error='Restored approval invalidated. Review uncertain original external effects; no replay.',expires_at=least(expires_at,now()),version=version+1,updated_at=now()
  WHERE status IN ('ready','dispatched');
UPDATE mailbox_drafts SET status=CASE WHEN status='dispatched' THEN 'unknown' ELSE 'failed' END,
  error='Restored draft approval invalidated. Inspect the original mailbox before any new draft.',expires_at=least(expires_at,now()),version=version+1,updated_at=now()
  WHERE status IN ('preview','dispatched');
UPDATE calendar_actions SET status=CASE WHEN status='dispatched' THEN 'unknown' ELSE 'cancelled' END,
  expires_at=least(expires_at,now()),updated_at=now() WHERE status IN ('preview','dispatched');
UPDATE calendar_responses SET status=CASE WHEN status='dispatched' THEN 'unknown' ELSE 'cancelled' END,
  error='Restored response approval invalidated. Inspect the original invitation before a new response.',expires_at=least(expires_at,now()),version=version+1,updated_at=now()
  WHERE status IN ('preview','dispatched');
UPDATE installation_protection SET recovery_review_required=true,recovery_at=now() WHERE singleton;
SELECT json_build_object('reviewRequired',true,'automaticReplay',false,'sessionsInvalidated',sessions,'tasksStopped',tasks,'schedulesDisabled',schedules) FROM recovery_counts;
COMMIT;`;
}
