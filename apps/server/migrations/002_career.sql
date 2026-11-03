CREATE TABLE career_records (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  kind text NOT NULL CHECK(kind IN ('period','question','source','answer','proposal','brag','goal','contribution','weekly')),
  body jsonb NOT NULL,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,user_id,id)
);
CREATE INDEX career_records_owner ON career_records(workspace_id,user_id,kind,updated_at DESC,id);
CREATE UNIQUE INDEX career_answers_scope ON career_records(workspace_id,user_id,(body->>'periodId'),(body->>'questionId')) WHERE kind='answer';
CREATE UNIQUE INDEX career_brag_source ON career_records(workspace_id,user_id,(body->>'sourceType'),(body->>'sourceId')) WHERE kind='brag';
CREATE UNIQUE INDEX career_weekly_period ON career_records(workspace_id,user_id,(body->>'weekOf')) WHERE kind='weekly';
CREATE TABLE career_tombstones (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source_type text NOT NULL,
  source_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,user_id,source_type,source_id)
);
ALTER TABLE career_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE career_records FORCE ROW LEVEL SECURITY;
CREATE POLICY career_owner ON career_records USING(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id));
ALTER TABLE career_tombstones ENABLE ROW LEVEL SECURITY;
ALTER TABLE career_tombstones FORCE ROW LEVEL SECURITY;
CREATE POLICY career_tombstones_owner ON career_tombstones USING(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id));
