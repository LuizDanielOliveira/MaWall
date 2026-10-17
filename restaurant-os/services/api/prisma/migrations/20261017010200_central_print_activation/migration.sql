ALTER TABLE "BranchSettings" ADD COLUMN "centralPrintStartedAt" TIMESTAMP(3);
CREATE INDEX "ProductionPrintDispatch_tenantId_branchId_state_submittedAt_idx"
ON "ProductionPrintDispatch" ("tenantId", "branchId", "state", "submittedAt");
