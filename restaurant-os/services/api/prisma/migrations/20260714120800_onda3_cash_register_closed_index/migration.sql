-- One command only: PostgreSQL forbids CONCURRENTLY in a transaction block.
CREATE INDEX CONCURRENTLY "CashRegister_tenantId_branchId_closedAt_idx"
  ON "CashRegister"("tenantId", "branchId", "closedAt");
