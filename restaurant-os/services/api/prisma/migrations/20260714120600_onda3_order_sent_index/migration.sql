-- One command only: PostgreSQL forbids CONCURRENTLY in a transaction block.
CREATE INDEX CONCURRENTLY "Order_tenantId_branchId_sentAt_idx"
  ON "Order"("tenantId", "branchId", "sentAt");
