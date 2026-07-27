-- Exatamente UM comando SQL neste arquivo.
ALTER TABLE "PublicOrderTicket"
  ADD CONSTRAINT "PublicOrderTicket_tenantId_branchId_fkey"
  FOREIGN KEY ("tenantId", "branchId")
  REFERENCES "Branch"("tenantId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE;
