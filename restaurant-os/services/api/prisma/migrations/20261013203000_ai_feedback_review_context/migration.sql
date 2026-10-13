-- Legacy votes stay intact and are not silently interpreted as reviewed data.
ALTER TABLE "AiFeedback"
  ADD COLUMN "reasonCode" TEXT,
  ADD COLUMN "statementRef" TEXT,
  ADD COLUMN "voteKey" TEXT,
  ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "AiFeedback" ADD CONSTRAINT "AiFeedback_reasonCode_check"
  CHECK ("reasonCode" IS NULL OR "reasonCode" IN
    ('INCORRECT', 'INCOMPLETE', 'IRRELEVANT', 'SLOW', 'UNCLEAR', 'OTHER'));
CREATE UNIQUE INDEX "AiFeedback_tenantId_branchId_voteKey_key"
  ON "AiFeedback"("tenantId", "branchId", "voteKey");
