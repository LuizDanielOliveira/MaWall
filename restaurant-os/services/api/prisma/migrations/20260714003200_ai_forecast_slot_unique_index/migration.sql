-- One-purpose migration: PostgreSQL requires this command outside every
-- transaction block. Null slots preserve forecasts that do not opt into the
-- occupancy idempotency contract.
SET lock_timeout = '5s';
SET statement_timeout = '15min';

CREATE UNIQUE INDEX CONCURRENTLY
  "AiForecast_tenantId_branchId_targetType_slotStartsAt_key"
  ON "AiForecast"("tenantId", "branchId", "targetType", "slotStartsAt");
