CREATE TABLE chat_source_plans (
  workspace_id uuid NOT NULL,
  user_id uuid NOT NULL,
  job_id uuid NOT NULL,
  body jsonb NOT NULL,
  candidates jsonb NOT NULL,
  provider_binding jsonb NOT NULL,
  PRIMARY KEY(workspace_id,user_id,job_id),
  FOREIGN KEY(workspace_id,user_id,job_id) REFERENCES jobs(workspace_id,user_id,id) ON DELETE CASCADE
);
ALTER TABLE chat_source_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE chat_source_plans FORCE ROW LEVEL SECURITY;
CREATE POLICY private_owner ON chat_source_plans
  USING(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id))
  WITH CHECK(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_can_write(workspace_id));
