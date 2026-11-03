-- Uma categoria pode estar em varias marcas: o mesmo produto, sem cadastro duplicado.
-- Categoria sem nenhuma linha aqui continua sendo so da loja da filial.
CREATE TABLE "CategoryBrand" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "categoryId" TEXT NOT NULL,
    "brandId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CategoryBrand_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CategoryBrand_categoryId_brandId_key" ON "CategoryBrand"("categoryId", "brandId");
CREATE INDEX "CategoryBrand_tenantId_branchId_brandId_idx" ON "CategoryBrand"("tenantId", "branchId", "brandId");

ALTER TABLE "CategoryBrand" ADD CONSTRAINT "CategoryBrand_tenantId_branchId_categoryId_fkey" FOREIGN KEY ("tenantId", "branchId", "categoryId") REFERENCES "Category"("tenantId", "branchId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CategoryBrand" ADD CONSTRAINT "CategoryBrand_tenantId_branchId_brandId_fkey" FOREIGN KEY ("tenantId", "branchId", "brandId") REFERENCES "Brand"("tenantId", "branchId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
