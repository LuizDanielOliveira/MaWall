-- Exatamente UM comando SQL neste arquivo.
--
-- ESTE e o comando que fecha o buraco. Com a FK composta, ligar um produto do
-- restaurante A a um grupo de modificadores do restaurante B passa a ser
-- impossivel no nivel do banco: as colunas tenantId/branchId da linha de juncao
-- vem do produto (backfill) e precisam casar com as do grupo.
ALTER TABLE "ProductModifierGroup"
  ADD CONSTRAINT "ProductModifierGroup_tenantId_branchId_modifierGroupId_fkey"
  FOREIGN KEY ("tenantId", "branchId", "modifierGroupId")
  REFERENCES "ModifierGroup"("tenantId", "branchId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE;
