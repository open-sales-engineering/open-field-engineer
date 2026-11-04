CREATE TABLE calendar_alternates (
  workspace_id uuid NOT NULL,
  user_id uuid NOT NULL,
  profile_id uuid NOT NULL,
  week_start date NOT NULL,
  timezone text NOT NULL,
  generation integer NOT NULL DEFAULT 1,
  body jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,user_id,profile_id,week_start,timezone),
  FOREIGN KEY(workspace_id,user_id,profile_id) REFERENCES discovery_profiles(workspace_id,user_id,id) ON DELETE CASCADE
);
ALTER TABLE calendar_alternates ENABLE ROW LEVEL SECURITY;
ALTER TABLE calendar_alternates FORCE ROW LEVEL SECURITY;
CREATE POLICY private_owner ON calendar_alternates USING(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_can_write(workspace_id));
