CREATE TABLE career_files (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  path text NOT NULL,
  desired_content text NOT NULL,
  desired_hash text NOT NULL,
  projected_hash text,
  status text NOT NULL CHECK(status IN ('ready','conflict','external','error')),
  version integer NOT NULL DEFAULT 1,
  source_revision bigint NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,user_id,path)
);
CREATE TABLE career_file_versions (
  workspace_id uuid NOT NULL,
  user_id uuid NOT NULL,
  id uuid NOT NULL,
  path text NOT NULL,
  content text NOT NULL,
  content_hash text NOT NULL,
  origin text NOT NULL CHECK(origin IN ('records','external')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,user_id,id),
  UNIQUE(workspace_id,user_id,path,content_hash,origin),
  FOREIGN KEY(workspace_id,user_id,path) REFERENCES career_files(workspace_id,user_id,path) ON DELETE CASCADE
);
DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['career_files','career_file_versions'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',name);
    EXECUTE format('CREATE POLICY private_owner ON %I USING(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id))',name);
  END LOOP;
END $$;
