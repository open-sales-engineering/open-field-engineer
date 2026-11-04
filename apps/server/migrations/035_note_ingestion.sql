CREATE TABLE call_note_scaffolds (
  workspace_id uuid NOT NULL,
  document_id uuid NOT NULL,
  initial_hash text NOT NULL,
  template_hash text NOT NULL,
  created_by uuid NOT NULL REFERENCES users(id),
  PRIMARY KEY(workspace_id,document_id),
  FOREIGN KEY(workspace_id,document_id) REFERENCES workspace_documents(workspace_id,id) ON DELETE CASCADE
);
CREATE TABLE document_processing (
  workspace_id uuid NOT NULL,
  document_id uuid NOT NULL,
  content_hash text NOT NULL,
  workflow text NOT NULL CHECK(workflow IN ('followup-extract','feedback-extract')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,document_id,content_hash,workflow),
  FOREIGN KEY(workspace_id,document_id) REFERENCES workspace_documents(workspace_id,id) ON DELETE CASCADE
);
ALTER TABLE customer_followups ADD COLUMN document_id uuid;
ALTER TABLE customer_followups ADD CONSTRAINT followup_document_source FOREIGN KEY(workspace_id,document_id) REFERENCES workspace_documents(workspace_id,id) ON DELETE CASCADE;
ALTER TABLE customer_followups ADD CONSTRAINT followup_one_evidence_source CHECK(transcript_id IS NULL OR document_id IS NULL);
ALTER TABLE customer_feedback ADD COLUMN document_id uuid;
ALTER TABLE customer_feedback ALTER COLUMN transcript_id DROP NOT NULL;
ALTER TABLE customer_feedback ADD CONSTRAINT feedback_document_source FOREIGN KEY(workspace_id,document_id) REFERENCES workspace_documents(workspace_id,id) ON DELETE CASCADE;
ALTER TABLE customer_feedback ADD CONSTRAINT feedback_one_evidence_source CHECK((transcript_id IS NOT NULL)::integer+(document_id IS NOT NULL)::integer=1);
CREATE UNIQUE INDEX followup_note_source ON customer_followups(workspace_id,document_id,source_fingerprint) WHERE document_id IS NOT NULL;
CREATE UNIQUE INDEX feedback_note_source ON customer_feedback(workspace_id,document_id,source_fingerprint) WHERE document_id IS NOT NULL;
DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['call_note_scaffolds','document_processing'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',name);
    EXECUTE format('CREATE POLICY workspace_scope ON %I USING(workspace_id=ofe_workspace_id() AND ofe_is_member(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND ofe_can_write(workspace_id))',name);
  END LOOP;
END $$;
