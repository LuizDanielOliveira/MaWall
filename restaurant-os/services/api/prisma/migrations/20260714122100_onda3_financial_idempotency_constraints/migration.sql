BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '5min';

ALTER TABLE "ExternalPaymentRecord"
  ADD CONSTRAINT "ExternalPaymentRecord_tenantId_branchId_idempotencyKeyId_fkey"
  FOREIGN KEY ("tenantId", "branchId", "idempotencyKeyId")
  REFERENCES "IdempotencyKey"("tenantId", "branchId", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE
  NOT VALID;

ALTER TABLE "IdempotencyKey"
  ADD CONSTRAINT "IdempotencyKey_lease_window_check"
  CHECK (
    "leaseExpiresAt" IS NULL
    OR "leaseExpiresAt" >= "lockedAt"
  ) NOT VALID;

ALTER TABLE "ExternalPaymentRecord"
  VALIDATE CONSTRAINT "ExternalPaymentRecord_tenantId_branchId_idempotencyKeyId_fkey";

ALTER TABLE "IdempotencyKey"
  VALIDATE CONSTRAINT "IdempotencyKey_lease_window_check";

COMMIT;
