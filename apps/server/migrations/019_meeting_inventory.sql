CREATE TABLE meeting_inventories (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  body jsonb NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,user_id,id)
);
CREATE TABLE call_source_links (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  source_key text NOT NULL,
  account_id uuid NOT NULL,
  call_id uuid NOT NULL,
  call_kind text NOT NULL DEFAULT 'engagement' CHECK(call_kind='engagement'),
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,source_key),
  FOREIGN KEY(workspace_id,call_id,call_kind,account_id) REFERENCES entries(workspace_id,id,kind,account_id) ON DELETE CASCADE
);
ALTER TABLE meeting_inventories ENABLE ROW LEVEL SECURITY;
ALTER TABLE meeting_inventories FORCE ROW LEVEL SECURITY;
CREATE POLICY inventory_owner ON meeting_inventories USING(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_can_write(workspace_id));
ALTER TABLE call_source_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE call_source_links FORCE ROW LEVEL SECURITY;
CREATE POLICY sources_read ON call_source_links FOR SELECT USING(workspace_id=ofe_workspace_id() AND ofe_is_member(workspace_id));
CREATE POLICY sources_write ON call_source_links FOR ALL USING(workspace_id=ofe_workspace_id() AND ofe_can_write(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND ofe_can_write(workspace_id));
