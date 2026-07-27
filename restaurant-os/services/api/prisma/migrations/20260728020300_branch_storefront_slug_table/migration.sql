-- Exatamente UM comando SQL neste arquivo. Tabela NOVA: sem CONCURRENTLY,
-- chave primaria inline.
CREATE TABLE "BranchStorefrontSlug" (
  "id" TEXT NOT NULL,
  "slug" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "status" "StorefrontSlugStatus" NOT NULL DEFAULT 'ACTIVE',
  "createdBy" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "retiredAt" TIMESTAMP(3),
  CONSTRAINT "BranchStorefrontSlug_pkey" PRIMARY KEY ("id")
);
