-- Additive only. Existing orders remain unattributed; no campaign is published.
CREATE TABLE "MarketingCampaign" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "couponId" TEXT,
  "publicToken" VARCHAR(48) NOT NULL,
  "title" VARCHAR(100) NOT NULL,
  "objective" VARCHAR(24) NOT NULL,
  "channel" VARCHAR(24) NOT NULL,
  "tone" VARCHAR(16) NOT NULL,
  "status" VARCHAR(16) NOT NULL DEFAULT 'DRAFT',
  "version" INTEGER NOT NULL DEFAULT 1,
  "approvedAt" TIMESTAMP(3),
  "startsAt" TIMESTAMP(3),
  "endsAt" TIMESTAMP(3),
  "quantityLimit" INTEGER,
  "brief" VARCHAR(500) NOT NULL DEFAULT '',
  "productSnapshot" JSONB NOT NULL,
  "factsHash" CHAR(64) NOT NULL,
  "aiHeadline" VARCHAR(100),
  "aiOpening" VARCHAR(180),
  "createdBy" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "MarketingCampaign_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "MarketingCampaign_state_check" CHECK ("status" IN ('DRAFT', 'READY', 'ARCHIVED') AND "version" > 0),
  CONSTRAINT "MarketingCampaign_approval_check" CHECK ("status" <> 'READY' OR "approvedAt" IS NOT NULL),
  CONSTRAINT "MarketingCampaign_objective_check" CHECK ("objective" IN ('product', 'quiet_hours', 'launch', 'combo', 'return', 'promotion')),
  CONSTRAINT "MarketingCampaign_channel_check" CHECK ("channel" IN ('instagram_feed', 'instagram_story', 'whatsapp_status', 'whatsapp_message')),
  CONSTRAINT "MarketingCampaign_tone_check" CHECK ("tone" IN ('friendly', 'direct', 'playful')),
  CONSTRAINT "MarketingCampaign_creative_check" CHECK (("aiHeadline" IS NULL AND "aiOpening" IS NULL) OR ("aiHeadline" IS NOT NULL AND "aiOpening" IS NOT NULL AND length(trim("aiHeadline")) > 0 AND length(trim("aiOpening")) > 0)),
  CONSTRAINT "MarketingCampaign_window_check" CHECK ("startsAt" IS NULL OR "endsAt" IS NULL OR "startsAt" < "endsAt"),
  CONSTRAINT "MarketingCampaign_quantity_check" CHECK ("quantityLimit" IS NULL OR "quantityLimit" BETWEEN 1 AND 10000),
  CONSTRAINT "MarketingCampaign_snapshot_check" CHECK (jsonb_typeof("productSnapshot") = 'object'),
  CONSTRAINT "MarketingCampaign_token_check" CHECK ("publicToken" ~ '^[0-9a-f]{48}$'),
  CONSTRAINT "MarketingCampaign_facts_check" CHECK ("factsHash" ~ '^[0-9a-f]{64}$')
);
CREATE UNIQUE INDEX "MarketingCampaign_publicToken_key" ON "MarketingCampaign"("publicToken");
CREATE UNIQUE INDEX "MarketingCampaign_scope_key" ON "MarketingCampaign"("tenantId", "branchId", "id");
CREATE INDEX "MarketingCampaign_created_idx" ON "MarketingCampaign"("tenantId", "branchId", "createdAt", "id");
ALTER TABLE "MarketingCampaign" ADD CONSTRAINT "MarketingCampaign_branch_scope_fkey"
  FOREIGN KEY ("tenantId", "branchId") REFERENCES "Branch"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "MarketingCampaign" ADD CONSTRAINT "MarketingCampaign_product_scope_fkey"
  FOREIGN KEY ("tenantId", "branchId", "productId") REFERENCES "Product"("tenantId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "MarketingCampaign" ADD CONSTRAINT "MarketingCampaign_coupon_scope_fkey"
  FOREIGN KEY ("tenantId", "branchId", "couponId") REFERENCES "Coupon"("tenantId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PublicOrderTicket" ADD COLUMN "marketingCampaignId" TEXT;
ALTER TABLE "PublicOrderTicket" ADD CONSTRAINT "PublicOrderTicket_marketing_scope_fkey"
  FOREIGN KEY ("tenantId", "branchId", "marketingCampaignId") REFERENCES "MarketingCampaign"("tenantId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
