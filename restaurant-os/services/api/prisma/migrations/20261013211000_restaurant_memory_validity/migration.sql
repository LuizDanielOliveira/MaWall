ALTER TABLE "AiRestaurantMemory"
  ADD COLUMN "sourceMessageId" TEXT,
  ADD COLUMN "sourceUpdatedAt" TIMESTAMP(3),
  ADD COLUMN "validUntil" TIMESTAMP(3),
  ADD COLUMN "requiredPermissions" TEXT[] NOT NULL DEFAULT ARRAY['report.view']::TEXT[];
-- Age is measured from original approval, never refreshed by deployment.
UPDATE "AiRestaurantMemory" SET "validUntil" = "createdAt" + INTERVAL '90 days';
-- Historic source revisions are unknown: preserve the note for review, but do
-- not inject it as current evidence until a person recreates/approves it.
UPDATE "AiRestaurantMemory" m SET "requiredPermissions" = c."requiredPermissions"
FROM "AiChatConversation" c
WHERE c.id = m."sourceConversationId" AND c."tenantId" = m."tenantId";
ALTER TABLE "AiRestaurantMemory" ADD CONSTRAINT "AiRestaurantMemory_validity_check"
  CHECK ("validUntil" IS NULL OR "validUntil" > "createdAt");
ALTER TABLE "AiRestaurantMemory" ADD CONSTRAINT "AiRestaurantMemory_source_revision_check"
  CHECK ("sourceMessageId" IS NULL OR ("sourceConversationId" IS NOT NULL AND "branchId" IS NOT NULL AND "sourceUpdatedAt" IS NOT NULL));
