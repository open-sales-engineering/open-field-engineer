DROP FUNCTION ofe_worker_principals();
ALTER TABLE calendar_connections DROP COLUMN authorization_generation;
ALTER TABLE task_schedules DROP COLUMN pending_request;
