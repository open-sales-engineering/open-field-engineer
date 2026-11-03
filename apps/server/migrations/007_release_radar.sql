CREATE TABLE release_sources (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  name text NOT NULL,
  url text NOT NULL,
  format text NOT NULL CHECK(format IN ('json-feed','rss-atom')),
  is_enabled boolean NOT NULL DEFAULT true,
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,id)
);
CREATE TABLE product_releases (
  workspace_id uuid NOT NULL,
  id uuid NOT NULL,
  source_id uuid NOT NULL,
  source_ref text NOT NULL,
  body jsonb NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{"favorite":false,"owner":"","contactUrl":"","notes":""}',
  first_seen timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,id),
  UNIQUE(workspace_id,source_id,source_ref),
  FOREIGN KEY(workspace_id,source_id) REFERENCES release_sources(workspace_id,id) ON DELETE CASCADE
);
ALTER TABLE release_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE release_sources FORCE ROW LEVEL SECURITY;
CREATE POLICY release_sources_read ON release_sources FOR SELECT USING(workspace_id=ofe_workspace_id() AND ofe_is_member(workspace_id));
CREATE POLICY release_sources_write ON release_sources FOR ALL USING(workspace_id=ofe_workspace_id() AND ofe_can_write(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND ofe_can_write(workspace_id));
ALTER TABLE product_releases ENABLE ROW LEVEL SECURITY;
ALTER TABLE product_releases FORCE ROW LEVEL SECURITY;
CREATE POLICY product_releases_read ON product_releases FOR SELECT USING(workspace_id=ofe_workspace_id() AND ofe_is_member(workspace_id));
CREATE POLICY product_releases_write ON product_releases FOR ALL USING(workspace_id=ofe_workspace_id() AND ofe_can_write(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND ofe_can_write(workspace_id));
