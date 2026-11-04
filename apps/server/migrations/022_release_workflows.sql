ALTER TABLE release_sources ADD COLUMN version integer NOT NULL DEFAULT 1;
ALTER TABLE product_releases ADD COLUMN version integer NOT NULL DEFAULT 1;
ALTER TABLE product_releases ADD COLUMN generated_summary jsonb;
ALTER TABLE task_schedules ADD COLUMN run_once boolean NOT NULL DEFAULT false;
ALTER TABLE discovery_profiles ADD COLUMN release_id uuid;
UPDATE discovery_profiles p SET release_id=r.id FROM product_releases r WHERE r.workspace_id=p.workspace_id AND p.body->>'releaseId'=r.id::text;
ALTER TABLE discovery_profiles ADD CONSTRAINT discovery_release_scope FOREIGN KEY(workspace_id,release_id) REFERENCES product_releases(workspace_id,id) ON DELETE CASCADE;
CREATE TABLE release_discovery_suppressions (
  workspace_id uuid NOT NULL,
  source_id uuid NOT NULL,
  source_ref text NOT NULL,
  PRIMARY KEY(workspace_id,source_id,source_ref),
  FOREIGN KEY(workspace_id,source_id) REFERENCES release_sources(workspace_id,id) ON DELETE CASCADE
);
ALTER TABLE release_discovery_suppressions ENABLE ROW LEVEL SECURITY;
ALTER TABLE release_discovery_suppressions FORCE ROW LEVEL SECURITY;
CREATE POLICY suppressions_read ON release_discovery_suppressions FOR SELECT USING(workspace_id=ofe_workspace_id() AND ofe_is_member(workspace_id));
CREATE POLICY suppressions_write ON release_discovery_suppressions FOR ALL USING(workspace_id=ofe_workspace_id() AND ofe_can_write(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND ofe_can_write(workspace_id));
