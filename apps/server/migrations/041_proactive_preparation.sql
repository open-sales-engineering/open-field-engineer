ALTER TABLE jobs ADD CONSTRAINT jobs_owner_identity UNIQUE(workspace_id,user_id,id);
CREATE TABLE preparation_policies (
  workspace_id uuid NOT NULL,
  user_id uuid NOT NULL,
  id uuid NOT NULL,
  incarnation uuid NOT NULL,
  account_id uuid NOT NULL,
  provider_id uuid NOT NULL,
  label text NOT NULL,
  body jsonb NOT NULL,
  version integer NOT NULL DEFAULT 1,
  PRIMARY KEY(workspace_id,user_id,id),
  FOREIGN KEY(workspace_id,account_id) REFERENCES accounts(workspace_id,id) ON DELETE CASCADE,
  FOREIGN KEY(workspace_id,user_id,provider_id) REFERENCES configurations(workspace_id,user_id,id) ON DELETE CASCADE
);
CREATE TABLE preparation_admissions (
  workspace_id uuid NOT NULL,
  user_id uuid NOT NULL,
  id uuid NOT NULL,
  policy_id uuid NOT NULL,
  policy_version integer NOT NULL,
  call_id uuid NOT NULL,
  source_key text NOT NULL,
  request jsonb NOT NULL,
  proof jsonb NOT NULL,
  schedule_id uuid,
  job_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,user_id,id),
  UNIQUE(workspace_id,user_id,policy_id,policy_version,source_key),
  FOREIGN KEY(workspace_id,user_id,policy_id) REFERENCES preparation_policies(workspace_id,user_id,id) ON DELETE CASCADE,
  FOREIGN KEY(workspace_id,call_id) REFERENCES entries(workspace_id,id) ON DELETE CASCADE,
  FOREIGN KEY(workspace_id,user_id,schedule_id) REFERENCES task_schedules(workspace_id,user_id,id) ON DELETE SET NULL(schedule_id),
  FOREIGN KEY(workspace_id,user_id,job_id) REFERENCES jobs(workspace_id,user_id,id) ON DELETE SET NULL(job_id) DEFERRABLE INITIALLY DEFERRED
);
DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['preparation_policies','preparation_admissions'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',name);
    EXECUTE format('CREATE POLICY private_owner ON %I USING(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_can_write(workspace_id))',name);
  END LOOP;
END $$;
