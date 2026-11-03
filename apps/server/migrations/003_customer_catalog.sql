CREATE TABLE workspace_catalog (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  kind text NOT NULL CHECK(kind IN ('period','executive','territory','topic','competitor','partner')),
  body jsonb NOT NULL,
  version integer NOT NULL DEFAULT 1,
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,id)
);
CREATE INDEX workspace_catalog_kind ON workspace_catalog(workspace_id,kind,updated_at DESC,id);
ALTER TABLE workspace_catalog ENABLE ROW LEVEL SECURITY;
ALTER TABLE workspace_catalog FORCE ROW LEVEL SECURITY;
CREATE POLICY catalog_read ON workspace_catalog FOR SELECT USING(workspace_id=ofe_workspace_id() AND ofe_is_member(workspace_id));
CREATE POLICY catalog_write ON workspace_catalog FOR ALL USING(workspace_id=ofe_workspace_id() AND ofe_can_write(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND ofe_can_write(workspace_id));
