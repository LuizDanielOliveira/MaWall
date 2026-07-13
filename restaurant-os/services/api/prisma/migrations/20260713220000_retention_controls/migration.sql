-- Retention wave 2: durable legal holds/run evidence and bounded-scan indexes.
-- Existing high-volume tables are not converted to declarative partitions in
-- place: that rewrite would require table replacement and a measured rollout.
BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '15min';

CREATE TABLE "DataRetentionHold" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT,
  "dataClass" TEXT,
  "reason" TEXT NOT NULL,
  "legalReference" TEXT,
  "startsAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3),
  "releasedAt" TIMESTAMP(3),
  "releasedBy" TEXT,
  "releaseReason" TEXT,
  "createdBy" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "DataRetentionHold_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "DataRetentionHold_tenantId_fkey"
    FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "DataRetentionHold_dataClass_check" CHECK (
    "dataClass" IS NULL OR "dataClass" IN (
      'AI_RAW', 'AI_DERIVED', 'AI_DECISION', 'AUDIT', 'DOMAIN_EVENT',
      'OPERATIONAL_SNAPSHOT', 'TECHNICAL_TRANSIENT'
    )
  ),
  CONSTRAINT "DataRetentionHold_reason_length_check"
    CHECK (char_length("reason") BETWEEN 10 AND 1000),
  CONSTRAINT "DataRetentionHold_actor_length_check"
    CHECK (char_length("createdBy") BETWEEN 1 AND 200),
  CONSTRAINT "DataRetentionHold_expiration_check"
    CHECK ("expiresAt" IS NULL OR "expiresAt" > "startsAt"),
  CONSTRAINT "DataRetentionHold_release_check" CHECK (
    ("releasedAt" IS NULL AND "releasedBy" IS NULL AND "releaseReason" IS NULL)
    OR
    ("releasedAt" IS NOT NULL AND "releasedBy" IS NOT NULL AND "releaseReason" IS NOT NULL)
  )
);

CREATE TABLE "DataRetentionRun" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT,
  "policyVersion" TEXT NOT NULL,
  "dataClass" TEXT,
  "mode" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "requestedBy" TEXT NOT NULL,
  "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "finishedAt" TIMESTAMP(3),
  "report" JSONB,
  "archiveFile" TEXT,
  "archiveManifestFile" TEXT,
  "archiveSha256" TEXT,
  "archiveRows" INTEGER,
  "errorCode" TEXT,
  "errorMessage" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "DataRetentionRun_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "DataRetentionRun_tenantId_fkey"
    FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "DataRetentionRun_dataClass_check" CHECK (
    "dataClass" IS NULL OR "dataClass" IN (
      'AI_RAW', 'AI_DERIVED', 'AI_DECISION', 'AUDIT', 'DOMAIN_EVENT',
      'OPERATIONAL_SNAPSHOT', 'TECHNICAL_TRANSIENT'
    )
  ),
  CONSTRAINT "DataRetentionRun_mode_check"
    CHECK ("mode" IN ('DRY_RUN', 'ARCHIVE', 'PURGE')),
  CONSTRAINT "DataRetentionRun_status_check"
    CHECK ("status" IN ('RUNNING', 'COMPLETED', 'FAILED', 'SKIPPED_HOLD')),
  CONSTRAINT "DataRetentionRun_actor_length_check"
    CHECK (char_length("requestedBy") BETWEEN 1 AND 200),
  CONSTRAINT "DataRetentionRun_finished_check" CHECK (
    ("status" = 'RUNNING' AND "finishedAt" IS NULL)
    OR
    ("status" <> 'RUNNING' AND "finishedAt" IS NOT NULL)
  ),
  CONSTRAINT "DataRetentionRun_archive_check" CHECK (
    (
      "archiveFile" IS NULL AND "archiveManifestFile" IS NULL
      AND "archiveSha256" IS NULL AND "archiveRows" IS NULL
    )
    OR
    (
      "mode" = 'ARCHIVE' AND "status" = 'COMPLETED'
      AND "archiveFile" IS NOT NULL AND "archiveManifestFile" IS NOT NULL
      AND "archiveSha256" ~ '^[a-f0-9]{64}$'
      AND "archiveRows" >= 0
    )
  )
);

-- Composite ownership prevents a legal hold/run from naming a branch that
-- belongs to another tenant. RESTRICT is intentional: SET NULL would widen a
-- branch hold into a tenant-wide hold during branch deletion.
ALTER TABLE "DataRetentionHold"
  ADD CONSTRAINT "DataRetentionHold_tenantId_branchId_fkey"
  FOREIGN KEY ("tenantId", "branchId")
  REFERENCES "Branch"("tenantId", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
ALTER TABLE "DataRetentionRun"
  ADD CONSTRAINT "DataRetentionRun_tenantId_branchId_fkey"
  FOREIGN KEY ("tenantId", "branchId")
  REFERENCES "Branch"("tenantId", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;

ALTER TABLE "DataRetentionHold"
  VALIDATE CONSTRAINT "DataRetentionHold_tenantId_branchId_fkey";
ALTER TABLE "DataRetentionRun"
  VALIDATE CONSTRAINT "DataRetentionRun_tenantId_branchId_fkey";

CREATE INDEX "DataRetentionHold_tenantId_branchId_dataClass_releasedAt_idx"
  ON "DataRetentionHold"("tenantId", "branchId", "dataClass", "releasedAt");
CREATE INDEX "DataRetentionHold_tenantId_expiresAt_releasedAt_idx"
  ON "DataRetentionHold"("tenantId", "expiresAt", "releasedAt");
CREATE INDEX "DataRetentionRun_tenantId_branchId_startedAt_idx"
  ON "DataRetentionRun"("tenantId", "branchId", "startedAt");
CREATE INDEX "DataRetentionRun_tenantId_status_startedAt_idx"
  ON "DataRetentionRun"("tenantId", "status", "startedAt");

-- These indexes make tenant/time scans and small SKIP LOCKED batches bounded.
-- They are also the prerequisite access path for a later monthly partition
-- migration after volume/latency thresholds are observed in the dry-run report.
CREATE INDEX IF NOT EXISTS "AiPromptLog_tenantId_branchId_createdAt_id_idx"
  ON "AiPromptLog"("tenantId", "branchId", "createdAt", "id");
CREATE INDEX IF NOT EXISTS "AiInsight_tenantId_branchId_createdAt_id_idx"
  ON "AiInsight"("tenantId", "branchId", "createdAt", "id");
CREATE INDEX IF NOT EXISTS "AiForecast_tenantId_branchId_createdAt_id_idx"
  ON "AiForecast"("tenantId", "branchId", "createdAt", "id");
CREATE INDEX IF NOT EXISTS "AiRecommendation_tenantId_branchId_createdAt_id_idx"
  ON "AiRecommendation"("tenantId", "branchId", "createdAt", "id");
CREATE INDEX IF NOT EXISTS "AiActionExecution_tenantId_branchId_createdAt_id_idx"
  ON "AiActionExecution"("tenantId", "branchId", "createdAt", "id");
CREATE INDEX IF NOT EXISTS "AiDecisionLog_tenantId_branchId_createdAt_id_idx"
  ON "AiDecisionLog"("tenantId", "branchId", "createdAt", "id");
CREATE INDEX IF NOT EXISTS "AiFeedback_tenantId_branchId_createdAt_id_idx"
  ON "AiFeedback"("tenantId", "branchId", "createdAt", "id");
CREATE INDEX IF NOT EXISTS "AuditLog_tenantId_branchId_createdAt_id_idx"
  ON "AuditLog"("tenantId", "branchId", "createdAt", "id");
CREATE INDEX IF NOT EXISTS "EventStoreEntry_tenantId_branchId_recordedAt_id_idx"
  ON "EventStoreEntry"("tenantId", "branchId", "recordedAt", "id");
CREATE INDEX IF NOT EXISTS "OperationalMetricSnapshot_tenantId_branchId_capturedAt_id_idx"
  ON "OperationalMetricSnapshot"("tenantId", "branchId", "capturedAt", "id");
CREATE INDEX IF NOT EXISTS "OutboxEvent_tenantId_branchId_publishedAt_id_idx"
  ON "OutboxEvent"("tenantId", "branchId", "publishedAt", "id")
  WHERE "status" = 'PUBLISHED' AND "publishedAt" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "IdempotencyKey_tenantId_branchId_expiresAt_id_idx"
  ON "IdempotencyKey"("tenantId", "branchId", "expiresAt", "id")
  WHERE "status" <> 'IN_PROGRESS';

COMMIT;
