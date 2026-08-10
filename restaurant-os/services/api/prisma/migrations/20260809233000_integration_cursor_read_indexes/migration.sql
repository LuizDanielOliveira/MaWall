-- Stable keyset reads for the Integration Hub. All indexes begin with the
-- server-authoritative scope used by the corresponding query.
CREATE INDEX "Order_scope_created_id_idx"
  ON "Order"("tenantId", "branchId", "createdAt", "id");

CREATE INDEX "Order_scope_origin_created_id_idx"
  ON "Order"("tenantId", "branchId", "origin", "createdAt", "id");

CREATE INDEX "Order_scope_status_created_id_idx"
  ON "Order"("tenantId", "branchId", "status", "createdAt", "id");

CREATE INDEX "IntegrationSyncRun_scope_created_id_idx"
  ON "IntegrationSyncRun"("tenantId", "branchId", "connectionId", "createdAt", "id");

CREATE INDEX "IntegrationReconciliationIssue_scope_created_id_idx"
  ON "IntegrationReconciliationIssue"("tenantId", "branchId", "connectionId", "executionRevision", "createdAt", "id");

CREATE INDEX "IntegrationWebhookReceipt_scope_received_id_idx"
  ON "IntegrationWebhookReceipt"("tenantId", "branchId", "connectionId", "receivedAt", "id");

CREATE INDEX "ProviderCommandJournal_scope_created_id_idx"
  ON "ProviderCommandJournal"("tenantId", "branchId", "connectionId", "createdAt", "id");

CREATE INDEX "WebhookDelivery_scope_endpoint_created_id_idx"
  ON "WebhookDelivery"("tenantId", "branchId", "endpointId", "createdAt", "id");
