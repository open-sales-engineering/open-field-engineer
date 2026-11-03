CREATE TABLE internal_reminders (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  body jsonb NOT NULL,
  priority text NOT NULL CHECK(priority IN ('urgent','high','medium','low')),
  status text NOT NULL CHECK(status IN ('open','completed','dismissed')),
  position integer NOT NULL,
  source_ref text,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,user_id,id)
);
CREATE UNIQUE INDEX internal_reminder_source ON internal_reminders(workspace_id,user_id,source_ref) WHERE source_ref IS NOT NULL;
CREATE TABLE reminder_tombstones (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source_ref text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,user_id,source_ref)
);
CREATE TABLE task_schedules (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  name text NOT NULL,
  request jsonb NOT NULL,
  interval_minutes integer NOT NULL CHECK(interval_minutes BETWEEN 15 AND 10080),
  is_enabled boolean NOT NULL DEFAULT true,
  next_run_at timestamptz NOT NULL,
  last_job_id uuid,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,user_id,id)
);
ALTER TABLE internal_reminders ENABLE ROW LEVEL SECURITY;
ALTER TABLE internal_reminders FORCE ROW LEVEL SECURITY;
CREATE POLICY reminders_owner ON internal_reminders USING(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id));
ALTER TABLE reminder_tombstones ENABLE ROW LEVEL SECURITY;
ALTER TABLE reminder_tombstones FORCE ROW LEVEL SECURITY;
CREATE POLICY reminder_tombstones_owner ON reminder_tombstones USING(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id));
ALTER TABLE task_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE task_schedules FORCE ROW LEVEL SECURITY;
CREATE POLICY schedules_owner ON task_schedules USING(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id));
CREATE FUNCTION ofe_due_schedule_refs() RETURNS TABLE(workspace_id uuid,user_id uuid,id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  SELECT s.workspace_id,s.user_id,s.id FROM task_schedules s
  JOIN users u ON u.id=s.user_id AND u.is_active=true
  JOIN memberships m ON m.workspace_id=s.workspace_id AND m.user_id=s.user_id
  WHERE s.is_enabled=true AND s.next_run_at<=now()
  ORDER BY s.next_run_at,s.id LIMIT 50
$$;
REVOKE ALL ON FUNCTION ofe_due_schedule_refs() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ofe_due_schedule_refs() TO ofe_app;
