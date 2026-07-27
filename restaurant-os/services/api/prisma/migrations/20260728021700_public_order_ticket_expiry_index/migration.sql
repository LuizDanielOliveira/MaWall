-- Exatamente UM comando SQL neste arquivo.
CREATE INDEX "PublicOrderTicket_tenantId_branchId_expiresAt_idx"
  ON "PublicOrderTicket"("tenantId", "branchId", "expiresAt");
