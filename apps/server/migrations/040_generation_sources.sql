ALTER TABLE discovery_profiles ADD COLUMN incarnation uuid NOT NULL DEFAULT gen_random_uuid();
CREATE TABLE incident_sources (
  workspace_id uuid NOT NULL,
  user_id uuid NOT NULL,
  id uuid NOT NULL,
  incarnation uuid NOT NULL,
  connector_id uuid NOT NULL,
  label text NOT NULL,
  component_ids jsonb NOT NULL,
  terms jsonb NOT NULL,
  config_hash text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  PRIMARY KEY(workspace_id,user_id,id),
  FOREIGN KEY(workspace_id,user_id,connector_id) REFERENCES configurations(workspace_id,user_id,id) ON DELETE CASCADE
);
ALTER TABLE incident_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE incident_sources FORCE ROW LEVEL SECURITY;
CREATE POLICY private_owner ON incident_sources
  USING(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id))
  WITH CHECK(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_can_write(workspace_id));
