-- Defense-in-depth for executable AI data. This migration runs after the
-- core ownership keys exist and prevents a journal row/recommendation from
-- being attached to a different tenant or branch through valid foreign IDs.

CREATE UNIQUE INDEX "AiRecommendation_tenantId_branchId_id_key"
  ON "AiRecommendation"("tenantId", "branchId", "id");

CREATE INDEX "AiRecommendation_tenantId_branchId_dedupeKey_idx"
  ON "AiRecommendation"("tenantId", "branchId", "dedupeKey");

CREATE UNIQUE INDEX "AiRecommendation_one_active_dedupe_key"
  ON "AiRecommendation"("tenantId", "branchId", "dedupeKey")
  WHERE "dedupeKey" IS NOT NULL
    AND "status" IN (
      'PENDING'::"AiRecommendationStatus",
      'EXECUTING'::"AiRecommendationStatus"
    );

ALTER TABLE "AiRecommendation"
  ADD CONSTRAINT "AiRecommendation_tenantId_branchId_fkey"
  FOREIGN KEY ("tenantId", "branchId")
  REFERENCES "Branch"("tenantId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE
  NOT VALID;

ALTER TABLE "AiActionExecution"
  ADD CONSTRAINT "AiActionExecution_tenantId_branchId_fkey"
  FOREIGN KEY ("tenantId", "branchId")
  REFERENCES "Branch"("tenantId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE
  NOT VALID;

ALTER TABLE "AiActionExecution"
  ADD CONSTRAINT "AiActionExecution_tenantId_branchId_recommendationId_fkey"
  FOREIGN KEY ("tenantId", "branchId", "recommendationId")
  REFERENCES "AiRecommendation"("tenantId", "branchId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE
  NOT VALID;
