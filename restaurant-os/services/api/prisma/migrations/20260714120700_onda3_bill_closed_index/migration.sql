-- One command only: PostgreSQL forbids CONCURRENTLY in a transaction block.
CREATE INDEX CONCURRENTLY "Bill_tenantId_branchId_closedAt_idx"
  ON "Bill"("tenantId", "branchId", "closedAt");
