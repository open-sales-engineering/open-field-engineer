ALTER TABLE source_admission_batches ADD COLUMN parent_job_id uuid;
ALTER TABLE source_admission_batches ADD CONSTRAINT source_admission_daily_parent
  FOREIGN KEY(workspace_id,user_id,parent_job_id) REFERENCES jobs(workspace_id,user_id,id) ON DELETE RESTRICT;
CREATE INDEX source_admission_parent ON source_admission_batches(workspace_id,user_id,parent_job_id);
