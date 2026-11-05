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
