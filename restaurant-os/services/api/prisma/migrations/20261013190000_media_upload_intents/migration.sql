CREATE TABLE "MediaUploadIntent" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "kind" "MediaAssetKind" NOT NULL,
  "storageKey" TEXT NOT NULL,
  "contentType" TEXT NOT NULL,
  "byteSize" INTEGER NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "cleanupAfter" TIMESTAMP(3) NOT NULL,
  "confirmedAt" TIMESTAMP(3),
  "rejectedAt" TIMESTAMP(3),
  "cleanedAt" TIMESTAMP(3),
  "cleanupLeaseUntil" TIMESTAMP(3),
  "cleanupLeaseToken" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "MediaUploadIntent_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "MediaUploadIntent_byteSize_check" CHECK ("byteSize" > 0 AND "byteSize" <= 52428800)
);
CREATE UNIQUE INDEX "MediaUploadIntent_storageKey_key" ON "MediaUploadIntent"("storageKey");
CREATE INDEX "MediaUploadIntent_tenantId_confirmedAt_cleanedAt_idx" ON "MediaUploadIntent"("tenantId", "confirmedAt", "cleanedAt");
CREATE INDEX "MediaUploadIntent_tenantId_branchId_idx" ON "MediaUploadIntent"("tenantId", "branchId");
CREATE INDEX "MediaUploadIntent_cleanupAfter_cleanupLeaseUntil_idx" ON "MediaUploadIntent"("cleanupAfter", "cleanupLeaseUntil");
