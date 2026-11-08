DELETE FROM workspaces WHERE demo_owner_id IS NOT NULL;
DROP TRIGGER demo_job_guard ON jobs;
DROP TRIGGER demo_schedule_guard ON task_schedules;
DROP FUNCTION ofe_demo_execution_guard();
DROP TRIGGER demo_membership_guard ON memberships;
DROP FUNCTION ofe_demo_membership_guard();
ALTER TABLE workspaces
  DROP CONSTRAINT demo_workspace_identity,
  DROP COLUMN demo_owner_id,
  DROP COLUMN demo_dataset_version,
  DROP COLUMN demo_generation,
  DROP COLUMN demo_seeded_at;
