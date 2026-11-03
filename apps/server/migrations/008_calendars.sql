CREATE TABLE calendar_connections (
  workspace_id uuid NOT NULL,
  user_id uuid NOT NULL,
  id uuid NOT NULL,
  provider text NOT NULL CHECK(provider IN ('google','outlook')),
  label text NOT NULL,
  is_connected boolean NOT NULL DEFAULT false,
  write_enabled boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,user_id,id),
  FOREIGN KEY(workspace_id,user_id,id) REFERENCES configurations(workspace_id,user_id,id) ON DELETE CASCADE
);
CREATE TABLE calendar_events (
  workspace_id uuid NOT NULL,
  user_id uuid NOT NULL,
  id uuid NOT NULL,
  connection_id uuid NOT NULL,
  source_id text NOT NULL,
  body jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,user_id,id),
  UNIQUE(workspace_id,user_id,connection_id,source_id),
  FOREIGN KEY(workspace_id,user_id,connection_id) REFERENCES calendar_connections(workspace_id,user_id,id) ON DELETE CASCADE
);
CREATE TABLE calendar_actions (
  workspace_id uuid NOT NULL,
  user_id uuid NOT NULL,
  id uuid NOT NULL,
  connection_id uuid NOT NULL,
  status text NOT NULL CHECK(status IN ('preview','dispatched','completed','unknown','failed','cancelled')),
  body jsonb NOT NULL,
  provider_event_id text,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id,user_id,id),
  FOREIGN KEY(workspace_id,user_id,connection_id) REFERENCES calendar_connections(workspace_id,user_id,id) ON DELETE CASCADE
);
ALTER TABLE calendar_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE calendar_connections FORCE ROW LEVEL SECURITY;
CREATE POLICY calendar_connections_owner ON calendar_connections USING(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id));
ALTER TABLE calendar_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE calendar_events FORCE ROW LEVEL SECURITY;
CREATE POLICY calendar_events_owner ON calendar_events USING(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id));
ALTER TABLE calendar_actions ENABLE ROW LEVEL SECURITY;
ALTER TABLE calendar_actions FORCE ROW LEVEL SECURITY;
CREATE POLICY calendar_actions_owner ON calendar_actions USING(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id)) WITH CHECK(workspace_id=ofe_workspace_id() AND user_id=ofe_user_id() AND ofe_is_member(workspace_id));
