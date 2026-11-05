DROP INDEX career_answer_binding;
DELETE FROM memory_entries WHERE source_type IN ('event','chat');
ALTER TABLE memory_entries
  DROP CONSTRAINT memory_source_purpose,
  DROP CONSTRAINT memory_event_source,
  DROP CONSTRAINT memory_chat_source,
  DROP COLUMN event_source_id,
  DROP COLUMN chat_source_id,
  ADD CONSTRAINT memory_source_purpose CHECK(
    source_type='manual' OR
    (purpose='career' AND source_type IN ('career-answer','career-brag')) OR
    (purpose='work' AND source_type IN ('account','engagement','opportunity','task','followup','feedback','rfi-answer'))
  );
ALTER TABLE entries DROP CONSTRAINT entries_private_source_identity;
