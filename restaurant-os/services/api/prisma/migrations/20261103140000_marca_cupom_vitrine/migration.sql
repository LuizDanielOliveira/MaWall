-- Cupom, banner e story podem pertencer a uma marca da filial.
ALTER TABLE "Coupon" ADD COLUMN "brandId" TEXT;
ALTER TABLE "Coupon" ADD CONSTRAINT "Coupon_tenantId_branchId_brandId_fkey" FOREIGN KEY ("tenantId", "branchId", "brandId") REFERENCES "Brand"("tenantId", "branchId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;
ALTER TABLE "StorefrontBanner" ADD COLUMN "brandId" TEXT;
ALTER TABLE "StorefrontBanner" ADD CONSTRAINT "StorefrontBanner_tenantId_branchId_brandId_fkey" FOREIGN KEY ("tenantId", "branchId", "brandId") REFERENCES "Brand"("tenantId", "branchId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;
ALTER TABLE "StorefrontStory" ADD COLUMN "brandId" TEXT;
ALTER TABLE "StorefrontStory" ADD CONSTRAINT "StorefrontStory_tenantId_branchId_brandId_fkey" FOREIGN KEY ("tenantId", "branchId", "brandId") REFERENCES "Brand"("tenantId", "branchId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;
