ALTER TABLE task_schedules ADD COLUMN pending_request jsonb;
ALTER TABLE calendar_connections ADD COLUMN authorization_generation integer NOT NULL DEFAULT 0;
CREATE FUNCTION ofe_worker_principals() RETURNS TABLE(workspace_id uuid,user_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  SELECT pending.workspace_id,pending.user_id FROM (
    SELECT j.workspace_id,j.user_id,j.created_at AS due_at FROM jobs j
    WHERE j.status='queued' OR (j.status IN ('running','waiting_approval') AND j.lease_expires_at<now())
    UNION ALL
    SELECT s.workspace_id,s.user_id,s.next_run_at AS due_at FROM task_schedules s
    WHERE (s.is_enabled AND s.next_run_at<=now()) OR s.pending_request IS NOT NULL
  ) pending
  JOIN users u ON u.id=pending.user_id AND u.is_active=true
  JOIN memberships m ON m.workspace_id=pending.workspace_id AND m.user_id=pending.user_id
  GROUP BY pending.workspace_id,pending.user_id
  ORDER BY min(pending.due_at),pending.workspace_id,pending.user_id LIMIT 50
$$;
REVOKE ALL ON FUNCTION ofe_worker_principals() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ofe_worker_principals() TO ofe_app;
