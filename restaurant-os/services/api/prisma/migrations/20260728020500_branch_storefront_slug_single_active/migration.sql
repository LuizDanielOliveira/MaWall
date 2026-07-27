-- Exatamente UM comando SQL neste arquivo.
--
-- Indice PARCIAL: no maximo um slug ACTIVE por filial. O Prisma nao modela
-- indice parcial, entao ele precisa ser registrado no preflight de schema para
-- o diff nao propor DROP a cada geracao.
CREATE UNIQUE INDEX "BranchStorefrontSlug_active_branch_key"
  ON "BranchStorefrontSlug"("tenantId", "branchId")
  WHERE "status" = 'ACTIVE';
