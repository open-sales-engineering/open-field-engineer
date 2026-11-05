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
