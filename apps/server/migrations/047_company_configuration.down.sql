DROP POLICY catalog_write ON workspace_catalog;
CREATE POLICY catalog_write ON workspace_catalog FOR ALL
  USING(workspace_id=ofe_workspace_id() AND ofe_can_write(workspace_id))
  WITH CHECK(workspace_id=ofe_workspace_id() AND ofe_can_write(workspace_id));
DROP TABLE workspace_company_configurations;
DROP FUNCTION ofe_can_manage_company(uuid);
