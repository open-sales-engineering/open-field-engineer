CREATE TABLE installation_protection (
  singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
  installation_id uuid NOT NULL DEFAULT gen_random_uuid(),
  protected boolean NOT NULL DEFAULT false,
  signer_fingerprint text,
  recovery_review_required boolean NOT NULL DEFAULT false,
  recovery_at timestamptz,
  CHECK((protected AND signer_fingerprint IS NOT NULL AND signer_fingerprint ~ '^[a-f0-9]{64}$') OR (NOT protected AND signer_fingerprint IS NULL))
);
INSERT INTO installation_protection(singleton) VALUES(true);
ALTER TABLE installation_protection ENABLE ROW LEVEL SECURITY;
ALTER TABLE installation_protection FORCE ROW LEVEL SECURITY;
CREATE POLICY installation_public_protection ON installation_protection FOR SELECT USING(true);
REVOKE INSERT,UPDATE,DELETE ON installation_protection FROM ofe_app;
