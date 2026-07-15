CREATE UNIQUE INDEX CONCURRENTLY "IdempotencyKey_tenant_branch_id_key"
  ON "IdempotencyKey"("tenantId", "branchId", "id");
