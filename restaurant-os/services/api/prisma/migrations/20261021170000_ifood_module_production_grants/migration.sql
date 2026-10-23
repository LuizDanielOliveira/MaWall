-- Historical grants authorize Orders/Events only. No management grant is
-- created or inferred by this migration; each module needs explicit evidence.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

ALTER TABLE "IntegrationProductionGrant"
  ADD COLUMN "module" TEXT NOT NULL DEFAULT 'ORDERS';
ALTER TABLE "IntegrationProductionGrant"
  ADD CONSTRAINT "IntegrationProductionGrant_module_check"
  CHECK ("module" IN ('ORDERS', 'MERCHANT', 'REVIEW', 'CATALOG'));
CREATE INDEX "IntegrationProductionGrant_scope_module_idx"
  ON "IntegrationProductionGrant" ("tenantId", "branchId", "connectionId", "module", "revokedAt");

-- Keep one unrevoked grant per connection AND module. The old single-module
-- index prevented a management grant from coexisting with Orders. Replacing
-- it inside this transaction keeps the uniqueness invariant uninterrupted.
DROP INDEX "IntegrationProductionGrant_current_key";
CREATE UNIQUE INDEX "IntegrationProductionGrant_current_key"
  ON "IntegrationProductionGrant" ("connectionId", "module")
  WHERE "revokedAt" IS NULL;

COMMIT;
