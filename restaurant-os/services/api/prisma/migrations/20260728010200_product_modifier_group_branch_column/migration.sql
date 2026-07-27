-- Exatamente UM comando SQL neste arquivo.
--
-- Par de "tenantId": o isolamento deste sistema e por tenant E filial. Grupo de
-- modificadores e branchRequired no contrato, entao a FK composta precisa das
-- duas colunas para ser um vinculo de verdade.
ALTER TABLE "ProductModifierGroup" ADD COLUMN "branchId" TEXT;
