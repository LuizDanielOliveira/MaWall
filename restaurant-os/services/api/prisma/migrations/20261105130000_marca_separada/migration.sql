-- Separar uma marca: cardapio e estoque proprios. Tudo nasce nulo: nenhuma marca
-- se separa sozinha, e todo insumo existente continua sendo da operacao.
ALTER TABLE "Brand" ADD COLUMN "ownMenuAt" TIMESTAMP(3);
ALTER TABLE "Brand" ADD COLUMN "ownStockAt" TIMESTAMP(3);
ALTER TABLE "Ingredient" ADD COLUMN "brandId" TEXT;
CREATE INDEX "Ingredient_tenantId_branchId_brandId_idx" ON "Ingredient"("tenantId", "branchId", "brandId");
ALTER TABLE "Ingredient" ADD CONSTRAINT "Ingredient_tenantId_branchId_brandId_fkey"
  FOREIGN KEY ("tenantId", "branchId", "brandId") REFERENCES "Brand"("tenantId", "branchId", "id")
  ON DELETE NO ACTION ON UPDATE CASCADE;
-- A copia sabe de onde veio: cupom da filial, clube e destaque aceitam a copia
-- pelo original. Sem chave estrangeira: o original pode sair e a copia fica.
ALTER TABLE "Category" ADD COLUMN "sourceCategoryId" TEXT;
ALTER TABLE "Product" ADD COLUMN "sourceProductId" TEXT;
CREATE INDEX "Category_tenantId_branchId_sourceCategoryId_idx" ON "Category"("tenantId", "branchId", "sourceCategoryId");
CREATE INDEX "Product_tenantId_branchId_sourceProductId_idx" ON "Product"("tenantId", "branchId", "sourceProductId");
