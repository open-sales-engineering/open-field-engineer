ALTER TABLE entries ADD CONSTRAINT entries_private_source_identity UNIQUE(workspace_id,owner_id,id);
ALTER TABLE memory_entries DROP CONSTRAINT memory_source_purpose;
ALTER TABLE memory_entries
  ADD COLUMN event_source_id uuid GENERATED ALWAYS AS(CASE WHEN source_type='event' THEN source_id END) STORED,
  ADD COLUMN chat_source_id uuid GENERATED ALWAYS AS(CASE WHEN source_type='chat' THEN source_id END) STORED,
  ADD CONSTRAINT memory_event_source FOREIGN KEY(workspace_id,event_source_id) REFERENCES field_events(workspace_id,id) ON DELETE CASCADE,
  ADD CONSTRAINT memory_chat_source FOREIGN KEY(workspace_id,user_id,chat_source_id) REFERENCES entries(workspace_id,owner_id,id) ON DELETE CASCADE,
  ADD CONSTRAINT memory_source_purpose CHECK(
    source_type='manual' OR
    (purpose='career' AND source_type IN ('career-answer','career-brag')) OR
    (purpose='work' AND source_type IN ('account','engagement','opportunity','task','followup','feedback','rfi-answer','event','chat'))
  );
CREATE UNIQUE INDEX career_answer_binding ON career_records(workspace_id,user_id,(body->>'periodId'),(body->>'questionId')) WHERE kind='answer';
