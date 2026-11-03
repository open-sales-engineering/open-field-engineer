CREATE TABLE call_transcripts (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  call_id uuid NOT NULL,
  account_id uuid NOT NULL,
  content text NOT NULL,
  content_hash text NOT NULL,
  source_type text NOT NULL CHECK(source_type IN ('manual','upload','mcp')),
  source_ref text,
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,id),
  UNIQUE(workspace_id,call_id,content_hash),
  FOREIGN KEY(workspace_id,call_id) REFERENCES entries(workspace_id,id) ON DELETE CASCADE,
  FOREIGN KEY(workspace_id,account_id) REFERENCES accounts(workspace_id,id) ON DELETE CASCADE
);
CREATE TABLE workspace_documents (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  account_id uuid,
  title text NOT NULL,
  path text NOT NULL,
  kind text NOT NULL CHECK(kind IN ('knowledge','call-notes','call-prep','report')),
  content text NOT NULL,
  content_hash text NOT NULL,
  previous_disk_hash text,
  projection text NOT NULL DEFAULT 'pending' CHECK(projection IN ('pending','ready','error','conflict')),
  version integer NOT NULL DEFAULT 1,
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,id),
  UNIQUE(workspace_id,path),
  FOREIGN KEY(workspace_id,account_id) REFERENCES accounts(workspace_id,id) ON DELETE CASCADE
);
CREATE TABLE customer_followups (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  account_id uuid NOT NULL,
  call_id uuid NOT NULL,
  transcript_id uuid NOT NULL,
  body jsonb NOT NULL,
  source_quote text NOT NULL,
  source_fingerprint text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,id),
  UNIQUE(workspace_id,transcript_id,source_fingerprint),
  FOREIGN KEY(workspace_id,account_id) REFERENCES accounts(workspace_id,id) ON DELETE CASCADE,
  FOREIGN KEY(workspace_id,call_id) REFERENCES entries(workspace_id,id) ON DELETE CASCADE,
  FOREIGN KEY(workspace_id,transcript_id) REFERENCES call_transcripts(workspace_id,id) ON DELETE CASCADE
);
CREATE TABLE customer_feedback (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  account_id uuid NOT NULL,
  call_id uuid NOT NULL,
  transcript_id uuid NOT NULL,
  body jsonb NOT NULL,
  source_quote text NOT NULL,
  source_fingerprint text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,id),
  UNIQUE(workspace_id,transcript_id,source_fingerprint),
  FOREIGN KEY(workspace_id,account_id) REFERENCES accounts(workspace_id,id) ON DELETE CASCADE,
  FOREIGN KEY(workspace_id,call_id) REFERENCES entries(workspace_id,id) ON DELETE CASCADE,
  FOREIGN KEY(workspace_id,transcript_id) REFERENCES call_transcripts(workspace_id,id) ON DELETE CASCADE
);
CREATE TABLE transcript_processing (
  workspace_id uuid NOT NULL,
  transcript_id uuid NOT NULL,
  workflow text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,transcript_id,workflow),
  FOREIGN KEY(workspace_id,transcript_id) REFERENCES call_transcripts(workspace_id,id) ON DELETE CASCADE
);
ALTER TABLE call_transcripts ENABLE ROW LEVEL SECURITY;
ALTER TABLE call_transcripts FORCE ROW LEVEL SECURITY;
CREATE POLICY transcripts_read ON call_transcripts FOR SELECT USING(workspace_id=ofe_workspace_id() AND ofe_is_member(workspace_id));
CREATE POLICY transcripts_write ON call_transcripts FOR ALL USING(workspace_id=ofe_workspace_id() AND ofe_can_write(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND ofe_can_write(workspace_id));
ALTER TABLE workspace_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE workspace_documents FORCE ROW LEVEL SECURITY;
CREATE POLICY documents_read ON workspace_documents FOR SELECT USING(workspace_id=ofe_workspace_id() AND ofe_is_member(workspace_id));
CREATE POLICY documents_write ON workspace_documents FOR ALL USING(workspace_id=ofe_workspace_id() AND ofe_can_write(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND ofe_can_write(workspace_id));
ALTER TABLE customer_followups ENABLE ROW LEVEL SECURITY;
ALTER TABLE customer_followups FORCE ROW LEVEL SECURITY;
CREATE POLICY followups_read ON customer_followups FOR SELECT USING(workspace_id=ofe_workspace_id() AND ofe_is_member(workspace_id));
CREATE POLICY followups_write ON customer_followups FOR ALL USING(workspace_id=ofe_workspace_id() AND ofe_can_write(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND ofe_can_write(workspace_id));
ALTER TABLE customer_feedback ENABLE ROW LEVEL SECURITY;
ALTER TABLE customer_feedback FORCE ROW LEVEL SECURITY;
CREATE POLICY feedback_read ON customer_feedback FOR SELECT USING(workspace_id=ofe_workspace_id() AND ofe_is_member(workspace_id));
CREATE POLICY feedback_write ON customer_feedback FOR ALL USING(workspace_id=ofe_workspace_id() AND ofe_can_write(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND ofe_can_write(workspace_id));
ALTER TABLE transcript_processing ENABLE ROW LEVEL SECURITY;
ALTER TABLE transcript_processing FORCE ROW LEVEL SECURITY;
CREATE POLICY processing_read ON transcript_processing FOR SELECT USING(workspace_id=ofe_workspace_id() AND ofe_is_member(workspace_id));
CREATE POLICY processing_write ON transcript_processing FOR ALL USING(workspace_id=ofe_workspace_id() AND ofe_can_write(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND ofe_can_write(workspace_id));
