CREATE TYPE "DeadlineSeverity" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL');
CREATE TYPE "DeadlineStatus" AS ENUM ('PENDING', 'RESOLVED', 'BREACHED');

CREATE TABLE "OperationalDeadline" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT,
  "streamType" TEXT NOT NULL,
  "streamId" TEXT NOT NULL,
  "eventType" TEXT NOT NULL,
  "triggeredBy" TEXT NOT NULL,
  "expectedAt" TIMESTAMP(3) NOT NULL,
  "breachedAt" TIMESTAMP(3),
  "resolvedAt" TIMESTAMP(3),
  "severity" "DeadlineSeverity" NOT NULL DEFAULT 'MEDIUM',
  "status" "DeadlineStatus" NOT NULL DEFAULT 'PENDING',
  "metadata" JSONB,

  CONSTRAINT "OperationalDeadline_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "OperationalDeadline_streamType_streamId_eventType_triggeredBy_key"
  ON "OperationalDeadline"("streamType", "streamId", "eventType", "triggeredBy");
CREATE INDEX "OperationalDeadline_tenantId_branchId_status_expectedAt_idx"
  ON "OperationalDeadline"("tenantId", "branchId", "status", "expectedAt");
CREATE INDEX "OperationalDeadline_streamType_streamId_idx"
  ON "OperationalDeadline"("streamType", "streamId");
