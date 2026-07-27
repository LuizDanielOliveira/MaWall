-- Exatamente UM comando SQL neste arquivo.
--
-- Idempotencia do duplo-toque. Deliberadamente FORA do IdempotencyService:
-- aquele conta chaves ambiguas por tenant sem separar origem anonima da origem
-- do operador, e ao atingir o teto TODO comando idempotente do tenant passa a
-- receber 429, inclusive fluxo de pagamento. Aqui a colisao devolve a linha que
-- ja existe: sem lock, sem cota, sem coleta patologica.
CREATE UNIQUE INDEX "PublicOrderTicket_tenantId_branchId_clientRequestId_key"
  ON "PublicOrderTicket"("tenantId", "branchId", "clientRequestId");
