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
