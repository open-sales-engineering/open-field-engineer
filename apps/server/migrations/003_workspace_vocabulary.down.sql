DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM workspace_catalog WHERE kind IN ('stage','engagement-type')) THEN
    RAISE EXCEPTION 'Remove workspace-defined stages and engagement types before dropping their catalog kinds.';
  END IF;
END
$$;
ALTER TABLE workspace_catalog DROP CONSTRAINT workspace_catalog_kind_check;
ALTER TABLE workspace_catalog ADD CONSTRAINT workspace_catalog_kind_check CHECK(kind IN ('period','executive','territory','topic','competitor','partner','status'));
