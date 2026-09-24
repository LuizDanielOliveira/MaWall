-- Additive, bounded receipt table. No historical snapshot is rewritten or
-- removed. The first capture seeds its state from the latest existing snapshot.
-- Previous application versions can ignore this table during rollback.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE TABLE "OperationalMetricCaptureCheckpoint" (
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "observedAt" TIMESTAMP(3) NOT NULL,
  "lastSnapshotAt" TIMESTAMP(3) NOT NULL,
  "riskLevel" TEXT NOT NULL,
  "pendingItems" INTEGER NOT NULL,
  "lateItems" INTEGER NOT NULL,
  "breachedDeadlines" INTEGER NOT NULL,
  "prepP50" DOUBLE PRECISION,
  "prepP90" DOUBLE PRECISION,
  "prepP95" DOUBLE PRECISION,
  "prepP99" DOUBLE PRECISION,
  "sampleSize" INTEGER NOT NULL,
  CONSTRAINT "OperationalMetricCaptureCheckpoint_pkey"
    PRIMARY KEY ("tenantId", "branchId")
);
ALTER TABLE "OperationalMetricCaptureCheckpoint"
  ADD CONSTRAINT "OperationalMetricCaptureCheckpoint_tenantId_branchId_fkey"
    FOREIGN KEY ("tenantId", "branchId") REFERENCES "Branch"("tenantId", "id")
    ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "OperationalMetricCaptureCheckpoint"
  ADD CONSTRAINT "OperationalMetricCaptureCheckpoint_time_check"
    CHECK ("lastSnapshotAt" <= "observedAt");
ALTER TABLE "OperationalMetricCaptureCheckpoint"
  ADD CONSTRAINT "OperationalMetricCaptureCheckpoint_counts_check"
    CHECK ("pendingItems" >= 0 AND "lateItems" >= 0 AND
           "breachedDeadlines" >= 0 AND "sampleSize" >= 0);
ALTER TABLE "OperationalMetricCaptureCheckpoint"
  VALIDATE CONSTRAINT "OperationalMetricCaptureCheckpoint_tenantId_branchId_fkey";
ALTER TABLE "OperationalMetricCaptureCheckpoint"
  VALIDATE CONSTRAINT "OperationalMetricCaptureCheckpoint_time_check";
ALTER TABLE "OperationalMetricCaptureCheckpoint"
  VALIDATE CONSTRAINT "OperationalMetricCaptureCheckpoint_counts_check";
COMMIT;
