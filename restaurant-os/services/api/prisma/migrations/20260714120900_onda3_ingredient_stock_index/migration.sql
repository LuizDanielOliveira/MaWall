-- One command only: PostgreSQL forbids CONCURRENTLY in a transaction block.
CREATE INDEX CONCURRENTLY "Ingredient_tenantId_branchId_isActive_currentStock_idx"
  ON "Ingredient"("tenantId", "branchId", "isActive", "currentStock");
