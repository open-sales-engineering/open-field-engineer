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
