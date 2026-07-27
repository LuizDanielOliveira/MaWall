-- Exatamente UM comando SQL neste arquivo.
--
-- Depois do backfill. Uma linha orfa (productId apontando para produto
-- inexistente) faz este comando falhar -- e falhar aqui e o resultado certo:
-- significa que o banco ja estava inconsistente.
ALTER TABLE "ProductModifierGroup" ALTER COLUMN "tenantId" SET NOT NULL;
