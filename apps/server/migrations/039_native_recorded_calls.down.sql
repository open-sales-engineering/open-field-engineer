DELETE FROM call_transcripts WHERE source_type='gong';
ALTER TABLE call_transcripts DROP CONSTRAINT call_transcripts_source_type_check;
ALTER TABLE call_transcripts ADD CONSTRAINT call_transcripts_source_type_check CHECK(source_type IN ('manual','upload','mcp'));
DROP TABLE native_call_evidence;
DROP TABLE gong_scout_attempts;
DROP TABLE gong_sources;
