ALTER TABLE task_schedules ADD COLUMN order_position integer NOT NULL DEFAULT 0;
WITH ranked AS (
  SELECT workspace_id,user_id,id,row_number() OVER(PARTITION BY workspace_id,user_id ORDER BY created_at,id)::integer AS position FROM task_schedules
)
UPDATE task_schedules s SET order_position=r.position FROM ranked r WHERE s.workspace_id=r.workspace_id AND s.user_id=r.user_id AND s.id=r.id;
