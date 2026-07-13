CREATE TYPE "AiActionExecutionStatus" AS ENUM (
  'PENDING',
  'CLAIMED',
  'EXECUTING',
  'SUCCEEDED',
  'FAILED_RETRYABLE',
  'FAILED_TERMINAL',
  'CANCELLED',
  'EXPIRED'
);

ALTER TYPE "AiRecommendationStatus" ADD VALUE IF NOT EXISTS 'EXECUTING' AFTER 'PENDING';

ALTER TABLE "AiRecommendation" ADD COLUMN "dedupeKey" TEXT;

CREATE TABLE "AiActionExecution" (
  "id" TEXT NOT NULL,
  "executionKey" TEXT NOT NULL,
  "recommendationId" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "actionKey" TEXT NOT NULL,
  "actionVersion" INTEGER NOT NULL DEFAULT 1,
  "policyVersion" TEXT NOT NULL,
  "targetType" TEXT NOT NULL,
  "targetId" TEXT NOT NULL,
  "preconditionHash" TEXT NOT NULL,
  "actorId" TEXT,
  "automated" BOOLEAN NOT NULL DEFAULT false,
  "status" "AiActionExecutionStatus" NOT NULL DEFAULT 'PENDING',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "claimedAt" TIMESTAMP(3),
  "heartbeatAt" TIMESTAMP(3),
  "leaseToken" TEXT,
  "leaseExpiresAt" TIMESTAMP(3),
  "effectCommittedAt" TIMESTAMP(3),
  "finishedAt" TIMESTAMP(3),
  "nextAttemptAt" TIMESTAMP(3),
  "result" JSONB,
  "errorCode" TEXT,
  "errorMessage" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "AiActionExecution_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "AiActionExecution_attempts_check" CHECK ("attempts" >= 0),
  CONSTRAINT "AiActionExecution_actionVersion_check" CHECK ("actionVersion" > 0),
  CONSTRAINT "AiActionExecution_active_lease_check" CHECK (
    "status" NOT IN (
      'CLAIMED'::"AiActionExecutionStatus",
      'EXECUTING'::"AiActionExecutionStatus"
    )
    OR (
      "leaseToken" IS NOT NULL
      AND "leaseExpiresAt" IS NOT NULL
      AND "claimedAt" IS NOT NULL
      AND "heartbeatAt" IS NOT NULL
    )
  ),
  CONSTRAINT "AiActionExecution_success_proof_check" CHECK (
    "status" <> 'SUCCEEDED'::"AiActionExecutionStatus"
    OR ("effectCommittedAt" IS NOT NULL AND "finishedAt" IS NOT NULL)
  ),
  CONSTRAINT "AiActionExecution_terminal_timestamp_check" CHECK (
    "status" NOT IN (
      'SUCCEEDED'::"AiActionExecutionStatus",
      'FAILED_TERMINAL'::"AiActionExecutionStatus",
      'CANCELLED'::"AiActionExecutionStatus",
      'EXPIRED'::"AiActionExecutionStatus"
    )
    OR "finishedAt" IS NOT NULL
  )
);

CREATE UNIQUE INDEX "AiActionExecution_executionKey_key"
  ON "AiActionExecution"("executionKey");
CREATE UNIQUE INDEX "AiActionExecution_recommendationId_key"
  ON "AiActionExecution"("recommendationId");
CREATE INDEX "AiActionExecution_tenantId_branchId_status_idx"
  ON "AiActionExecution"("tenantId", "branchId", "status");
CREATE INDEX "AiActionExecution_status_heartbeatAt_idx"
  ON "AiActionExecution"("status", "heartbeatAt");
CREATE INDEX "AiActionExecution_leaseExpiresAt_status_idx"
  ON "AiActionExecution"("leaseExpiresAt", "status");
CREATE INDEX "AiActionExecution_actionKey_createdAt_idx"
  ON "AiActionExecution"("actionKey", "createdAt");
