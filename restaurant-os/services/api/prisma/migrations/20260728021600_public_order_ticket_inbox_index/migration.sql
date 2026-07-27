-- Exatamente UM comando SQL neste arquivo.
--
-- Consulta da caixa de entrada: pedidos pendentes da filial, mais recentes
-- primeiro.
CREATE INDEX "PublicOrderTicket_tenantId_branchId_status_createdAt_idx"
  ON "PublicOrderTicket"("tenantId", "branchId", "status", "createdAt");
