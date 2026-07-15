-- Keep this file to exactly one SQL command. PostgreSQL treats a multi-command
-- query string as an implicit transaction block, where CONCURRENTLY is
-- forbidden. DeliveryOrder is a hot table, so the build must remain online.
--
-- On an interrupted/ambiguous build, inspect pg_index.indisvalid. Never add
-- IF NOT EXISTS: an invalid index must fail closed and be dropped concurrently
-- by the operator before the migration is marked rolled back and retried.
CREATE INDEX CONCURRENTLY "DeliveryOrder_tenantId_branchId_promisedDeadlineAt_idx"
  ON "DeliveryOrder"("tenantId", "branchId", "promisedDeadlineAt");
