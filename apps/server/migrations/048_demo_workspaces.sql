ALTER TABLE workspaces
  ADD COLUMN demo_owner_id uuid UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  ADD COLUMN demo_dataset_version integer,
  ADD COLUMN demo_generation integer,
  ADD COLUMN demo_seeded_at timestamptz,
  ADD CONSTRAINT demo_workspace_identity CHECK (
    (demo_owner_id IS NULL AND demo_dataset_version IS NULL AND demo_generation IS NULL AND demo_seeded_at IS NULL)
    OR
    (demo_owner_id IS NOT NULL AND demo_dataset_version IS NOT NULL AND demo_dataset_version > 0
      AND demo_generation IS NOT NULL AND demo_generation > 0 AND demo_seeded_at IS NOT NULL)
  );

CREATE FUNCTION ofe_demo_membership_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE demo_owner uuid;
BEGIN
  SELECT demo_owner_id INTO demo_owner FROM workspaces WHERE id=NEW.workspace_id;
  IF demo_owner IS NOT NULL AND (NEW.user_id<>demo_owner OR NEW.role<>'owner') THEN
    RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='Demo workspaces are private to their owner.';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER demo_membership_guard BEFORE INSERT OR UPDATE ON memberships
  FOR EACH ROW EXECUTE FUNCTION ofe_demo_membership_guard();

CREATE FUNCTION ofe_demo_execution_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
BEGIN
  IF EXISTS(SELECT 1 FROM workspaces WHERE id=NEW.workspace_id AND demo_owner_id IS NOT NULL) THEN
    IF TG_TABLE_NAME='jobs' THEN
      IF NEW.status IN ('queued','running','waiting_approval') THEN
        RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='Demo workspaces cannot execute jobs.';
      END IF;
    ELSIF NEW.is_enabled OR NEW.pending_request IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='Demo workspace schedules must remain paused.';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER demo_job_guard BEFORE INSERT OR UPDATE ON jobs
  FOR EACH ROW EXECUTE FUNCTION ofe_demo_execution_guard();
CREATE TRIGGER demo_schedule_guard BEFORE INSERT OR UPDATE ON task_schedules
  FOR EACH ROW EXECUTE FUNCTION ofe_demo_execution_guard();
