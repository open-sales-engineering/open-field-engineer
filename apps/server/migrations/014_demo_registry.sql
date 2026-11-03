ALTER TABLE entries ADD CONSTRAINT entries_demo_call_identity UNIQUE(workspace_id,id,kind,account_id);
CREATE TABLE demo_records (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  account_id uuid NOT NULL,
  call_id uuid NOT NULL,
  call_kind text NOT NULL DEFAULT 'engagement' CHECK(call_kind='engagement'),
  name text NOT NULL,
  environment text NOT NULL DEFAULT '',
  status text NOT NULL CHECK(status IN ('draft','ready','archived')),
  url text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',
  version integer NOT NULL DEFAULT 1 CHECK(version>0),
  create_input jsonb NOT NULL,
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,id),
  FOREIGN KEY(workspace_id,account_id) REFERENCES accounts(workspace_id,id) ON DELETE CASCADE,
  FOREIGN KEY(workspace_id,call_id,call_kind,account_id) REFERENCES entries(workspace_id,id,kind,account_id)
);
CREATE INDEX demo_records_customer ON demo_records(workspace_id,account_id,updated_at DESC,id);
CREATE INDEX demo_records_call ON demo_records(workspace_id,call_id);
ALTER TABLE demo_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE demo_records FORCE ROW LEVEL SECURITY;
CREATE POLICY demos_read ON demo_records FOR SELECT USING(workspace_id=ofe_workspace_id() AND ofe_is_member(workspace_id));
CREATE POLICY demos_write ON demo_records FOR ALL USING(workspace_id=ofe_workspace_id() AND ofe_can_write(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND ofe_can_write(workspace_id));
