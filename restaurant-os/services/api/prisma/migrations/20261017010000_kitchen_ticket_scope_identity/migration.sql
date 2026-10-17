CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "KitchenTicket_tenantId_branchId_id_key"
ON "KitchenTicket" ("tenantId", "branchId", "id");
