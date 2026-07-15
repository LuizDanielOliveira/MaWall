-- One command only: PostgreSQL forbids CONCURRENTLY in a transaction block.
CREATE INDEX CONCURRENTLY "DeliveryOrder_tenantId_branchId_deliveredAt_idx"
  ON "DeliveryOrder"("tenantId", "branchId", "deliveredAt");
