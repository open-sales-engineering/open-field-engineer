CREATE FUNCTION ofe_can_manage_company(target uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  SELECT EXISTS(
    SELECT 1 FROM memberships m JOIN users u ON u.id=m.user_id
    WHERE m.workspace_id=target AND m.user_id=ofe_user_id()
      AND m.role IN ('owner','admin') AND u.is_active
  )
$$;

CREATE TABLE workspace_company_configurations (
  workspace_id uuid PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  body jsonb NOT NULL CHECK(jsonb_typeof(body)='object'),
  version integer NOT NULL DEFAULT 1 CHECK(version>0),
  created_by uuid NOT NULL REFERENCES users(id),
  updated_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE workspace_company_configurations ENABLE ROW LEVEL SECURITY;
ALTER TABLE workspace_company_configurations FORCE ROW LEVEL SECURITY;
CREATE POLICY company_read ON workspace_company_configurations FOR SELECT
  USING(workspace_id=ofe_workspace_id() AND ofe_is_member(workspace_id));
CREATE POLICY company_write ON workspace_company_configurations FOR ALL
  USING(workspace_id=ofe_workspace_id() AND ofe_can_manage_company(workspace_id))
  WITH CHECK(workspace_id=ofe_workspace_id() AND ofe_can_manage_company(workspace_id));

DROP POLICY catalog_write ON workspace_catalog;
CREATE POLICY catalog_write ON workspace_catalog FOR ALL
  USING(workspace_id=ofe_workspace_id() AND ofe_can_write(workspace_id) AND (kind<>'topic' OR ofe_can_manage_company(workspace_id)))
  WITH CHECK(workspace_id=ofe_workspace_id() AND ofe_can_write(workspace_id) AND (kind<>'topic' OR ofe_can_manage_company(workspace_id)));

WITH positions AS (
  SELECT workspace_id,id,(row_number() OVER(PARTITION BY workspace_id ORDER BY created_at,id)-1)::integer AS position
  FROM workspace_catalog WHERE kind='topic'
)
UPDATE workspace_catalog c SET body=c.body||jsonb_build_object('position',p.position,'retired',false)
FROM positions p WHERE c.workspace_id=p.workspace_id AND c.id=p.id;
