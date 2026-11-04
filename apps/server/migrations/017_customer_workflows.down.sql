DROP TABLE customer_imports;
DELETE FROM workspace_catalog WHERE kind='status';
UPDATE accounts SET body=body-'customStatusId';
ALTER TABLE workspace_catalog DROP CONSTRAINT workspace_catalog_kind_check;
ALTER TABLE workspace_catalog ADD CONSTRAINT workspace_catalog_kind_check CHECK(kind IN ('period','executive','territory','topic','competitor','partner'));
