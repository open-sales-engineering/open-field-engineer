-- Prototype baseline; previous migration histories require explicit database recreation after merge.

CREATE TABLE users (
  id uuid PRIMARY KEY,
  email text NOT NULL UNIQUE,
  display_name text NOT NULL,
  password_hash text,
  is_platform_admin boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE workspaces (
  id uuid PRIMARY KEY,
  name text NOT NULL,
  revision bigint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE memberships (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('owner','admin','member','viewer')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, user_id)
);
CREATE INDEX memberships_user ON memberships(user_id, workspace_id);
CREATE TABLE sessions (
  id_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sessions_expiry ON sessions(expires_at);
CREATE TABLE invitations (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  email text NOT NULL,
  role text NOT NULL CHECK(role IN ('admin','member','viewer')),
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE external_identities (
  issuer text NOT NULL,
  subject text NOT NULL,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(issuer, subject)
);
CREATE TABLE oauth_states (
  state_hash text PRIMARY KEY,
  browser_hash text NOT NULL,
  purpose text NOT NULL,
  user_id uuid REFERENCES users(id) ON DELETE CASCADE,
  workspace_id uuid REFERENCES workspaces(id) ON DELETE CASCADE,
  owner_id uuid,
  encrypted_payload text NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX oauth_states_expiry ON oauth_states(expires_at);
CREATE TABLE accounts (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  body jsonb NOT NULL,
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,id)
);
CREATE TABLE entries (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  kind text NOT NULL CHECK(kind IN ('opportunity','engagement','task','artifact','thread')),
  account_id uuid,
  owner_id uuid REFERENCES users(id) ON DELETE CASCADE,
  body jsonb NOT NULL,
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,id),
  FOREIGN KEY(workspace_id,account_id) REFERENCES accounts(workspace_id,id) ON DELETE CASCADE
);
CREATE INDEX entries_account_kind ON entries(workspace_id,account_id,kind,updated_at DESC,id);
CREATE INDEX entries_owner_kind ON entries(workspace_id,owner_id,kind,updated_at DESC,id);
CREATE TABLE configurations (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  kind text NOT NULL CHECK(kind IN ('provider','connector')),
  body jsonb NOT NULL,
  discovered_tools jsonb NOT NULL DEFAULT '[]',
  discovery_fingerprint text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,user_id,id)
);
CREATE TABLE credentials (
  workspace_id uuid NOT NULL,
  user_id uuid NOT NULL,
  owner_id uuid NOT NULL,
  slot text NOT NULL,
  ciphertext text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,user_id,owner_id,slot),
  FOREIGN KEY(workspace_id,user_id,owner_id) REFERENCES configurations(workspace_id,user_id,id) ON DELETE CASCADE
);
CREATE TABLE jobs (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind text NOT NULL,
  status text NOT NULL CHECK(status IN ('queued','running','waiting_approval','completed','failed','cancelled')),
  request jsonb NOT NULL,
  progress text NOT NULL DEFAULT '',
  result jsonb,
  error jsonb,
  approval jsonb,
  approval_decision boolean,
  cancellation_requested boolean NOT NULL DEFAULT false,
  lease_owner text,
  lease_expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,id)
);
CREATE INDEX jobs_owner ON jobs(workspace_id,user_id,updated_at DESC,id);
CREATE INDEX jobs_queue ON jobs(status,lease_expires_at,created_at) WHERE status IN ('queued','running','waiting_approval');
CREATE TABLE job_events (
  id bigserial PRIMARY KEY,
  workspace_id uuid NOT NULL,
  job_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(workspace_id,job_id) REFERENCES jobs(workspace_id,id) ON DELETE CASCADE
);
CREATE INDEX job_events_owner ON job_events(workspace_id,user_id,id);
CREATE TABLE audit_events (
  id bigserial PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id),
  action text NOT NULL,
  target_id uuid,
  metadata jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE FUNCTION ofe_user_id() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('ofe.user_id', true),'')::uuid
$$;
CREATE FUNCTION ofe_workspace_id() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('ofe.workspace_id', true),'')::uuid
$$;
CREATE FUNCTION ofe_is_member(target uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  SELECT EXISTS(SELECT 1 FROM memberships WHERE workspace_id=target AND user_id=ofe_user_id())
$$;
CREATE FUNCTION ofe_can_write(target uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  SELECT EXISTS(SELECT 1 FROM memberships WHERE workspace_id=target AND user_id=ofe_user_id() AND role <> 'viewer')
$$;

ALTER TABLE accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE accounts FORCE ROW LEVEL SECURITY;
CREATE POLICY accounts_read ON accounts FOR SELECT USING(workspace_id=ofe_workspace_id() AND ofe_is_member(workspace_id));
CREATE POLICY accounts_write ON accounts FOR ALL USING(workspace_id=ofe_workspace_id() AND ofe_can_write(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND ofe_can_write(workspace_id));
ALTER TABLE entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE entries FORCE ROW LEVEL SECURITY;
CREATE POLICY entries_read ON entries FOR SELECT USING(workspace_id=ofe_workspace_id() AND ofe_is_member(workspace_id) AND (owner_id IS NULL OR owner_id=ofe_user_id()));
CREATE POLICY entries_write ON entries FOR ALL USING(workspace_id=ofe_workspace_id() AND ofe_can_write(workspace_id) AND (owner_id IS NULL OR owner_id=ofe_user_id())) WITH CHECK(workspace_id=ofe_workspace_id() AND ofe_can_write(workspace_id) AND (owner_id IS NULL OR owner_id=ofe_user_id()));
ALTER TABLE configurations ENABLE ROW LEVEL SECURITY;
ALTER TABLE configurations FORCE ROW LEVEL SECURITY;
CREATE POLICY configurations_owner ON configurations USING(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id));
ALTER TABLE credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE credentials FORCE ROW LEVEL SECURITY;
CREATE POLICY credentials_owner ON credentials USING(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id));
ALTER TABLE jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE jobs FORCE ROW LEVEL SECURITY;
CREATE POLICY jobs_owner ON jobs USING(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id));
ALTER TABLE job_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE job_events FORCE ROW LEVEL SECURITY;
CREATE POLICY events_owner ON job_events USING(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id));
ALTER TABLE audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_events FORCE ROW LEVEL SECURITY;
CREATE POLICY audit_owner ON audit_events USING(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id));

CREATE TABLE career_records (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  kind text NOT NULL CHECK(kind IN ('period','question','source','answer','proposal','brag','goal','contribution','weekly')),
  body jsonb NOT NULL,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,user_id,id)
);
CREATE INDEX career_records_owner ON career_records(workspace_id,user_id,kind,updated_at DESC,id);
CREATE UNIQUE INDEX career_answers_scope ON career_records(workspace_id,user_id,(body->>'periodId'),(body->>'questionId')) WHERE kind='answer';
CREATE UNIQUE INDEX career_brag_source ON career_records(workspace_id,user_id,(body->>'sourceType'),(body->>'sourceId')) WHERE kind='brag';
CREATE UNIQUE INDEX career_weekly_period ON career_records(workspace_id,user_id,(body->>'weekOf')) WHERE kind='weekly';
CREATE TABLE career_tombstones (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source_type text NOT NULL,
  source_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,user_id,source_type,source_id)
);
ALTER TABLE career_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE career_records FORCE ROW LEVEL SECURITY;
CREATE POLICY career_owner ON career_records USING(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id));
ALTER TABLE career_tombstones ENABLE ROW LEVEL SECURITY;
ALTER TABLE career_tombstones FORCE ROW LEVEL SECURITY;
CREATE POLICY career_tombstones_owner ON career_tombstones USING(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id));

CREATE TABLE workspace_catalog (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  kind text NOT NULL CHECK(kind IN ('period','executive','territory','topic','competitor','partner')),
  body jsonb NOT NULL,
  version integer NOT NULL DEFAULT 1,
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,id)
);
CREATE INDEX workspace_catalog_kind ON workspace_catalog(workspace_id,kind,updated_at DESC,id);
ALTER TABLE workspace_catalog ENABLE ROW LEVEL SECURITY;
ALTER TABLE workspace_catalog FORCE ROW LEVEL SECURITY;
CREATE POLICY catalog_read ON workspace_catalog FOR SELECT USING(workspace_id=ofe_workspace_id() AND ofe_is_member(workspace_id));
CREATE POLICY catalog_write ON workspace_catalog FOR ALL USING(workspace_id=ofe_workspace_id() AND ofe_can_write(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND ofe_can_write(workspace_id));

CREATE TABLE integration_proposals (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  account_id uuid NOT NULL,
  connector_id uuid NOT NULL,
  base_account_hash text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','applied','discarded')),
  body jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,user_id,id),
  FOREIGN KEY(workspace_id,account_id) REFERENCES accounts(workspace_id,id) ON DELETE CASCADE
);
ALTER TABLE integration_proposals ENABLE ROW LEVEL SECURITY;
ALTER TABLE integration_proposals FORCE ROW LEVEL SECURITY;
CREATE POLICY integration_proposals_owner ON integration_proposals USING(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id));

CREATE TABLE call_transcripts (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  call_id uuid NOT NULL,
  account_id uuid NOT NULL,
  content text NOT NULL,
  content_hash text NOT NULL,
  source_type text NOT NULL CHECK(source_type IN ('manual','upload','mcp')),
  source_ref text,
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,id),
  UNIQUE(workspace_id,call_id,content_hash),
  FOREIGN KEY(workspace_id,call_id) REFERENCES entries(workspace_id,id) ON DELETE CASCADE,
  FOREIGN KEY(workspace_id,account_id) REFERENCES accounts(workspace_id,id) ON DELETE CASCADE
);
CREATE TABLE workspace_documents (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  account_id uuid,
  title text NOT NULL,
  path text NOT NULL,
  kind text NOT NULL CHECK(kind IN ('knowledge','call-notes','call-prep','report')),
  content text NOT NULL,
  content_hash text NOT NULL,
  previous_disk_hash text,
  projection text NOT NULL DEFAULT 'pending' CHECK(projection IN ('pending','ready','error','conflict')),
  version integer NOT NULL DEFAULT 1,
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,id),
  UNIQUE(workspace_id,path),
  FOREIGN KEY(workspace_id,account_id) REFERENCES accounts(workspace_id,id) ON DELETE CASCADE
);
CREATE TABLE customer_followups (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  account_id uuid NOT NULL,
  call_id uuid NOT NULL,
  transcript_id uuid NOT NULL,
  body jsonb NOT NULL,
  source_quote text NOT NULL,
  source_fingerprint text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,id),
  UNIQUE(workspace_id,transcript_id,source_fingerprint),
  FOREIGN KEY(workspace_id,account_id) REFERENCES accounts(workspace_id,id) ON DELETE CASCADE,
  FOREIGN KEY(workspace_id,call_id) REFERENCES entries(workspace_id,id) ON DELETE CASCADE,
  FOREIGN KEY(workspace_id,transcript_id) REFERENCES call_transcripts(workspace_id,id) ON DELETE CASCADE
);
CREATE TABLE customer_feedback (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  account_id uuid NOT NULL,
  call_id uuid NOT NULL,
  transcript_id uuid NOT NULL,
  body jsonb NOT NULL,
  source_quote text NOT NULL,
  source_fingerprint text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,id),
  UNIQUE(workspace_id,transcript_id,source_fingerprint),
  FOREIGN KEY(workspace_id,account_id) REFERENCES accounts(workspace_id,id) ON DELETE CASCADE,
  FOREIGN KEY(workspace_id,call_id) REFERENCES entries(workspace_id,id) ON DELETE CASCADE,
  FOREIGN KEY(workspace_id,transcript_id) REFERENCES call_transcripts(workspace_id,id) ON DELETE CASCADE
);
CREATE TABLE transcript_processing (
  workspace_id uuid NOT NULL,
  transcript_id uuid NOT NULL,
  workflow text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,transcript_id,workflow),
  FOREIGN KEY(workspace_id,transcript_id) REFERENCES call_transcripts(workspace_id,id) ON DELETE CASCADE
);
ALTER TABLE call_transcripts ENABLE ROW LEVEL SECURITY;
ALTER TABLE call_transcripts FORCE ROW LEVEL SECURITY;
CREATE POLICY transcripts_read ON call_transcripts FOR SELECT USING(workspace_id=ofe_workspace_id() AND ofe_is_member(workspace_id));
CREATE POLICY transcripts_write ON call_transcripts FOR ALL USING(workspace_id=ofe_workspace_id() AND ofe_can_write(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND ofe_can_write(workspace_id));
ALTER TABLE workspace_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE workspace_documents FORCE ROW LEVEL SECURITY;
CREATE POLICY documents_read ON workspace_documents FOR SELECT USING(workspace_id=ofe_workspace_id() AND ofe_is_member(workspace_id));
CREATE POLICY documents_write ON workspace_documents FOR ALL USING(workspace_id=ofe_workspace_id() AND ofe_can_write(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND ofe_can_write(workspace_id));
ALTER TABLE customer_followups ENABLE ROW LEVEL SECURITY;
ALTER TABLE customer_followups FORCE ROW LEVEL SECURITY;
CREATE POLICY followups_read ON customer_followups FOR SELECT USING(workspace_id=ofe_workspace_id() AND ofe_is_member(workspace_id));
CREATE POLICY followups_write ON customer_followups FOR ALL USING(workspace_id=ofe_workspace_id() AND ofe_can_write(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND ofe_can_write(workspace_id));
ALTER TABLE customer_feedback ENABLE ROW LEVEL SECURITY;
ALTER TABLE customer_feedback FORCE ROW LEVEL SECURITY;
CREATE POLICY feedback_read ON customer_feedback FOR SELECT USING(workspace_id=ofe_workspace_id() AND ofe_is_member(workspace_id));
CREATE POLICY feedback_write ON customer_feedback FOR ALL USING(workspace_id=ofe_workspace_id() AND ofe_can_write(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND ofe_can_write(workspace_id));
ALTER TABLE transcript_processing ENABLE ROW LEVEL SECURITY;
ALTER TABLE transcript_processing FORCE ROW LEVEL SECURITY;
CREATE POLICY processing_read ON transcript_processing FOR SELECT USING(workspace_id=ofe_workspace_id() AND ofe_is_member(workspace_id));
CREATE POLICY processing_write ON transcript_processing FOR ALL USING(workspace_id=ofe_workspace_id() AND ofe_can_write(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND ofe_can_write(workspace_id));

CREATE TABLE vault_tombstones (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  path text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,path)
);
ALTER TABLE vault_tombstones ENABLE ROW LEVEL SECURITY;
ALTER TABLE vault_tombstones FORCE ROW LEVEL SECURITY;
CREATE POLICY vault_tombstones_read ON vault_tombstones FOR SELECT USING(workspace_id=ofe_workspace_id() AND ofe_is_member(workspace_id));
CREATE POLICY vault_tombstones_write ON vault_tombstones FOR ALL USING(workspace_id=ofe_workspace_id() AND ofe_can_write(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND ofe_can_write(workspace_id));

CREATE TABLE release_sources (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  name text NOT NULL,
  url text NOT NULL,
  format text NOT NULL CHECK(format IN ('json-feed','rss-atom')),
  is_enabled boolean NOT NULL DEFAULT true,
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,id)
);
CREATE TABLE product_releases (
  workspace_id uuid NOT NULL,
  id uuid NOT NULL,
  source_id uuid NOT NULL,
  source_ref text NOT NULL,
  body jsonb NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{"favorite":false,"owner":"","contactUrl":"","notes":""}',
  first_seen timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,id),
  UNIQUE(workspace_id,source_id,source_ref),
  FOREIGN KEY(workspace_id,source_id) REFERENCES release_sources(workspace_id,id) ON DELETE CASCADE
);
ALTER TABLE release_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE release_sources FORCE ROW LEVEL SECURITY;
CREATE POLICY release_sources_read ON release_sources FOR SELECT USING(workspace_id=ofe_workspace_id() AND ofe_is_member(workspace_id));
CREATE POLICY release_sources_write ON release_sources FOR ALL USING(workspace_id=ofe_workspace_id() AND ofe_can_write(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND ofe_can_write(workspace_id));
ALTER TABLE product_releases ENABLE ROW LEVEL SECURITY;
ALTER TABLE product_releases FORCE ROW LEVEL SECURITY;
CREATE POLICY product_releases_read ON product_releases FOR SELECT USING(workspace_id=ofe_workspace_id() AND ofe_is_member(workspace_id));
CREATE POLICY product_releases_write ON product_releases FOR ALL USING(workspace_id=ofe_workspace_id() AND ofe_can_write(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND ofe_can_write(workspace_id));

CREATE TABLE calendar_connections (
  workspace_id uuid NOT NULL,
  user_id uuid NOT NULL,
  id uuid NOT NULL,
  provider text NOT NULL CHECK(provider IN ('google','outlook')),
  label text NOT NULL,
  is_connected boolean NOT NULL DEFAULT false,
  write_enabled boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,user_id,id),
  FOREIGN KEY(workspace_id,user_id,id) REFERENCES configurations(workspace_id,user_id,id) ON DELETE CASCADE
);
CREATE TABLE calendar_events (
  workspace_id uuid NOT NULL,
  user_id uuid NOT NULL,
  id uuid NOT NULL,
  connection_id uuid NOT NULL,
  source_id text NOT NULL,
  body jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,user_id,id),
  UNIQUE(workspace_id,user_id,connection_id,source_id),
  FOREIGN KEY(workspace_id,user_id,connection_id) REFERENCES calendar_connections(workspace_id,user_id,id) ON DELETE CASCADE
);
CREATE TABLE calendar_actions (
  workspace_id uuid NOT NULL,
  user_id uuid NOT NULL,
  id uuid NOT NULL,
  connection_id uuid NOT NULL,
  status text NOT NULL CHECK(status IN ('preview','dispatched','completed','unknown','failed','cancelled')),
  body jsonb NOT NULL,
  provider_event_id text,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,user_id,id),
  FOREIGN KEY(workspace_id,user_id,connection_id) REFERENCES calendar_connections(workspace_id,user_id,id) ON DELETE CASCADE
);
ALTER TABLE calendar_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE calendar_connections FORCE ROW LEVEL SECURITY;
CREATE POLICY calendar_connections_owner ON calendar_connections USING(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id));
ALTER TABLE calendar_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE calendar_events FORCE ROW LEVEL SECURITY;
CREATE POLICY calendar_events_owner ON calendar_events USING(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id));
ALTER TABLE calendar_actions ENABLE ROW LEVEL SECURITY;
ALTER TABLE calendar_actions FORCE ROW LEVEL SECURITY;
CREATE POLICY calendar_actions_owner ON calendar_actions USING(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id));

CREATE TABLE internal_reminders (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  body jsonb NOT NULL,
  priority text NOT NULL CHECK(priority IN ('urgent','high','medium','low')),
  status text NOT NULL CHECK(status IN ('open','completed','dismissed')),
  position integer NOT NULL,
  source_ref text,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,user_id,id)
);
CREATE UNIQUE INDEX internal_reminder_source ON internal_reminders(workspace_id,user_id,source_ref) WHERE source_ref IS NOT NULL;
CREATE TABLE reminder_tombstones (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source_ref text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,user_id,source_ref)
);
CREATE TABLE task_schedules (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  name text NOT NULL,
  request jsonb NOT NULL,
  interval_minutes integer NOT NULL CHECK(interval_minutes BETWEEN 15 AND 10080),
  is_enabled boolean NOT NULL DEFAULT true,
  next_run_at timestamptz NOT NULL,
  last_job_id uuid,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,user_id,id)
);
ALTER TABLE internal_reminders ENABLE ROW LEVEL SECURITY;
ALTER TABLE internal_reminders FORCE ROW LEVEL SECURITY;
CREATE POLICY reminders_owner ON internal_reminders USING(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id));
ALTER TABLE reminder_tombstones ENABLE ROW LEVEL SECURITY;
ALTER TABLE reminder_tombstones FORCE ROW LEVEL SECURITY;
CREATE POLICY reminder_tombstones_owner ON reminder_tombstones USING(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id));
ALTER TABLE task_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE task_schedules FORCE ROW LEVEL SECURITY;
CREATE POLICY schedules_owner ON task_schedules USING(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id));
CREATE FUNCTION ofe_due_schedule_refs() RETURNS TABLE(workspace_id uuid,user_id uuid,id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  SELECT s.workspace_id,s.user_id,s.id FROM task_schedules s
  JOIN users u ON u.id=s.user_id AND u.is_active=true
  JOIN memberships m ON m.workspace_id=s.workspace_id AND m.user_id=s.user_id
  WHERE s.is_enabled=true AND s.next_run_at<=now()
  ORDER BY s.next_run_at,s.id LIMIT 50
$$;
REVOKE ALL ON FUNCTION ofe_due_schedule_refs() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ofe_due_schedule_refs() TO ofe_app;

ALTER TABLE task_schedules ADD COLUMN pending_request jsonb;
ALTER TABLE calendar_connections ADD COLUMN authorization_generation integer NOT NULL DEFAULT 0;
CREATE FUNCTION ofe_worker_principals() RETURNS TABLE(workspace_id uuid,user_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  SELECT pending.workspace_id,pending.user_id FROM (
    SELECT j.workspace_id,j.user_id,j.created_at AS due_at FROM jobs j
    WHERE j.status='queued' OR (j.status IN ('running','waiting_approval') AND j.lease_expires_at<now())
    UNION ALL
    SELECT s.workspace_id,s.user_id,s.next_run_at AS due_at FROM task_schedules s
    WHERE (s.is_enabled AND s.next_run_at<=now()) OR s.pending_request IS NOT NULL
  ) pending
  JOIN users u ON u.id=pending.user_id AND u.is_active=true
  JOIN memberships m ON m.workspace_id=pending.workspace_id AND m.user_id=pending.user_id
  GROUP BY pending.workspace_id,pending.user_id
  ORDER BY min(pending.due_at),pending.workspace_id,pending.user_id LIMIT 50
$$;
REVOKE ALL ON FUNCTION ofe_worker_principals() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ofe_worker_principals() TO ofe_app;

CREATE TABLE rfi_documents (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  account_id uuid,
  body jsonb NOT NULL,
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,id),
  FOREIGN KEY(workspace_id,account_id) REFERENCES accounts(workspace_id,id) ON DELETE CASCADE
);
CREATE TABLE rfi_questions (
  workspace_id uuid NOT NULL,
  id uuid NOT NULL,
  document_id uuid NOT NULL,
  body jsonb NOT NULL,
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,id),
  FOREIGN KEY(workspace_id,document_id) REFERENCES rfi_documents(workspace_id,id) ON DELETE CASCADE
);
CREATE TABLE rfi_sources (
  workspace_id uuid NOT NULL,
  id uuid NOT NULL,
  document_id uuid NOT NULL,
  body jsonb NOT NULL,
  content_hash text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,id),
  UNIQUE(workspace_id,document_id,content_hash),
  FOREIGN KEY(workspace_id,document_id) REFERENCES rfi_documents(workspace_id,id) ON DELETE CASCADE
);
CREATE TABLE rfi_proposals (
  workspace_id uuid NOT NULL,
  id uuid NOT NULL,
  document_id uuid NOT NULL,
  question_id uuid NOT NULL,
  body jsonb NOT NULL,
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,id),
  FOREIGN KEY(workspace_id,document_id) REFERENCES rfi_documents(workspace_id,id) ON DELETE CASCADE,
  FOREIGN KEY(workspace_id,question_id) REFERENCES rfi_questions(workspace_id,id) ON DELETE CASCADE
);
CREATE TABLE user_customization (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body jsonb NOT NULL,
  version integer NOT NULL DEFAULT 1,
  PRIMARY KEY(workspace_id,user_id)
);
CREATE TABLE memory_entries (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  purpose text NOT NULL CHECK(purpose IN ('work','career')),
  account_id uuid,
  kind text NOT NULL CHECK(kind IN ('fact','preference')),
  source_type text NOT NULL,
  source_id uuid NOT NULL,
  content text NOT NULL,
  source_hash text NOT NULL,
  is_pinned boolean NOT NULL DEFAULT false,
  expires_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,user_id,id),
  UNIQUE(workspace_id,user_id,purpose,source_type,source_id),
  FOREIGN KEY(workspace_id,account_id) REFERENCES accounts(workspace_id,id) ON DELETE CASCADE
);
CREATE INDEX memory_search ON memory_entries USING gin(to_tsvector('simple',content));
CREATE TABLE memory_suppressions (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose text NOT NULL CHECK(purpose IN ('work','career')),
  source_type text NOT NULL,
  source_id uuid NOT NULL,
  source_hash text,
  PRIMARY KEY(workspace_id,user_id,purpose,source_type,source_id)
);
CREATE TABLE field_events (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  body jsonb NOT NULL,
  version integer NOT NULL DEFAULT 1,
  created_by uuid NOT NULL REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,id)
);
DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['rfi_documents','rfi_questions','rfi_sources','rfi_proposals','field_events'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',table_name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',table_name);
    EXECUTE format('CREATE POLICY workspace_read ON %I FOR SELECT USING(workspace_id=ofe_workspace_id() AND ofe_is_member(workspace_id))',table_name);
    EXECUTE format('CREATE POLICY workspace_write ON %I FOR ALL USING(workspace_id=ofe_workspace_id() AND ofe_can_write(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND ofe_can_write(workspace_id))',table_name);
  END LOOP;
  FOREACH table_name IN ARRAY ARRAY['user_customization','memory_entries','memory_suppressions'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',table_name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',table_name);
    EXECUTE format('CREATE POLICY private_owner ON %I USING(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id))',table_name);
  END LOOP;
END $$;

DELETE FROM memory_entries m WHERE
  (source_type IN ('engagement','opportunity','task') AND NOT EXISTS(SELECT 1 FROM entries e WHERE e.workspace_id=m.workspace_id AND e.id=m.source_id)) OR
  (source_type IN ('career-answer','career-brag') AND NOT EXISTS(SELECT 1 FROM career_records c WHERE c.workspace_id=m.workspace_id AND c.user_id=m.user_id AND c.id=m.source_id)) OR
  (source_type='rfi-answer' AND NOT EXISTS(SELECT 1 FROM rfi_questions q WHERE q.workspace_id=m.workspace_id AND q.id=m.source_id)) OR
  (source_type='followup' AND NOT EXISTS(SELECT 1 FROM customer_followups f WHERE f.workspace_id=m.workspace_id AND f.id=m.source_id)) OR
  (source_type='feedback' AND NOT EXISTS(SELECT 1 FROM customer_feedback f WHERE f.workspace_id=m.workspace_id AND f.id=m.source_id));
ALTER TABLE memory_entries
  ADD COLUMN entry_source_id uuid GENERATED ALWAYS AS(CASE WHEN source_type IN ('engagement','opportunity','task') THEN source_id END) STORED,
  ADD COLUMN career_source_id uuid GENERATED ALWAYS AS(CASE WHEN source_type IN ('career-answer','career-brag') THEN source_id END) STORED,
  ADD COLUMN rfi_source_id uuid GENERATED ALWAYS AS(CASE WHEN source_type='rfi-answer' THEN source_id END) STORED,
  ADD COLUMN followup_source_id uuid GENERATED ALWAYS AS(CASE WHEN source_type='followup' THEN source_id END) STORED,
  ADD COLUMN feedback_source_id uuid GENERATED ALWAYS AS(CASE WHEN source_type='feedback' THEN source_id END) STORED,
  ADD CONSTRAINT memory_entry_source FOREIGN KEY(workspace_id,entry_source_id) REFERENCES entries(workspace_id,id) ON DELETE CASCADE,
  ADD CONSTRAINT memory_career_source FOREIGN KEY(workspace_id,user_id,career_source_id) REFERENCES career_records(workspace_id,user_id,id) ON DELETE CASCADE,
  ADD CONSTRAINT memory_rfi_source FOREIGN KEY(workspace_id,rfi_source_id) REFERENCES rfi_questions(workspace_id,id) ON DELETE CASCADE,
  ADD CONSTRAINT memory_followup_source FOREIGN KEY(workspace_id,followup_source_id) REFERENCES customer_followups(workspace_id,id) ON DELETE CASCADE,
  ADD CONSTRAINT memory_feedback_source FOREIGN KEY(workspace_id,feedback_source_id) REFERENCES customer_feedback(workspace_id,id) ON DELETE CASCADE,
  ADD CONSTRAINT memory_source_purpose CHECK(
    source_type='manual' OR
    (purpose='career' AND source_type IN ('career-answer','career-brag')) OR
    (purpose='work' AND source_type IN ('account','engagement','opportunity','task','followup','feedback','rfi-answer'))
  );
CREATE INDEX memory_expiration ON memory_entries(expires_at) WHERE NOT is_pinned AND expires_at IS NOT NULL;
CREATE FUNCTION ofe_expire_memory() RETURNS bigint
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  WITH expired AS MATERIALIZED(
    SELECT workspace_id,user_id,id,purpose,source_type,source_id,source_hash FROM memory_entries
    WHERE NOT is_pinned AND expires_at<=now() ORDER BY expires_at,id LIMIT 500 FOR UPDATE SKIP LOCKED
  ), suppressed AS(
    INSERT INTO memory_suppressions(workspace_id,user_id,purpose,source_type,source_id,source_hash)
    SELECT workspace_id,user_id,purpose,source_type,source_id,source_hash FROM expired
    ON CONFLICT(workspace_id,user_id,purpose,source_type,source_id) DO UPDATE SET source_hash=excluded.source_hash
    WHERE memory_suppressions.source_hash IS NOT NULL RETURNING source_id
  ), removed AS(
    DELETE FROM memory_entries m USING expired e
    WHERE m.workspace_id=e.workspace_id AND m.user_id=e.user_id AND m.id=e.id RETURNING m.id
  ) SELECT count(*) FROM removed
$$;
REVOKE ALL ON FUNCTION ofe_expire_memory() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ofe_expire_memory() TO ofe_app;

CREATE TABLE ticket_sources (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  account_id uuid NOT NULL,
  connector_id uuid NOT NULL,
  profile jsonb NOT NULL,
  configuration_target jsonb NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK(version > 0),
  snapshot jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,user_id,account_id),
  UNIQUE(workspace_id,user_id,id),
  FOREIGN KEY(workspace_id,account_id) REFERENCES accounts(workspace_id,id) ON DELETE CASCADE,
  FOREIGN KEY(workspace_id,user_id,connector_id) REFERENCES configurations(workspace_id,user_id,id) ON DELETE CASCADE
);
ALTER TABLE ticket_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE ticket_sources FORCE ROW LEVEL SECURITY;
CREATE POLICY ticket_sources_owner ON ticket_sources
  USING(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id))
  WITH CHECK(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id));

ALTER TABLE entries ADD CONSTRAINT entries_demo_call_identity UNIQUE(workspace_id,id,kind,account_id);
CREATE TABLE demo_records (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  account_id uuid NOT NULL,
  call_id uuid NOT NULL,
  call_kind text NOT NULL DEFAULT 'engagement' CHECK(call_kind='engagement'),
  name text NOT NULL,
  environment text NOT NULL DEFAULT '',
  status text NOT NULL CHECK(status IN ('draft','ready','archived')),
  url text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',
  version integer NOT NULL DEFAULT 1 CHECK(version>0),
  create_input jsonb NOT NULL,
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,id),
  FOREIGN KEY(workspace_id,account_id) REFERENCES accounts(workspace_id,id) ON DELETE CASCADE,
  FOREIGN KEY(workspace_id,call_id,call_kind,account_id) REFERENCES entries(workspace_id,id,kind,account_id)
);
CREATE INDEX demo_records_customer ON demo_records(workspace_id,account_id,updated_at DESC,id);
CREATE INDEX demo_records_call ON demo_records(workspace_id,call_id);
ALTER TABLE demo_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE demo_records FORCE ROW LEVEL SECURITY;
CREATE POLICY demos_read ON demo_records FOR SELECT USING(workspace_id=ofe_workspace_id() AND ofe_is_member(workspace_id));
CREATE POLICY demos_write ON demo_records FOR ALL USING(workspace_id=ofe_workspace_id() AND ofe_can_write(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND ofe_can_write(workspace_id));

CREATE TABLE discovery_profiles (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  connector_id uuid NOT NULL,
  account_id uuid,
  body jsonb NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK(version>0),
  PRIMARY KEY(workspace_id,user_id,id),
  FOREIGN KEY(workspace_id,user_id,connector_id) REFERENCES configurations(workspace_id,user_id,id) ON DELETE CASCADE,
  FOREIGN KEY(workspace_id,account_id) REFERENCES accounts(workspace_id,id) ON DELETE CASCADE
);
CREATE TABLE discovery_candidates (
  workspace_id uuid NOT NULL,
  user_id uuid NOT NULL,
  id uuid NOT NULL,
  profile_id uuid NOT NULL,
  source_id text NOT NULL,
  body jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','applied','dismissed')),
  version integer NOT NULL DEFAULT 1 CHECK(version>0),
  target_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,user_id,id),
  UNIQUE(workspace_id,user_id,profile_id,source_id),
  FOREIGN KEY(workspace_id,user_id,profile_id) REFERENCES discovery_profiles(workspace_id,user_id,id) ON DELETE CASCADE
);
DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['discovery_profiles','discovery_candidates'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',name);
    EXECUTE format('CREATE POLICY private_owner ON %I USING(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_can_write(workspace_id))',name);
  END LOOP;
END $$;
ALTER TABLE customer_followups ALTER COLUMN call_id DROP NOT NULL;
ALTER TABLE customer_followups ALTER COLUMN transcript_id DROP NOT NULL;
CREATE UNIQUE INDEX followup_external_source ON customer_followups(workspace_id,source_fingerprint) WHERE transcript_id IS NULL;

ALTER TABLE entries ADD CONSTRAINT entries_private_source_identity UNIQUE(workspace_id,owner_id,id);
ALTER TABLE memory_entries DROP CONSTRAINT memory_source_purpose;
ALTER TABLE memory_entries
  ADD COLUMN event_source_id uuid GENERATED ALWAYS AS(CASE WHEN source_type='event' THEN source_id END) STORED,
  ADD COLUMN chat_source_id uuid GENERATED ALWAYS AS(CASE WHEN source_type='chat' THEN source_id END) STORED,
  ADD CONSTRAINT memory_event_source FOREIGN KEY(workspace_id,event_source_id) REFERENCES field_events(workspace_id,id) ON DELETE CASCADE,
  ADD CONSTRAINT memory_chat_source FOREIGN KEY(workspace_id,user_id,chat_source_id) REFERENCES entries(workspace_id,owner_id,id) ON DELETE CASCADE,
  ADD CONSTRAINT memory_source_purpose CHECK(
    source_type='manual' OR
    (purpose='career' AND source_type IN ('career-answer','career-brag')) OR
    (purpose='work' AND source_type IN ('account','engagement','opportunity','task','followup','feedback','rfi-answer','event','chat'))
  );
CREATE UNIQUE INDEX career_answer_binding ON career_records(workspace_id,user_id,(body->>'periodId'),(body->>'questionId')) WHERE kind='answer';

ALTER TABLE workspace_catalog DROP CONSTRAINT workspace_catalog_kind_check;
ALTER TABLE workspace_catalog ADD CONSTRAINT workspace_catalog_kind_check CHECK(kind IN ('period','executive','territory','topic','competitor','partner','status'));
CREATE TABLE customer_imports (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  body jsonb NOT NULL,
  is_applied boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now()+interval '30 minutes',
  PRIMARY KEY(workspace_id,user_id,id)
);
ALTER TABLE customer_imports ENABLE ROW LEVEL SECURITY;
ALTER TABLE customer_imports FORCE ROW LEVEL SECURITY;
CREATE POLICY private_owner ON customer_imports USING(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_can_write(workspace_id));

CREATE TABLE calendar_corrections (
  workspace_id uuid NOT NULL,
  user_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  source_id text NOT NULL,
  body jsonb NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK(version>0),
  PRIMARY KEY(workspace_id,user_id,connection_id,source_id),
  FOREIGN KEY(workspace_id,user_id,connection_id) REFERENCES calendar_connections(workspace_id,user_id,id) ON DELETE CASCADE
);
CREATE TABLE calendar_sync_state (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  generation integer NOT NULL DEFAULT 0,
  PRIMARY KEY(workspace_id,user_id)
);
DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['calendar_corrections','calendar_sync_state'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',name);
    EXECUTE format('CREATE POLICY private_owner ON %I USING(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id))',name);
  END LOOP;
END $$;

CREATE TABLE meeting_inventories (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  body jsonb NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,user_id,id)
);
CREATE TABLE call_source_links (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  source_key text NOT NULL,
  account_id uuid NOT NULL,
  call_id uuid NOT NULL,
  call_kind text NOT NULL DEFAULT 'engagement' CHECK(call_kind='engagement'),
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,source_key),
  FOREIGN KEY(workspace_id,call_id,call_kind,account_id) REFERENCES entries(workspace_id,id,kind,account_id) ON DELETE CASCADE
);
ALTER TABLE meeting_inventories ENABLE ROW LEVEL SECURITY;
ALTER TABLE meeting_inventories FORCE ROW LEVEL SECURITY;
CREATE POLICY inventory_owner ON meeting_inventories USING(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_can_write(workspace_id));
ALTER TABLE call_source_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE call_source_links FORCE ROW LEVEL SECURITY;
CREATE POLICY sources_read ON call_source_links FOR SELECT USING(workspace_id=ofe_workspace_id() AND ofe_is_member(workspace_id));
CREATE POLICY sources_write ON call_source_links FOR ALL USING(workspace_id=ofe_workspace_id() AND ofe_can_write(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND ofe_can_write(workspace_id));

CREATE TABLE user_experiences (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body jsonb NOT NULL,
  version integer NOT NULL DEFAULT 1,
  PRIMARY KEY(workspace_id,user_id)
);
CREATE TABLE user_notifications (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  fingerprint text NOT NULL,
  body jsonb NOT NULL,
  occurrences integer NOT NULL DEFAULT 1,
  is_read boolean NOT NULL DEFAULT false,
  is_dismissed boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,user_id,id),
  UNIQUE(workspace_id,user_id,fingerprint)
);
DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['user_experiences','user_notifications'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',name);
    EXECUTE format('CREATE POLICY private_owner ON %I USING(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id))',name);
  END LOOP;
END $$;

ALTER TABLE customer_followups ADD COLUMN reviewed_by uuid REFERENCES users(id);
CREATE TABLE writing_proposals (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  kind text NOT NULL CHECK(kind IN ('followup-refine','style-analyze')),
  account_id uuid,
  followup_id uuid,
  body jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','applied','discarded')),
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,user_id,id),
  FOREIGN KEY(workspace_id,account_id) REFERENCES accounts(workspace_id,id) ON DELETE CASCADE,
  FOREIGN KEY(workspace_id,followup_id) REFERENCES customer_followups(workspace_id,id) ON DELETE CASCADE
);
CREATE TABLE writing_exclusions (
  workspace_id uuid NOT NULL,
  user_id uuid NOT NULL,
  memory_id uuid NOT NULL,
  account_id uuid NOT NULL,
  PRIMARY KEY(workspace_id,user_id,memory_id,account_id),
  FOREIGN KEY(workspace_id,user_id,memory_id) REFERENCES memory_entries(workspace_id,user_id,id) ON DELETE CASCADE,
  FOREIGN KEY(workspace_id,account_id) REFERENCES accounts(workspace_id,id) ON DELETE CASCADE
);
DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['writing_proposals','writing_exclusions'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',name);
    EXECUTE format('CREATE POLICY private_owner ON %I USING(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id))',name);
  END LOOP;
END $$;

ALTER TABLE release_sources ADD COLUMN version integer NOT NULL DEFAULT 1;
ALTER TABLE product_releases ADD COLUMN version integer NOT NULL DEFAULT 1;
ALTER TABLE product_releases ADD COLUMN generated_summary jsonb;
ALTER TABLE task_schedules ADD COLUMN run_once boolean NOT NULL DEFAULT false;
ALTER TABLE discovery_profiles ADD COLUMN release_id uuid;
UPDATE discovery_profiles p SET release_id=r.id FROM product_releases r WHERE r.workspace_id=p.workspace_id AND p.body->>'releaseId'=r.id::text;
ALTER TABLE discovery_profiles ADD CONSTRAINT discovery_release_scope FOREIGN KEY(workspace_id,release_id) REFERENCES product_releases(workspace_id,id) ON DELETE CASCADE;
CREATE TABLE release_discovery_suppressions (
  workspace_id uuid NOT NULL,
  source_id uuid NOT NULL,
  source_ref text NOT NULL,
  PRIMARY KEY(workspace_id,source_id,source_ref),
  FOREIGN KEY(workspace_id,source_id) REFERENCES release_sources(workspace_id,id) ON DELETE CASCADE
);
ALTER TABLE release_discovery_suppressions ENABLE ROW LEVEL SECURITY;
ALTER TABLE release_discovery_suppressions FORCE ROW LEVEL SECURITY;
CREATE POLICY suppressions_read ON release_discovery_suppressions FOR SELECT USING(workspace_id=ofe_workspace_id() AND ofe_is_member(workspace_id));
CREATE POLICY suppressions_write ON release_discovery_suppressions FOR ALL USING(workspace_id=ofe_workspace_id() AND ofe_can_write(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND ofe_can_write(workspace_id));

ALTER TABLE task_schedules ADD COLUMN order_position integer NOT NULL DEFAULT 0;
WITH ranked AS (
  SELECT workspace_id,user_id,id,row_number() OVER(PARTITION BY workspace_id,user_id ORDER BY created_at,id)::integer AS position FROM task_schedules
)
UPDATE task_schedules s SET order_position=r.position FROM ranked r WHERE s.workspace_id=r.workspace_id AND s.user_id=r.user_id AND s.id=r.id;

ALTER TABLE workspace_documents ADD COLUMN is_archived boolean NOT NULL DEFAULT false;

CREATE TABLE daily_runs (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  kind text NOT NULL CHECK(kind IN ('morning','wrap-up','return')),
  run_date date NOT NULL,
  body jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,user_id,id)
);
CREATE TABLE daily_overrides (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source_id uuid NOT NULL,
  score integer NOT NULL CHECK(score BETWEEN 0 AND 200),
  PRIMARY KEY(workspace_id,user_id,source_id)
);
DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['daily_runs','daily_overrides'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',name);
    EXECUTE format('CREATE POLICY private_owner ON %I USING(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id))',name);
  END LOOP;
END $$;

CREATE TABLE career_files (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  path text NOT NULL,
  desired_content text NOT NULL,
  desired_hash text NOT NULL,
  projected_hash text,
  status text NOT NULL CHECK(status IN ('ready','conflict','external','error')),
  version integer NOT NULL DEFAULT 1,
  source_revision bigint NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,user_id,path)
);
CREATE TABLE career_file_versions (
  workspace_id uuid NOT NULL,
  user_id uuid NOT NULL,
  id uuid NOT NULL,
  path text NOT NULL,
  content text NOT NULL,
  content_hash text NOT NULL,
  origin text NOT NULL CHECK(origin IN ('records','external')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,user_id,id),
  UNIQUE(workspace_id,user_id,path,content_hash,origin),
  FOREIGN KEY(workspace_id,user_id,path) REFERENCES career_files(workspace_id,user_id,path) ON DELETE CASCADE
);
DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['career_files','career_file_versions'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',name);
    EXECUTE format('CREATE POLICY private_owner ON %I USING(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id))',name);
  END LOOP;
END $$;

ALTER TABLE task_schedules ADD COLUMN attempts integer NOT NULL DEFAULT 0;

CREATE TABLE account_issue_plans (
  workspace_id uuid NOT NULL,
  account_id uuid NOT NULL,
  user_id uuid NOT NULL,
  connector_id uuid NOT NULL,
  body jsonb NOT NULL,
  version integer NOT NULL DEFAULT 1,
  verified_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,account_id),
  FOREIGN KEY(workspace_id,account_id) REFERENCES accounts(workspace_id,id) ON DELETE CASCADE,
  FOREIGN KEY(workspace_id,user_id,connector_id) REFERENCES configurations(workspace_id,user_id,id) ON DELETE CASCADE
);
ALTER TABLE account_issue_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE account_issue_plans FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_read ON account_issue_plans FOR SELECT USING(workspace_id=ofe_workspace_id() AND ofe_is_member(workspace_id));
CREATE POLICY workspace_write ON account_issue_plans FOR ALL USING(workspace_id=ofe_workspace_id() AND ofe_can_write(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_can_write(workspace_id));
CREATE TABLE native_actions (
  workspace_id uuid NOT NULL,
  user_id uuid NOT NULL,
  id uuid NOT NULL,
  account_id uuid NOT NULL,
  connector_id uuid NOT NULL,
  kind text NOT NULL CHECK(kind IN ('crm-team-assign','crm-team-unassign','account-plan-note','feedback-issue')),
  body jsonb NOT NULL,
  status text NOT NULL DEFAULT 'ready' CHECK(status IN ('ready','dispatched','completed','unknown','failed')),
  version integer NOT NULL DEFAULT 1,
  dispatch_job_id uuid,
  result jsonb,
  error text,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,user_id,id),
  FOREIGN KEY(workspace_id,account_id) REFERENCES accounts(workspace_id,id) ON DELETE CASCADE,
  FOREIGN KEY(workspace_id,user_id,connector_id) REFERENCES configurations(workspace_id,user_id,id) ON DELETE CASCADE,
  FOREIGN KEY(workspace_id,dispatch_job_id) REFERENCES jobs(workspace_id,id) ON DELETE SET NULL (dispatch_job_id)
);
ALTER TABLE native_actions ENABLE ROW LEVEL SECURITY;
ALTER TABLE native_actions FORCE ROW LEVEL SECURITY;
CREATE POLICY private_owner ON native_actions USING(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_can_write(workspace_id));

CREATE TABLE mailbox_connections (
  workspace_id uuid NOT NULL,
  user_id uuid NOT NULL,
  id uuid NOT NULL,
  provider text NOT NULL CHECK(provider IN ('google','outlook')),
  label text NOT NULL,
  is_connected boolean NOT NULL DEFAULT false,
  write_enabled boolean NOT NULL DEFAULT false,
  authorization_generation integer NOT NULL DEFAULT 0,
  version integer NOT NULL DEFAULT 1,
  settings jsonb NOT NULL,
  self_email text,
  self_id text,
  last_scan_at timestamptz,
  coverage text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,user_id,id),
  FOREIGN KEY(workspace_id,user_id,id) REFERENCES configurations(workspace_id,user_id,id) ON DELETE CASCADE
);
CREATE TABLE mailbox_messages (
  workspace_id uuid NOT NULL,
  user_id uuid NOT NULL,
  id uuid NOT NULL,
  connection_id uuid NOT NULL,
  source_id text NOT NULL,
  body jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','applied','ignored')),
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,user_id,id),
  UNIQUE(workspace_id,user_id,connection_id,source_id),
  FOREIGN KEY(workspace_id,user_id,connection_id) REFERENCES mailbox_connections(workspace_id,user_id,id) ON DELETE CASCADE
);
CREATE TABLE mailbox_drafts (
  workspace_id uuid NOT NULL,
  user_id uuid NOT NULL,
  id uuid NOT NULL,
  connection_id uuid NOT NULL,
  followup_id uuid NOT NULL,
  account_id uuid NOT NULL,
  body jsonb NOT NULL,
  status text NOT NULL DEFAULT 'preview' CHECK(status IN ('preview','dispatched','completed','unknown','failed')),
  version integer NOT NULL DEFAULT 1,
  provider_draft_id text,
  error text,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,user_id,id),
  FOREIGN KEY(workspace_id,user_id,connection_id) REFERENCES mailbox_connections(workspace_id,user_id,id) ON DELETE CASCADE,
  FOREIGN KEY(workspace_id,followup_id) REFERENCES customer_followups(workspace_id,id) ON DELETE CASCADE,
  FOREIGN KEY(workspace_id,account_id) REFERENCES accounts(workspace_id,id) ON DELETE CASCADE
);
DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['mailbox_connections','mailbox_messages','mailbox_drafts'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',name);
    EXECUTE format('CREATE POLICY private_owner ON %I USING(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_can_write(workspace_id))',name);
  END LOOP;
END $$;

CREATE TABLE calendar_responses (
  workspace_id uuid NOT NULL,
  user_id uuid NOT NULL,
  id uuid NOT NULL,
  connection_id uuid NOT NULL,
  source_id text NOT NULL,
  body jsonb NOT NULL,
  status text NOT NULL DEFAULT 'preview' CHECK(status IN ('preview','dispatched','completed','unknown','failed','cancelled')),
  version integer NOT NULL DEFAULT 1,
  error text,
  verification text,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,user_id,id),
  FOREIGN KEY(workspace_id,user_id,connection_id) REFERENCES calendar_connections(workspace_id,user_id,id) ON DELETE CASCADE
);
ALTER TABLE calendar_responses ENABLE ROW LEVEL SECURITY;
ALTER TABLE calendar_responses FORCE ROW LEVEL SECURITY;
CREATE POLICY private_owner ON calendar_responses USING(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id));

CREATE TABLE calendar_analyses (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  week_start date NOT NULL,
  timezone text NOT NULL,
  body jsonb NOT NULL,
  content_hash text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  is_acknowledged boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,user_id,id),
  UNIQUE(workspace_id,user_id,week_start,timezone)
);
ALTER TABLE calendar_analyses ENABLE ROW LEVEL SECURITY;
ALTER TABLE calendar_analyses FORCE ROW LEVEL SECURITY;
CREATE POLICY private_owner ON calendar_analyses USING(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id));

CREATE TABLE calendar_alternates (
  workspace_id uuid NOT NULL,
  user_id uuid NOT NULL,
  profile_id uuid NOT NULL,
  week_start date NOT NULL,
  timezone text NOT NULL,
  generation integer NOT NULL DEFAULT 1,
  body jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,user_id,profile_id,week_start,timezone),
  FOREIGN KEY(workspace_id,user_id,profile_id) REFERENCES discovery_profiles(workspace_id,user_id,id) ON DELETE CASCADE
);
ALTER TABLE calendar_alternates ENABLE ROW LEVEL SECURITY;
ALTER TABLE calendar_alternates FORCE ROW LEVEL SECURITY;
CREATE POLICY private_owner ON calendar_alternates USING(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_can_write(workspace_id));

CREATE TABLE private_imports (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  body jsonb NOT NULL,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now()+interval '30 minutes',
  PRIMARY KEY(workspace_id,user_id,id)
);
CREATE TABLE memory_import_receipts (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  fingerprint text NOT NULL,
  memory_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,user_id,fingerprint),
  FOREIGN KEY(workspace_id,user_id,memory_id) REFERENCES memory_entries(workspace_id,user_id,id) ON DELETE SET NULL (memory_id)
);
DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['private_imports','memory_import_receipts'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',name);
    EXECUTE format('CREATE POLICY private_owner ON %I USING(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id))',name);
  END LOOP;
END $$;

CREATE TABLE career_evidence_batches (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  body jsonb NOT NULL,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now()+interval '30 minutes',
  PRIMARY KEY(workspace_id,user_id,id)
);
CREATE TABLE career_evidence_receipts (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source_key text NOT NULL,
  observed_hash text NOT NULL,
  record_id uuid,
  PRIMARY KEY(workspace_id,user_id,source_key),
  FOREIGN KEY(workspace_id,user_id,record_id) REFERENCES career_records(workspace_id,user_id,id) ON DELETE SET NULL (record_id)
);
DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['career_evidence_batches','career_evidence_receipts'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',name);
    EXECUTE format('CREATE POLICY private_owner ON %I USING(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id))',name);
  END LOOP;
END $$;

CREATE TABLE call_note_scaffolds (
  workspace_id uuid NOT NULL,
  document_id uuid NOT NULL,
  initial_hash text NOT NULL,
  template_hash text NOT NULL,
  created_by uuid NOT NULL REFERENCES users(id),
  PRIMARY KEY(workspace_id,document_id),
  FOREIGN KEY(workspace_id,document_id) REFERENCES workspace_documents(workspace_id,id) ON DELETE CASCADE
);
CREATE TABLE document_processing (
  workspace_id uuid NOT NULL,
  document_id uuid NOT NULL,
  content_hash text NOT NULL,
  workflow text NOT NULL CHECK(workflow IN ('followup-extract','feedback-extract')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,document_id,content_hash,workflow),
  FOREIGN KEY(workspace_id,document_id) REFERENCES workspace_documents(workspace_id,id) ON DELETE CASCADE
);
ALTER TABLE customer_followups ADD COLUMN document_id uuid;
ALTER TABLE customer_followups ADD CONSTRAINT followup_document_source FOREIGN KEY(workspace_id,document_id) REFERENCES workspace_documents(workspace_id,id) ON DELETE CASCADE;
ALTER TABLE customer_followups ADD CONSTRAINT followup_one_evidence_source CHECK(transcript_id IS NULL OR document_id IS NULL);
ALTER TABLE customer_feedback ADD COLUMN document_id uuid;
ALTER TABLE customer_feedback ALTER COLUMN transcript_id DROP NOT NULL;
ALTER TABLE customer_feedback ADD CONSTRAINT feedback_document_source FOREIGN KEY(workspace_id,document_id) REFERENCES workspace_documents(workspace_id,id) ON DELETE CASCADE;
ALTER TABLE customer_feedback ADD CONSTRAINT feedback_one_evidence_source CHECK((transcript_id IS NOT NULL)::integer+(document_id IS NOT NULL)::integer=1);
CREATE UNIQUE INDEX followup_note_source ON customer_followups(workspace_id,document_id,source_fingerprint) WHERE document_id IS NOT NULL;
CREATE UNIQUE INDEX feedback_note_source ON customer_feedback(workspace_id,document_id,source_fingerprint) WHERE document_id IS NOT NULL;
DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['call_note_scaffolds','document_processing'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',name);
    EXECUTE format('CREATE POLICY workspace_scope ON %I USING(workspace_id=ofe_workspace_id() AND ofe_is_member(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND ofe_can_write(workspace_id))',name);
  END LOOP;
END $$;

CREATE TABLE native_github_sources (
  workspace_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES users(id),
  id uuid NOT NULL,
  connector_id uuid NOT NULL,
  repository text NOT NULL,
  target text NOT NULL,
  config_hash text NOT NULL,
  credential_hash text NOT NULL,
  settings jsonb NOT NULL,
  actor jsonb,
  checked_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  PRIMARY KEY(workspace_id,user_id,id),
  UNIQUE(workspace_id,user_id,connector_id),
  FOREIGN KEY(workspace_id,user_id,connector_id) REFERENCES configurations(workspace_id,user_id,id) ON DELETE CASCADE
);
CREATE TABLE native_github_work (
  workspace_id uuid NOT NULL,
  user_id uuid NOT NULL,
  id uuid NOT NULL,
  source_id uuid NOT NULL,
  number integer NOT NULL CHECK(number>0),
  body jsonb NOT NULL,
  is_ignored boolean NOT NULL DEFAULT false,
  snoozed_until timestamptz,
  version integer NOT NULL DEFAULT 1,
  PRIMARY KEY(workspace_id,user_id,id),
  UNIQUE(workspace_id,user_id,source_id,number),
  FOREIGN KEY(workspace_id,user_id,source_id) REFERENCES native_github_sources(workspace_id,user_id,id) ON DELETE CASCADE
);
CREATE TABLE native_feedback_checks (
  workspace_id uuid NOT NULL,
  user_id uuid NOT NULL,
  id uuid NOT NULL,
  source_id uuid NOT NULL,
  feedback_id uuid NOT NULL,
  body jsonb NOT NULL,
  evidence_hash text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','ignored','applied')),
  version integer NOT NULL DEFAULT 1,
  PRIMARY KEY(workspace_id,user_id,id),
  UNIQUE(workspace_id,user_id,source_id,feedback_id),
  FOREIGN KEY(workspace_id,user_id,source_id) REFERENCES native_github_sources(workspace_id,user_id,id) ON DELETE CASCADE,
  FOREIGN KEY(workspace_id,feedback_id) REFERENCES customer_feedback(workspace_id,id) ON DELETE CASCADE
);
DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['native_github_sources','native_github_work','native_feedback_checks'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',name);
    EXECUTE format('CREATE POLICY owner_scope ON %I USING(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_can_write(workspace_id))',name);
  END LOOP;
END $$;

CREATE TABLE chat_connections (
  workspace_id uuid NOT NULL,
  user_id uuid NOT NULL,
  id uuid NOT NULL,
  incarnation uuid NOT NULL,
  provider text NOT NULL CHECK(provider IN ('slack','outlook')),
  label text NOT NULL,
  is_connected boolean NOT NULL DEFAULT false,
  write_enabled boolean NOT NULL DEFAULT false CHECK(NOT write_enabled),
  authorization_generation integer NOT NULL DEFAULT 0,
  version integer NOT NULL DEFAULT 1,
  settings jsonb NOT NULL,
  config_hash text,
  credential_hash text,
  self_identity jsonb,
  last_scan_at timestamptz,
  coverage text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,user_id,id),
  FOREIGN KEY(workspace_id,user_id,id) REFERENCES configurations(workspace_id,user_id,id) ON DELETE CASCADE
);
CREATE TABLE chat_messages (
  workspace_id uuid NOT NULL,
  user_id uuid NOT NULL,
  id uuid NOT NULL,
  connection_id uuid NOT NULL,
  source_id text NOT NULL,
  body jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','applied','ignored')),
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,user_id,id),
  UNIQUE(workspace_id,user_id,connection_id,source_id),
  FOREIGN KEY(workspace_id,user_id,connection_id) REFERENCES chat_connections(workspace_id,user_id,id) ON DELETE CASCADE
);
CREATE TABLE chat_source_receipts (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source_id text NOT NULL,
  action text NOT NULL CHECK(action IN ('followup','reminder','ignore')),
  target_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,user_id,source_id)
);
DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['chat_connections','chat_messages','chat_source_receipts'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',name);
    EXECUTE format('CREATE POLICY private_owner ON %I USING(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_can_write(workspace_id))',name);
  END LOOP;
END $$;

CREATE TABLE source_admission_batches (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  request jsonb NOT NULL,
  status text NOT NULL CHECK(status IN ('ready','blocked','cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,user_id,id)
);
CREATE TABLE source_admission_entries (
  workspace_id uuid NOT NULL,
  user_id uuid NOT NULL,
  id uuid NOT NULL,
  batch_id uuid NOT NULL,
  position integer NOT NULL,
  source_key text NOT NULL,
  body jsonb NOT NULL,
  schedule_id uuid,
  error jsonb,
  PRIMARY KEY(workspace_id,user_id,id),
  UNIQUE(workspace_id,user_id,batch_id,position),
  FOREIGN KEY(workspace_id,user_id,batch_id) REFERENCES source_admission_batches(workspace_id,user_id,id) ON DELETE CASCADE
);
CREATE INDEX source_admission_lookup ON source_admission_entries(workspace_id,user_id,source_key);
DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['source_admission_batches','source_admission_entries'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',name);
    EXECUTE format('CREATE POLICY private_owner ON %I USING(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_can_write(workspace_id))',name);
  END LOOP;
END $$;

CREATE TABLE gong_sources (
  workspace_id uuid NOT NULL,
  user_id uuid NOT NULL,
  id uuid NOT NULL,
  incarnation uuid NOT NULL,
  connector_id uuid NOT NULL,
  label text NOT NULL,
  settings jsonb NOT NULL,
  config_hash text NOT NULL,
  credential_hash text NOT NULL,
  self_identity jsonb,
  next_read_at timestamptz NOT NULL DEFAULT now(),
  last_scan_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  PRIMARY KEY(workspace_id,user_id,id),
  UNIQUE(workspace_id,user_id,connector_id),
  FOREIGN KEY(workspace_id,user_id,connector_id) REFERENCES configurations(workspace_id,user_id,id) ON DELETE CASCADE
);
CREATE TABLE native_call_evidence (
  workspace_id uuid NOT NULL,
  user_id uuid NOT NULL,
  id uuid NOT NULL,
  source_id uuid NOT NULL,
  account_id uuid NOT NULL,
  call_id uuid,
  remote_call_id text NOT NULL,
  identity_key text NOT NULL,
  body jsonb NOT NULL,
  transcript_id uuid,
  status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','imported')),
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,user_id,id),
  UNIQUE(workspace_id,user_id,identity_key),
  FOREIGN KEY(workspace_id,user_id,source_id) REFERENCES gong_sources(workspace_id,user_id,id) ON DELETE CASCADE,
  FOREIGN KEY(workspace_id,account_id) REFERENCES accounts(workspace_id,id) ON DELETE CASCADE,
  FOREIGN KEY(workspace_id,call_id) REFERENCES entries(workspace_id,id) ON DELETE CASCADE,
  FOREIGN KEY(workspace_id,transcript_id) REFERENCES call_transcripts(workspace_id,id) ON DELETE SET NULL(transcript_id)
);
CREATE TABLE gong_scout_attempts (
  workspace_id uuid NOT NULL,
  user_id uuid NOT NULL,
  source_id uuid NOT NULL,
  call_id uuid NOT NULL,
  source_version integer NOT NULL,
  call_updated_at text NOT NULL,
  tried_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,user_id,source_id,call_id),
  FOREIGN KEY(workspace_id,user_id,source_id) REFERENCES gong_sources(workspace_id,user_id,id) ON DELETE CASCADE,
  FOREIGN KEY(workspace_id,call_id) REFERENCES entries(workspace_id,id) ON DELETE CASCADE
);
ALTER TABLE call_transcripts DROP CONSTRAINT call_transcripts_source_type_check;
ALTER TABLE call_transcripts ADD CONSTRAINT call_transcripts_source_type_check CHECK(source_type IN ('manual','upload','mcp','gong'));
DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['gong_sources','native_call_evidence','gong_scout_attempts'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',name);
    EXECUTE format('CREATE POLICY private_owner ON %I USING(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_can_write(workspace_id))',name);
  END LOOP;
END $$;

ALTER TABLE discovery_profiles ADD COLUMN incarnation uuid NOT NULL DEFAULT gen_random_uuid();
CREATE TABLE incident_sources (
  workspace_id uuid NOT NULL,
  user_id uuid NOT NULL,
  id uuid NOT NULL,
  incarnation uuid NOT NULL,
  connector_id uuid NOT NULL,
  label text NOT NULL,
  component_ids jsonb NOT NULL,
  terms jsonb NOT NULL,
  config_hash text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  PRIMARY KEY(workspace_id,user_id,id),
  FOREIGN KEY(workspace_id,user_id,connector_id) REFERENCES configurations(workspace_id,user_id,id) ON DELETE CASCADE
);
ALTER TABLE incident_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE incident_sources FORCE ROW LEVEL SECURITY;
CREATE POLICY private_owner ON incident_sources
  USING(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id))
  WITH CHECK(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_can_write(workspace_id));

ALTER TABLE jobs ADD CONSTRAINT jobs_owner_identity UNIQUE(workspace_id,user_id,id);
CREATE TABLE preparation_policies (
  workspace_id uuid NOT NULL,
  user_id uuid NOT NULL,
  id uuid NOT NULL,
  incarnation uuid NOT NULL,
  account_id uuid NOT NULL,
  provider_id uuid NOT NULL,
  label text NOT NULL,
  body jsonb NOT NULL,
  version integer NOT NULL DEFAULT 1,
  PRIMARY KEY(workspace_id,user_id,id),
  FOREIGN KEY(workspace_id,account_id) REFERENCES accounts(workspace_id,id) ON DELETE CASCADE,
  FOREIGN KEY(workspace_id,user_id,provider_id) REFERENCES configurations(workspace_id,user_id,id) ON DELETE CASCADE
);
CREATE TABLE preparation_admissions (
  workspace_id uuid NOT NULL,
  user_id uuid NOT NULL,
  id uuid NOT NULL,
  policy_id uuid NOT NULL,
  policy_version integer NOT NULL,
  call_id uuid NOT NULL,
  source_key text NOT NULL,
  request jsonb NOT NULL,
  proof jsonb NOT NULL,
  schedule_id uuid,
  job_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,user_id,id),
  UNIQUE(workspace_id,user_id,policy_id,policy_version,source_key),
  FOREIGN KEY(workspace_id,user_id,policy_id) REFERENCES preparation_policies(workspace_id,user_id,id) ON DELETE CASCADE,
  FOREIGN KEY(workspace_id,call_id) REFERENCES entries(workspace_id,id) ON DELETE CASCADE,
  FOREIGN KEY(workspace_id,user_id,schedule_id) REFERENCES task_schedules(workspace_id,user_id,id) ON DELETE SET NULL(schedule_id),
  FOREIGN KEY(workspace_id,user_id,job_id) REFERENCES jobs(workspace_id,user_id,id) ON DELETE SET NULL(job_id) DEFERRABLE INITIALLY DEFERRED
);
DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['preparation_policies','preparation_admissions'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',name);
    EXECUTE format('CREATE POLICY private_owner ON %I USING(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_can_write(workspace_id))',name);
  END LOOP;
END $$;

CREATE TABLE commercial_history_sources (
  workspace_id uuid NOT NULL,
  user_id uuid NOT NULL,
  id uuid NOT NULL,
  incarnation uuid NOT NULL,
  connector_id uuid NOT NULL,
  label text NOT NULL,
  body jsonb NOT NULL,
  version integer NOT NULL DEFAULT 1,
  PRIMARY KEY(workspace_id,user_id,id),
  FOREIGN KEY(workspace_id,user_id,connector_id) REFERENCES configurations(workspace_id,user_id,id) ON DELETE CASCADE
);
CREATE TABLE commercial_observations (
  workspace_id uuid NOT NULL,
  user_id uuid NOT NULL,
  id uuid NOT NULL,
  source_id uuid NOT NULL,
  body jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,user_id,id),
  FOREIGN KEY(workspace_id,user_id,source_id) REFERENCES commercial_history_sources(workspace_id,user_id,id) ON DELETE CASCADE
);
DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['commercial_history_sources','commercial_observations'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',name);
    EXECUTE format('CREATE POLICY private_owner ON %I USING(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_can_write(workspace_id))',name);
  END LOOP;
END $$;

ALTER TABLE source_admission_batches ADD COLUMN parent_job_id uuid;
ALTER TABLE source_admission_batches ADD CONSTRAINT source_admission_daily_parent
  FOREIGN KEY(workspace_id,user_id,parent_job_id) REFERENCES jobs(workspace_id,user_id,id) ON DELETE RESTRICT;
CREATE INDEX source_admission_parent ON source_admission_batches(workspace_id,user_id,parent_job_id);

CREATE TABLE chat_source_plans (
  workspace_id uuid NOT NULL,
  user_id uuid NOT NULL,
  job_id uuid NOT NULL,
  body jsonb NOT NULL,
  candidates jsonb NOT NULL,
  provider_binding jsonb NOT NULL,
  PRIMARY KEY(workspace_id,user_id,job_id),
  FOREIGN KEY(workspace_id,user_id,job_id) REFERENCES jobs(workspace_id,user_id,id) ON DELETE CASCADE
);
ALTER TABLE chat_source_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE chat_source_plans FORCE ROW LEVEL SECURITY;
CREATE POLICY private_owner ON chat_source_plans
  USING(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id))
  WITH CHECK(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_can_write(workspace_id));

CREATE TABLE model_capability_snapshots (
  workspace_id uuid NOT NULL,
  user_id uuid NOT NULL,
  job_id uuid NOT NULL,
  provider_id uuid NOT NULL,
  binding_id text NOT NULL CHECK(binding_id ~ '^[a-f0-9]{64}$'),
  body jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,user_id,job_id),
  FOREIGN KEY(workspace_id,user_id,job_id) REFERENCES jobs(workspace_id,user_id,id) ON DELETE CASCADE
);
CREATE INDEX model_capability_latest ON model_capability_snapshots(workspace_id,user_id,provider_id,created_at DESC,job_id);
ALTER TABLE model_capability_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE model_capability_snapshots FORCE ROW LEVEL SECURITY;
CREATE POLICY private_owner ON model_capability_snapshots
  USING(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id))
  WITH CHECK(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_can_write(workspace_id));

CREATE TABLE installation_protection (
  singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
  installation_id uuid NOT NULL DEFAULT gen_random_uuid(),
  protected boolean NOT NULL DEFAULT false,
  signer_fingerprint text,
  recovery_review_required boolean NOT NULL DEFAULT false,
  recovery_at timestamptz,
  CHECK((protected AND signer_fingerprint IS NOT NULL AND signer_fingerprint ~ '^[a-f0-9]{64}$') OR (NOT protected AND signer_fingerprint IS NULL))
);
INSERT INTO installation_protection(singleton) VALUES(true);
ALTER TABLE installation_protection ENABLE ROW LEVEL SECURITY;
ALTER TABLE installation_protection FORCE ROW LEVEL SECURITY;
CREATE POLICY installation_public_protection ON installation_protection FOR SELECT USING(true);
REVOKE INSERT,UPDATE,DELETE ON installation_protection FROM ofe_app;

CREATE FUNCTION ofe_can_manage_company(target uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  SELECT EXISTS(
    SELECT 1 FROM memberships m JOIN users u ON u.id=m.user_id
    WHERE m.workspace_id=target AND m.user_id=ofe_user_id()
      AND m.role IN ('owner','admin') AND u.is_active
  )
$$;

CREATE TABLE workspace_company_configurations (
  workspace_id uuid PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  body jsonb NOT NULL CHECK(jsonb_typeof(body)='object'),
  version integer NOT NULL DEFAULT 1 CHECK(version>0),
  created_by uuid NOT NULL REFERENCES users(id),
  updated_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE workspace_company_configurations ENABLE ROW LEVEL SECURITY;
ALTER TABLE workspace_company_configurations FORCE ROW LEVEL SECURITY;
CREATE POLICY company_read ON workspace_company_configurations FOR SELECT
  USING(workspace_id=ofe_workspace_id() AND ofe_is_member(workspace_id));
CREATE POLICY company_write ON workspace_company_configurations FOR ALL
  USING(workspace_id=ofe_workspace_id() AND ofe_can_manage_company(workspace_id))
  WITH CHECK(workspace_id=ofe_workspace_id() AND ofe_can_manage_company(workspace_id));

DROP POLICY catalog_write ON workspace_catalog;
CREATE POLICY catalog_write ON workspace_catalog FOR ALL
  USING(workspace_id=ofe_workspace_id() AND ofe_can_write(workspace_id) AND (kind<>'topic' OR ofe_can_manage_company(workspace_id)))
  WITH CHECK(workspace_id=ofe_workspace_id() AND ofe_can_write(workspace_id) AND (kind<>'topic' OR ofe_can_manage_company(workspace_id)));

WITH positions AS (
  SELECT workspace_id,id,(row_number() OVER(PARTITION BY workspace_id ORDER BY created_at,id)-1)::integer AS position
  FROM workspace_catalog WHERE kind='topic'
)
UPDATE workspace_catalog c SET body=c.body||jsonb_build_object('position',p.position,'retired',false)
FROM positions p WHERE c.workspace_id=p.workspace_id AND c.id=p.id;

ALTER TABLE workspaces
  ADD COLUMN demo_owner_id uuid UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  ADD COLUMN demo_dataset_version integer,
  ADD COLUMN demo_generation integer,
  ADD COLUMN demo_seeded_at timestamptz,
  ADD CONSTRAINT demo_workspace_identity CHECK (
    (demo_owner_id IS NULL AND demo_dataset_version IS NULL AND demo_generation IS NULL AND demo_seeded_at IS NULL)
    OR
    (demo_owner_id IS NOT NULL AND demo_dataset_version IS NOT NULL AND demo_dataset_version > 0
      AND demo_generation IS NOT NULL AND demo_generation > 0 AND demo_seeded_at IS NOT NULL)
  );

CREATE FUNCTION ofe_demo_membership_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE demo_owner uuid;
BEGIN
  SELECT demo_owner_id INTO demo_owner FROM workspaces WHERE id=NEW.workspace_id;
  IF demo_owner IS NOT NULL AND (NEW.user_id<>demo_owner OR NEW.role<>'owner') THEN
    RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='Demo workspaces are private to their owner.';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER demo_membership_guard BEFORE INSERT OR UPDATE ON memberships
  FOR EACH ROW EXECUTE FUNCTION ofe_demo_membership_guard();

CREATE FUNCTION ofe_demo_execution_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
BEGIN
  IF EXISTS(SELECT 1 FROM workspaces WHERE id=NEW.workspace_id AND demo_owner_id IS NOT NULL) THEN
    IF TG_TABLE_NAME='jobs' THEN
      IF NEW.status IN ('queued','running','waiting_approval') THEN
        RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='Demo workspaces cannot execute jobs.';
      END IF;
    ELSIF NEW.is_enabled OR NEW.pending_request IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='Demo workspace schedules must remain paused.';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER demo_job_guard BEFORE INSERT OR UPDATE ON jobs
  FOR EACH ROW EXECUTE FUNCTION ofe_demo_execution_guard();
CREATE TRIGGER demo_schedule_guard BEFORE INSERT OR UPDATE ON task_schedules
  FOR EACH ROW EXECUTE FUNCTION ofe_demo_execution_guard();
