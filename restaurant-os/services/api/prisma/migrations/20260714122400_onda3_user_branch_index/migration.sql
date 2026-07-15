CREATE INDEX CONCURRENTLY "User_tenantId_branchId_idx"
  ON "User"("tenantId", "branchId");
