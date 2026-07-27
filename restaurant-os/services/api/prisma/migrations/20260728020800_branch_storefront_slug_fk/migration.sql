-- Exatamente UM comando SQL neste arquivo.
--
-- FK composta: o slug pertence a uma filial DENTRO de um tenant. Ver a mesma
-- decisao em ProductModifierGroup.
ALTER TABLE "BranchStorefrontSlug"
  ADD CONSTRAINT "BranchStorefrontSlug_tenantId_branchId_fkey"
  FOREIGN KEY ("tenantId", "branchId")
  REFERENCES "Branch"("tenantId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE;
