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
