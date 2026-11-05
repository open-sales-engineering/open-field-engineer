DROP TABLE release_discovery_suppressions;
ALTER TABLE task_schedules DROP COLUMN run_once;
ALTER TABLE discovery_profiles DROP CONSTRAINT discovery_release_scope;
ALTER TABLE discovery_profiles DROP COLUMN release_id;
ALTER TABLE product_releases DROP COLUMN generated_summary;
ALTER TABLE product_releases DROP COLUMN version;
ALTER TABLE release_sources DROP COLUMN version;
