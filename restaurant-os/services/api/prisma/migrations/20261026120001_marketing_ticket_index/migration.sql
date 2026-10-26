-- PublicOrderTicket is hot. Run outside a transaction so writes continue.
CREATE INDEX CONCURRENTLY "PublicOrderTicket_marketing_created_idx"
  ON "PublicOrderTicket"("tenantId", "branchId", "marketingCampaignId", "createdAt");
