DELETE FROM memory_entries m WHERE
  (source_type IN ('engagement','opportunity','task') AND NOT EXISTS(SELECT 1 FROM entries e WHERE e.workspace_id=m.workspace_id AND e.id=m.source_id)) OR
  (source_type IN ('career-answer','career-brag') AND NOT EXISTS(SELECT 1 FROM career_records c WHERE c.workspace_id=m.workspace_id AND c.user_id=m.user_id AND c.id=m.source_id)) OR
  (source_type='rfi-answer' AND NOT EXISTS(SELECT 1 FROM rfi_questions q WHERE q.workspace_id=m.workspace_id AND q.id=m.source_id)) OR
  (source_type='followup' AND NOT EXISTS(SELECT 1 FROM customer_followups f WHERE f.workspace_id=m.workspace_id AND f.id=m.source_id)) OR
  (source_type='feedback' AND NOT EXISTS(SELECT 1 FROM customer_feedback f WHERE f.workspace_id=m.workspace_id AND f.id=m.source_id));
ALTER TABLE memory_entries
  ADD COLUMN entry_source_id uuid GENERATED ALWAYS AS(CASE WHEN source_type IN ('engagement','opportunity','task') THEN source_id END) STORED,
  ADD COLUMN career_source_id uuid GENERATED ALWAYS AS(CASE WHEN source_type IN ('career-answer','career-brag') THEN source_id END) STORED,
  ADD COLUMN rfi_source_id uuid GENERATED ALWAYS AS(CASE WHEN source_type='rfi-answer' THEN source_id END) STORED,
  ADD COLUMN followup_source_id uuid GENERATED ALWAYS AS(CASE WHEN source_type='followup' THEN source_id END) STORED,
  ADD COLUMN feedback_source_id uuid GENERATED ALWAYS AS(CASE WHEN source_type='feedback' THEN source_id END) STORED,
  ADD CONSTRAINT memory_entry_source FOREIGN KEY(workspace_id,entry_source_id) REFERENCES entries(workspace_id,id) ON DELETE CASCADE,
  ADD CONSTRAINT memory_career_source FOREIGN KEY(workspace_id,user_id,career_source_id) REFERENCES career_records(workspace_id,user_id,id) ON DELETE CASCADE,
  ADD CONSTRAINT memory_rfi_source FOREIGN KEY(workspace_id,rfi_source_id) REFERENCES rfi_questions(workspace_id,id) ON DELETE CASCADE,
  ADD CONSTRAINT memory_followup_source FOREIGN KEY(workspace_id,followup_source_id) REFERENCES customer_followups(workspace_id,id) ON DELETE CASCADE,
  ADD CONSTRAINT memory_feedback_source FOREIGN KEY(workspace_id,feedback_source_id) REFERENCES customer_feedback(workspace_id,id) ON DELETE CASCADE,
  ADD CONSTRAINT memory_source_purpose CHECK(
    source_type='manual' OR
    (purpose='career' AND source_type IN ('career-answer','career-brag')) OR
    (purpose='work' AND source_type IN ('account','engagement','opportunity','task','followup','feedback','rfi-answer'))
  );
CREATE INDEX memory_expiration ON memory_entries(expires_at) WHERE NOT is_pinned AND expires_at IS NOT NULL;
CREATE FUNCTION ofe_expire_memory() RETURNS bigint
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  WITH expired AS MATERIALIZED(
    SELECT workspace_id,user_id,id,purpose,source_type,source_id,source_hash FROM memory_entries
    WHERE NOT is_pinned AND expires_at<=now() ORDER BY expires_at,id LIMIT 500 FOR UPDATE SKIP LOCKED
  ), suppressed AS(
    INSERT INTO memory_suppressions(workspace_id,user_id,purpose,source_type,source_id,source_hash)
    SELECT workspace_id,user_id,purpose,source_type,source_id,source_hash FROM expired
    ON CONFLICT(workspace_id,user_id,purpose,source_type,source_id) DO UPDATE SET source_hash=excluded.source_hash
    WHERE memory_suppressions.source_hash IS NOT NULL RETURNING source_id
  ), removed AS(
    DELETE FROM memory_entries m USING expired e
    WHERE m.workspace_id=e.workspace_id AND m.user_id=e.user_id AND m.id=e.id RETURNING m.id
  ) SELECT count(*) FROM removed
$$;
REVOKE ALL ON FUNCTION ofe_expire_memory() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ofe_expire_memory() TO ofe_app;
