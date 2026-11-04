CREATE TABLE model_capability_snapshots (
  workspace_id uuid NOT NULL,
  user_id uuid NOT NULL,
  job_id uuid NOT NULL,
  provider_id uuid NOT NULL,
  binding_id text NOT NULL CHECK(binding_id ~ '^[a-f0-9]{64}$'),
  body jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,user_id,job_id),
  FOREIGN KEY(workspace_id,user_id,job_id) REFERENCES jobs(workspace_id,user_id,id) ON DELETE CASCADE
);
CREATE INDEX model_capability_latest ON model_capability_snapshots(workspace_id,user_id,provider_id,created_at DESC,job_id);
ALTER TABLE model_capability_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE model_capability_snapshots FORCE ROW LEVEL SECURITY;
CREATE POLICY private_owner ON model_capability_snapshots
  USING(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id))
  WITH CHECK(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_can_write(workspace_id));
