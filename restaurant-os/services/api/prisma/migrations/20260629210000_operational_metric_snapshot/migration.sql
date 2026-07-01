-- Snapshot de carga/risco por filial (Fase 3), gravado pelo worker.
CREATE TABLE "OperationalMetricSnapshot" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "capturedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "riskLevel" TEXT NOT NULL,
  "pendingItems" INTEGER NOT NULL DEFAULT 0,
  "lateItems" INTEGER NOT NULL DEFAULT 0,
  "breachedDeadlines" INTEGER NOT NULL DEFAULT 0,
  "prepP50" DOUBLE PRECISION,
  "prepP90" DOUBLE PRECISION,
  "prepP95" DOUBLE PRECISION,
  "prepP99" DOUBLE PRECISION,
  "sampleSize" INTEGER NOT NULL DEFAULT 0,

  CONSTRAINT "OperationalMetricSnapshot_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "OperationalMetricSnapshot_tenantId_branchId_capturedAt_idx"
  ON "OperationalMetricSnapshot"("tenantId", "branchId", "capturedAt");
