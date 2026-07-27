-- Exatamente UM comando SQL neste arquivo.
--
-- A partir daqui o BANCO garante que a linha de juncao pertence ao mesmo tenant
-- e filial do produto. Deixa de ser uma promessa do codigo de aplicacao.
ALTER TABLE "ProductModifierGroup"
  ADD CONSTRAINT "ProductModifierGroup_tenantId_branchId_productId_fkey"
  FOREIGN KEY ("tenantId", "branchId", "productId")
  REFERENCES "Product"("tenantId", "branchId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE;
