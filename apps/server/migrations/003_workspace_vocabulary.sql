ALTER TABLE workspace_catalog DROP CONSTRAINT workspace_catalog_kind_check;
ALTER TABLE workspace_catalog ADD CONSTRAINT workspace_catalog_kind_check CHECK(kind IN ('period','executive','territory','topic','competitor','partner','status','stage','engagement-type'));
