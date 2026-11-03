-- Uma filial, varias marcas: nada muda para quem nao cadastrar marca.
CREATE TABLE "Brand" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "logoUrl" TEXT,
    "coverUrl" TEXT,
    "description" TEXT,
    "accentColor" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Brand_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Brand_tenantId_branchId_id_key" ON "Brand"("tenantId", "branchId", "id");
CREATE UNIQUE INDEX "Brand_tenantId_branchId_name_key" ON "Brand"("tenantId", "branchId", "name");
CREATE INDEX "Brand_tenantId_branchId_idx" ON "Brand"("tenantId", "branchId");

ALTER TABLE "Brand" ADD CONSTRAINT "Brand_tenantId_branchId_fkey" FOREIGN KEY ("tenantId", "branchId") REFERENCES "Branch"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "BranchStorefrontSlug" ADD COLUMN "brandId" TEXT;
ALTER TABLE "Category" ADD COLUMN "brandId" TEXT;
ALTER TABLE "PublicOrderTicket" ADD COLUMN "brandId" TEXT;
ALTER TABLE "Order" ADD COLUMN "brandId" TEXT;

CREATE INDEX "BranchStorefrontSlug_tenantId_branchId_brandId_idx" ON "BranchStorefrontSlug"("tenantId", "branchId", "brandId");

ALTER TABLE "BranchStorefrontSlug" ADD CONSTRAINT "BranchStorefrontSlug_tenantId_branchId_brandId_fkey" FOREIGN KEY ("tenantId", "branchId", "brandId") REFERENCES "Brand"("tenantId", "branchId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;
ALTER TABLE "Category" ADD CONSTRAINT "Category_tenantId_branchId_brandId_fkey" FOREIGN KEY ("tenantId", "branchId", "brandId") REFERENCES "Brand"("tenantId", "branchId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;
ALTER TABLE "PublicOrderTicket" ADD CONSTRAINT "PublicOrderTicket_tenantId_branchId_brandId_fkey" FOREIGN KEY ("tenantId", "branchId", "brandId") REFERENCES "Brand"("tenantId", "branchId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;
ALTER TABLE "Order" ADD CONSTRAINT "Order_tenantId_branchId_brandId_fkey" FOREIGN KEY ("tenantId", "branchId", "brandId") REFERENCES "Brand"("tenantId", "branchId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- Um endereco ativo por filial continua valendo, e agora tambem um por marca.
DROP INDEX "BranchStorefrontSlug_active_branch_key";
CREATE UNIQUE INDEX "BranchStorefrontSlug_active_branch_key"
  ON "BranchStorefrontSlug"("tenantId", "branchId")
  WHERE "status" = 'ACTIVE' AND "brandId" IS NULL;
CREATE UNIQUE INDEX "BranchStorefrontSlug_active_brand_key"
  ON "BranchStorefrontSlug"("tenantId", "branchId", "brandId")
  WHERE "status" = 'ACTIVE' AND "brandId" IS NOT NULL;
