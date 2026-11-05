CREATE TABLE native_github_sources (
  workspace_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES users(id),
  id uuid NOT NULL,
  connector_id uuid NOT NULL,
  repository text NOT NULL,
  target text NOT NULL,
  config_hash text NOT NULL,
  credential_hash text NOT NULL,
  settings jsonb NOT NULL,
  actor jsonb,
  checked_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  PRIMARY KEY(workspace_id,user_id,id),
  UNIQUE(workspace_id,user_id,connector_id),
  FOREIGN KEY(workspace_id,user_id,connector_id) REFERENCES configurations(workspace_id,user_id,id) ON DELETE CASCADE
);
CREATE TABLE native_github_work (
  workspace_id uuid NOT NULL,
  user_id uuid NOT NULL,
  id uuid NOT NULL,
  source_id uuid NOT NULL,
  number integer NOT NULL CHECK(number>0),
  body jsonb NOT NULL,
  is_ignored boolean NOT NULL DEFAULT false,
  snoozed_until timestamptz,
  version integer NOT NULL DEFAULT 1,
  PRIMARY KEY(workspace_id,user_id,id),
  UNIQUE(workspace_id,user_id,source_id,number),
  FOREIGN KEY(workspace_id,user_id,source_id) REFERENCES native_github_sources(workspace_id,user_id,id) ON DELETE CASCADE
);
CREATE TABLE native_feedback_checks (
  workspace_id uuid NOT NULL,
  user_id uuid NOT NULL,
  id uuid NOT NULL,
  source_id uuid NOT NULL,
  feedback_id uuid NOT NULL,
  body jsonb NOT NULL,
  evidence_hash text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','ignored','applied')),
  version integer NOT NULL DEFAULT 1,
  PRIMARY KEY(workspace_id,user_id,id),
  UNIQUE(workspace_id,user_id,source_id,feedback_id),
  FOREIGN KEY(workspace_id,user_id,source_id) REFERENCES native_github_sources(workspace_id,user_id,id) ON DELETE CASCADE,
  FOREIGN KEY(workspace_id,feedback_id) REFERENCES customer_feedback(workspace_id,id) ON DELETE CASCADE
);
DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['native_github_sources','native_github_work','native_feedback_checks'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',name);
    EXECUTE format('CREATE POLICY owner_scope ON %I USING(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_can_write(workspace_id))',name);
  END LOOP;
END $$;
