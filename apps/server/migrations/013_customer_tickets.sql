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
