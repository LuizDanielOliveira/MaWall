-- Metadata-only nullable columns. Keep this transaction intentionally short:
-- DeliveryOrder is hot and ALTER TABLE takes ACCESS EXCLUSIVE while it runs.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
ALTER TABLE "DeliveryOrder"
  ADD COLUMN "promisedAt" TIMESTAMP(3),
  ADD COLUMN "promisedDeadlineAt" TIMESTAMP(3);
COMMIT;
