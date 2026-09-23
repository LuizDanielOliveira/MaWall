BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE TABLE "IntegrationProductionGrant" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "connectionId" TEXT NOT NULL,
  "provider" TEXT NOT NULL CHECK ("provider" = 'ifood'),
  "clientId" TEXT NOT NULL,
  "merchantId" TEXT NOT NULL,
  "adapterVersion" INTEGER NOT NULL CHECK ("adapterVersion" > 0),
  "executionRevision" INTEGER NOT NULL CHECK ("executionRevision" > 0),
  "credentialFingerprint" TEXT NOT NULL,
  "applicationApprovalEvidence" TEXT NOT NULL,
  "merchantAuthorizationEvidence" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "grantedBy" TEXT NOT NULL,
  "grantedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "revokedAt" TIMESTAMP(3),
  "revokedBy" TEXT,
  "revocationReason" TEXT,
  CONSTRAINT "IntegrationProductionGrant_expiry_check" CHECK ("expiresAt" > "grantedAt")
);
ALTER TABLE "IntegrationProductionGrant" ADD CONSTRAINT "IntegrationProductionGrant_scope_fkey"
  FOREIGN KEY ("tenantId", "branchId", "connectionId")
  REFERENCES "IntegrationConnection" ("tenantId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
ALTER TABLE "IntegrationProductionGrant" VALIDATE CONSTRAINT "IntegrationProductionGrant_scope_fkey";
CREATE INDEX "IntegrationProductionGrant_tenantId_branchId_connectionId_revokedAt_idx"
  ON "IntegrationProductionGrant" ("tenantId", "branchId", "connectionId", "revokedAt");
CREATE UNIQUE INDEX "IntegrationProductionGrant_current_key"
  ON "IntegrationProductionGrant" ("connectionId") WHERE "revokedAt" IS NULL;

ALTER TABLE "ProviderCommandJournal" ADD COLUMN "executionRevision" INTEGER;
ALTER TABLE "ProviderCommandJournal" ADD CONSTRAINT "ProviderCommandJournal_revision_check"
  CHECK ("executionRevision" IS NULL OR "executionRevision" > 0);

CREATE FUNCTION bind_provider_command_execution_revision() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
DECLARE source_revision INTEGER;
BEGIN
  SELECT "executionRevision" INTO source_revision FROM "IntegrationConnection"
  WHERE "id" = NEW."connectionId" AND "tenantId" = NEW."tenantId" AND "branchId" = NEW."branchId"
  FOR SHARE;
  IF source_revision IS NULL THEN RAISE EXCEPTION 'Provider command source not found'; END IF;
  IF NEW."executionRevision" IS NOT NULL AND NEW."executionRevision" <> source_revision THEN
    RAISE EXCEPTION 'Provider command source revision changed';
  END IF;
  -- NULL remains unproven; only the writer can supply the source revision.
  RETURN NEW;
END;
$$;
CREATE TRIGGER "ProviderCommandJournal_bind_revision"
BEFORE INSERT ON "ProviderCommandJournal"
FOR EACH ROW EXECUTE FUNCTION bind_provider_command_execution_revision();

COMMIT;
