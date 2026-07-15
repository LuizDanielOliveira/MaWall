-- One command only: PostgreSQL forbids CONCURRENTLY in a transaction block.
CREATE INDEX CONCURRENTLY "OperationalDeadline_tenantId_branchId_streamType_expectedAt_idx"
  ON "OperationalDeadline"("tenantId", "branchId", "streamType", "expectedAt");
