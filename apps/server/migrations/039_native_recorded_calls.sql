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
