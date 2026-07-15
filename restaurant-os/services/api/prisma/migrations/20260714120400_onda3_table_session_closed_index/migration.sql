-- One command only: PostgreSQL forbids CONCURRENTLY in a transaction block.
CREATE INDEX CONCURRENTLY "TableSession_tenantId_branchId_closedAt_idx"
  ON "TableSession"("tenantId", "branchId", "closedAt");
