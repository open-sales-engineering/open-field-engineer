CREATE TABLE rfi_documents (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  account_id uuid,
  body jsonb NOT NULL,
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,id),
  FOREIGN KEY(workspace_id,account_id) REFERENCES accounts(workspace_id,id) ON DELETE CASCADE
);
CREATE TABLE rfi_questions (
  workspace_id uuid NOT NULL,
  id uuid NOT NULL,
  document_id uuid NOT NULL,
  body jsonb NOT NULL,
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,id),
  FOREIGN KEY(workspace_id,document_id) REFERENCES rfi_documents(workspace_id,id) ON DELETE CASCADE
);
CREATE TABLE rfi_sources (
  workspace_id uuid NOT NULL,
  id uuid NOT NULL,
  document_id uuid NOT NULL,
  body jsonb NOT NULL,
  content_hash text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,id),
  UNIQUE(workspace_id,document_id,content_hash),
  FOREIGN KEY(workspace_id,document_id) REFERENCES rfi_documents(workspace_id,id) ON DELETE CASCADE
);
CREATE TABLE rfi_proposals (
  workspace_id uuid NOT NULL,
  id uuid NOT NULL,
  document_id uuid NOT NULL,
  question_id uuid NOT NULL,
  body jsonb NOT NULL,
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,id),
  FOREIGN KEY(workspace_id,document_id) REFERENCES rfi_documents(workspace_id,id) ON DELETE CASCADE,
  FOREIGN KEY(workspace_id,question_id) REFERENCES rfi_questions(workspace_id,id) ON DELETE CASCADE
);
CREATE TABLE user_customization (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body jsonb NOT NULL,
  version integer NOT NULL DEFAULT 1,
  PRIMARY KEY(workspace_id,user_id)
);
CREATE TABLE memory_entries (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  purpose text NOT NULL CHECK(purpose IN ('work','career')),
  account_id uuid,
  kind text NOT NULL CHECK(kind IN ('fact','preference')),
  source_type text NOT NULL,
  source_id uuid NOT NULL,
  content text NOT NULL,
  source_hash text NOT NULL,
  is_pinned boolean NOT NULL DEFAULT false,
  expires_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,user_id,id),
  UNIQUE(workspace_id,user_id,purpose,source_type,source_id),
  FOREIGN KEY(workspace_id,account_id) REFERENCES accounts(workspace_id,id) ON DELETE CASCADE
);
CREATE INDEX memory_search ON memory_entries USING gin(to_tsvector('simple',content));
CREATE TABLE memory_suppressions (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose text NOT NULL CHECK(purpose IN ('work','career')),
  source_type text NOT NULL,
  source_id uuid NOT NULL,
  source_hash text,
  PRIMARY KEY(workspace_id,user_id,purpose,source_type,source_id)
);
CREATE TABLE field_events (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  body jsonb NOT NULL,
  version integer NOT NULL DEFAULT 1,
  created_by uuid NOT NULL REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,id)
);
DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['rfi_documents','rfi_questions','rfi_sources','rfi_proposals','field_events'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',table_name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',table_name);
    EXECUTE format('CREATE POLICY workspace_read ON %I FOR SELECT USING(workspace_id=ofe_workspace_id() AND ofe_is_member(workspace_id))',table_name);
    EXECUTE format('CREATE POLICY workspace_write ON %I FOR ALL USING(workspace_id=ofe_workspace_id() AND ofe_can_write(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND ofe_can_write(workspace_id))',table_name);
  END LOOP;
  FOREACH table_name IN ARRAY ARRAY['user_customization','memory_entries','memory_suppressions'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',table_name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',table_name);
    EXECUTE format('CREATE POLICY private_owner ON %I USING(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id))',table_name);
  END LOOP;
END $$;
