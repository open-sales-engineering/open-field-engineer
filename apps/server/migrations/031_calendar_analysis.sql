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
