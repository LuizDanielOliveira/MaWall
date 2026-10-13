CREATE TYPE "AiRestaurantMemoryScope" AS ENUM ('BRANCH', 'TENANT');
CREATE TYPE "AiRestaurantMemoryKind" AS ENUM ('META', 'REGRA', 'PREFERENCIA', 'FATO');

CREATE TABLE "AiRestaurantMemory" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT,
  "scope" "AiRestaurantMemoryScope" NOT NULL DEFAULT 'BRANCH',
  "kind" "AiRestaurantMemoryKind" NOT NULL,
  "texto" VARCHAR(280) NOT NULL,
  "createdByUserId" TEXT NOT NULL,
  "sourceConversationId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AiRestaurantMemory_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "AiRestaurantMemory" ADD CONSTRAINT "AiRestaurantMemory_scope_branch_check" CHECK (
    ("scope" = 'BRANCH' AND "branchId" IS NOT NULL) OR
    ("scope" = 'TENANT' AND "branchId" IS NULL)
  );
ALTER TABLE "AiRestaurantMemory" ADD CONSTRAINT "AiRestaurantMemory_text_check" CHECK (length(btrim("texto")) > 0);
ALTER TABLE "AiRestaurantMemory" ADD CONSTRAINT "AiRestaurantMemory_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AiRestaurantMemory" ADD CONSTRAINT "AiRestaurantMemory_branch_scope_fkey" FOREIGN KEY ("tenantId", "branchId") REFERENCES "Branch"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AiRestaurantMemory" ADD CONSTRAINT "AiRestaurantMemory_created_by_scope_fkey" FOREIGN KEY ("tenantId", "createdByUserId") REFERENCES "User"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE UNIQUE INDEX "AiRestaurantMemory_tenantId_id_key" ON "AiRestaurantMemory"("tenantId", "id");
CREATE INDEX "AiRestaurantMemory_tenantId_branchId_createdAt_id_idx" ON "AiRestaurantMemory"("tenantId", "branchId", "createdAt", "id");

ALTER TABLE "AiRestaurantMemory" VALIDATE CONSTRAINT "AiRestaurantMemory_tenantId_fkey";
ALTER TABLE "AiRestaurantMemory" VALIDATE CONSTRAINT "AiRestaurantMemory_branch_scope_fkey";
ALTER TABLE "AiRestaurantMemory" VALIDATE CONSTRAINT "AiRestaurantMemory_created_by_scope_fkey";
ALTER TABLE "AiRestaurantMemory" VALIDATE CONSTRAINT "AiRestaurantMemory_scope_branch_check";
ALTER TABLE "AiRestaurantMemory" VALIDATE CONSTRAINT "AiRestaurantMemory_text_check";
