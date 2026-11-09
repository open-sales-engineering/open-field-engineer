DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM users WHERE password_change_required) THEN
    RAISE EXCEPTION 'Complete initial password changes before removing their access restriction.';
  END IF;
END
$$;
ALTER TABLE users DROP COLUMN password_change_required;
