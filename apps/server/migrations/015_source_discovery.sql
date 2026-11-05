CREATE TABLE discovery_profiles (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  connector_id uuid NOT NULL,
  account_id uuid,
  body jsonb NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK(version>0),
  PRIMARY KEY(workspace_id,user_id,id),
  FOREIGN KEY(workspace_id,user_id,connector_id) REFERENCES configurations(workspace_id,user_id,id) ON DELETE CASCADE,
  FOREIGN KEY(workspace_id,account_id) REFERENCES accounts(workspace_id,id) ON DELETE CASCADE
);
CREATE TABLE discovery_candidates (
  workspace_id uuid NOT NULL,
  user_id uuid NOT NULL,
  id uuid NOT NULL,
  profile_id uuid NOT NULL,
  source_id text NOT NULL,
  body jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','applied','dismissed')),
  version integer NOT NULL DEFAULT 1 CHECK(version>0),
  target_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,user_id,id),
  UNIQUE(workspace_id,user_id,profile_id,source_id),
  FOREIGN KEY(workspace_id,user_id,profile_id) REFERENCES discovery_profiles(workspace_id,user_id,id) ON DELETE CASCADE
);
DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['discovery_profiles','discovery_candidates'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',name);
    EXECUTE format('CREATE POLICY private_owner ON %I USING(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_can_write(workspace_id))',name);
  END LOOP;
END $$;
ALTER TABLE customer_followups ALTER COLUMN call_id DROP NOT NULL;
ALTER TABLE customer_followups ALTER COLUMN transcript_id DROP NOT NULL;
CREATE UNIQUE INDEX followup_external_source ON customer_followups(workspace_id,source_fingerprint) WHERE transcript_id IS NULL;
