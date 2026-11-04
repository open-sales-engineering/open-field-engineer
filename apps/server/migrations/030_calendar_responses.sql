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
