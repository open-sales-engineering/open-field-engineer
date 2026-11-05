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
