-- One SQL command; build without blocking live kitchen/bar ticket writes.
-- Covers the dashboard's bounded delivery-history arm independently of live
-- statuses, so old delivered tickets do not make every refresh more expensive.
CREATE INDEX CONCURRENTLY "KitchenTicket_scope_status_delivered_idx"
  ON "KitchenTicket"("tenantId", "branchId", "status", "deliveredAt");
