CREATE UNIQUE INDEX CONCURRENTLY "ExternalPaymentRecord_tenant_branch_idempotency_key"
  ON "ExternalPaymentRecord"("tenantId", "branchId", "idempotencyKeyId");
