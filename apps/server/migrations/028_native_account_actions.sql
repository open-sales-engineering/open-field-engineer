CREATE TABLE account_issue_plans (
  workspace_id uuid NOT NULL,
  account_id uuid NOT NULL,
  user_id uuid NOT NULL,
  connector_id uuid NOT NULL,
  body jsonb NOT NULL,
  version integer NOT NULL DEFAULT 1,
  verified_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,account_id),
  FOREIGN KEY(workspace_id,account_id) REFERENCES accounts(workspace_id,id) ON DELETE CASCADE,
  FOREIGN KEY(workspace_id,user_id,connector_id) REFERENCES configurations(workspace_id,user_id,id) ON DELETE CASCADE
);
ALTER TABLE account_issue_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE account_issue_plans FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_read ON account_issue_plans FOR SELECT USING(workspace_id=ofe_workspace_id() AND ofe_is_member(workspace_id));
CREATE POLICY workspace_write ON account_issue_plans FOR ALL USING(workspace_id=ofe_workspace_id() AND ofe_can_write(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_can_write(workspace_id));
CREATE TABLE native_actions (
  workspace_id uuid NOT NULL,
  user_id uuid NOT NULL,
  id uuid NOT NULL,
  account_id uuid NOT NULL,
  connector_id uuid NOT NULL,
  kind text NOT NULL CHECK(kind IN ('crm-team-assign','crm-team-unassign','account-plan-note','feedback-issue')),
  body jsonb NOT NULL,
  status text NOT NULL DEFAULT 'ready' CHECK(status IN ('ready','dispatched','completed','unknown','failed')),
  version integer NOT NULL DEFAULT 1,
  dispatch_job_id uuid,
  result jsonb,
  error text,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,user_id,id),
  FOREIGN KEY(workspace_id,account_id) REFERENCES accounts(workspace_id,id) ON DELETE CASCADE,
  FOREIGN KEY(workspace_id,user_id,connector_id) REFERENCES configurations(workspace_id,user_id,id) ON DELETE CASCADE,
  FOREIGN KEY(workspace_id,dispatch_job_id) REFERENCES jobs(workspace_id,id) ON DELETE SET NULL (dispatch_job_id)
);
ALTER TABLE native_actions ENABLE ROW LEVEL SECURITY;
ALTER TABLE native_actions FORCE ROW LEVEL SECURITY;
CREATE POLICY private_owner ON native_actions USING(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_can_write(workspace_id));
