DELETE FROM customer_followups WHERE call_id IS NULL OR transcript_id IS NULL;
DROP INDEX followup_external_source;
ALTER TABLE customer_followups ALTER COLUMN call_id SET NOT NULL;
ALTER TABLE customer_followups ALTER COLUMN transcript_id SET NOT NULL;
DROP TABLE discovery_candidates;
DROP TABLE discovery_profiles;
