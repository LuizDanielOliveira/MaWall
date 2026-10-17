-- One SQL command: PostgreSQL rejects CONCURRENTLY in an implicit transaction
-- containing multiple statements. Keep KDS writes available during deployment.
CREATE INDEX CONCURRENTLY "KitchenTicket_scope_status_created_idx"
  ON "KitchenTicket"("tenantId", "branchId", "status", "createdAt", "id");
