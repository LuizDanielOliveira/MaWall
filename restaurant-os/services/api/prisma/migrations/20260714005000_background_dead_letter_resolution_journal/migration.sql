BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '5min';

CREATE TYPE "BackgroundDeadLetterResolutionOutcome" AS ENUM (
  'REDRIVE',
  'DISCARD'
);

CREATE TYPE "BackgroundDeadLetterResolutionStatus" AS ENUM (
  'REQUESTED',
  'REDIS_FENCED',
  'COMPLETED'
);

CREATE TABLE "BackgroundDeadLetterResolution" (
  "id" TEXT NOT NULL,
  "groupKey" TEXT NOT NULL,
  "scopeRevision" TEXT NOT NULL,
  "requestedDeadLetterId" TEXT NOT NULL,
  "sourceQueue" TEXT NOT NULL,
  "sourceJobRef" TEXT NOT NULL,
  "sourceJobName" TEXT,
  "scheduledAt" TIMESTAMP(3),
  "attempts" INTEGER NOT NULL,
  "outcome" "BackgroundDeadLetterResolutionOutcome" NOT NULL,
  "category" TEXT,
  "reason" TEXT NOT NULL,
  "status" "BackgroundDeadLetterResolutionStatus" NOT NULL DEFAULT 'REQUESTED',
  "actorTenantId" TEXT NOT NULL,
  "actorBranchId" TEXT,
  "actorUserId" TEXT NOT NULL,
  "redriveJobId" TEXT,
  "observedSourceCount" INTEGER NOT NULL DEFAULT 0,
  "removedDeadLetterCount" INTEGER NOT NULL DEFAULT 0,
  "removedSourceCount" INTEGER NOT NULL DEFAULT 0,
  "fencedAt" TIMESTAMP(3),
  "completedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "BackgroundDeadLetterResolution_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "BackgroundDeadLetterResolution_attempts_check"
    CHECK ("attempts" > 0),
  CONSTRAINT "BackgroundDeadLetterResolution_groupKey_check"
    CHECK ("groupKey" ~ '^[a-f0-9]{64}$'),
  CONSTRAINT "BackgroundDeadLetterResolution_scopeRevision_check"
    CHECK ("scopeRevision" ~ '^[a-f0-9]{64}$'),
  CONSTRAINT "BackgroundDeadLetterResolution_sourceJobRef_check"
    CHECK ("sourceJobRef" ~ '^[a-f0-9]{24}$'),
  CONSTRAINT "BackgroundDeadLetterResolution_reason_check"
    CHECK (char_length("reason") BETWEEN 8 AND 200),
  CONSTRAINT "BackgroundDeadLetterResolution_removed_counts_check"
    CHECK (
      "removedDeadLetterCount" >= 0
      AND "removedSourceCount" >= 0
      AND "observedSourceCount" >= 0
    ),
  CONSTRAINT "BackgroundDeadLetterResolution_outcome_shape_check"
    CHECK (
      (
        "outcome" = 'REDRIVE'
        AND "category" IS NULL
        AND "redriveJobId" ~ '^redrive-[a-f0-9]{64}$'
      )
      OR (
        "outcome" = 'DISCARD'
        AND "category" IN (
          'DEPLOYMENT_VERSION_SKEW',
          'OBSOLETE_JOB',
          'INVALID_LEGACY_ENVELOPE',
          'OPERATOR_CONFIRMED_NO_REPLAY'
        )
        AND "redriveJobId" IS NULL
      )
    ),
  CONSTRAINT "BackgroundDeadLetterResolution_state_check"
    CHECK (
      (
        "status" = 'REQUESTED'
        AND "fencedAt" IS NULL
        AND "completedAt" IS NULL
        AND "removedDeadLetterCount" = 0
        AND "removedSourceCount" = 0
      )
      OR (
        "status" = 'REDIS_FENCED'
        AND "fencedAt" IS NOT NULL
        AND "completedAt" IS NULL
        AND "removedDeadLetterCount" = 0
        AND "removedSourceCount" = 0
      )
      OR (
        "status" = 'COMPLETED'
        AND "fencedAt" IS NOT NULL
        AND "completedAt" IS NOT NULL
      )
    )
);

CREATE TABLE "BackgroundDeadLetterResolutionItem" (
  "deadLetterId" TEXT NOT NULL,
  "resolutionId" TEXT NOT NULL,
  "schemaVersion" INTEGER NOT NULL,
  "sourceJobName" TEXT NOT NULL,
  "observed" BOOLEAN NOT NULL DEFAULT true,

  CONSTRAINT "BackgroundDeadLetterResolutionItem_pkey"
    PRIMARY KEY ("deadLetterId"),
  CONSTRAINT "BackgroundDeadLetterResolutionItem_schemaVersion_check"
    CHECK ("schemaVersion" IN (1, 2))
);

CREATE TABLE "BackgroundDeadLetterResolutionRepair" (
  "id" TEXT NOT NULL,
  "resolutionId" TEXT NOT NULL,
  "activeResolutionId" TEXT,
  "status" "BackgroundDeadLetterResolutionStatus" NOT NULL DEFAULT 'REQUESTED',
  "actorTenantId" TEXT NOT NULL,
  "actorBranchId" TEXT,
  "actorUserId" TEXT NOT NULL,
  "observedSourceCount" INTEGER NOT NULL DEFAULT 0,
  "removedDeadLetterCount" INTEGER NOT NULL DEFAULT 0,
  "removedSourceCount" INTEGER NOT NULL DEFAULT 0,
  "fencedAt" TIMESTAMP(3),
  "completedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "BackgroundDeadLetterResolutionRepair_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "BackgroundDeadLetterResolutionRepair_counts_check"
    CHECK (
      "observedSourceCount" >= 0
      AND "removedDeadLetterCount" >= 0
      AND "removedSourceCount" >= 0
    ),
  CONSTRAINT "BackgroundDeadLetterResolutionRepair_active_check"
    CHECK (
      (
        "status" = 'COMPLETED'
        AND "activeResolutionId" IS NULL
        AND "completedAt" IS NOT NULL
        AND "fencedAt" IS NOT NULL
      )
      OR (
        "status" = 'REDIS_FENCED'
        AND "activeResolutionId" = "resolutionId"
        AND "completedAt" IS NULL
        AND "fencedAt" IS NOT NULL
        AND "removedDeadLetterCount" = 0
        AND "removedSourceCount" = 0
      )
      OR (
        "status" = 'REQUESTED'
        AND "activeResolutionId" = "resolutionId"
        AND "completedAt" IS NULL
        AND "fencedAt" IS NULL
        AND "removedDeadLetterCount" = 0
        AND "removedSourceCount" = 0
      )
    )
);

CREATE TABLE "BackgroundDeadLetterResolutionRepairItem" (
  "repairId" TEXT NOT NULL,
  "deadLetterId" TEXT NOT NULL,

  CONSTRAINT "BackgroundDeadLetterResolutionRepairItem_pkey"
    PRIMARY KEY ("repairId", "deadLetterId")
);

CREATE UNIQUE INDEX "BackgroundDeadLetterResolution_groupKey_key"
  ON "BackgroundDeadLetterResolution"("groupKey");

CREATE INDEX "BackgroundDeadLetterResolution_status_updatedAt_idx"
  ON "BackgroundDeadLetterResolution"("status", "updatedAt");

CREATE INDEX "BackgroundDeadLetterResolution_actorTenantId_createdAt_idx"
  ON "BackgroundDeadLetterResolution"("actorTenantId", "createdAt");

CREATE INDEX "BackgroundDeadLetterResolutionItem_resolutionId_idx"
  ON "BackgroundDeadLetterResolutionItem"("resolutionId");

CREATE UNIQUE INDEX "BackgroundDeadLetterResolutionRepair_activeResolutionId_key"
  ON "BackgroundDeadLetterResolutionRepair"("activeResolutionId");

CREATE INDEX "BackgroundDeadLetterResolutionRepair_resolutionId_createdAt_idx"
  ON "BackgroundDeadLetterResolutionRepair"("resolutionId", "createdAt");

CREATE INDEX "BackgroundDeadLetterResolutionRepair_status_updatedAt_idx"
  ON "BackgroundDeadLetterResolutionRepair"("status", "updatedAt");

CREATE INDEX "BackgroundDeadLetterResolutionRepairItem_deadLetterId_idx"
  ON "BackgroundDeadLetterResolutionRepairItem"("deadLetterId");

ALTER TABLE "BackgroundDeadLetterResolutionItem"
  ADD CONSTRAINT "BackgroundDeadLetterResolutionItem_resolutionId_fkey"
  FOREIGN KEY ("resolutionId")
  REFERENCES "BackgroundDeadLetterResolution"("id")
  ON DELETE CASCADE
  ON UPDATE CASCADE;

ALTER TABLE "BackgroundDeadLetterResolutionRepair"
  ADD CONSTRAINT "BackgroundDeadLetterResolutionRepair_resolutionId_fkey"
  FOREIGN KEY ("resolutionId")
  REFERENCES "BackgroundDeadLetterResolution"("id")
  ON DELETE CASCADE
  ON UPDATE CASCADE;

ALTER TABLE "BackgroundDeadLetterResolutionRepairItem"
  ADD CONSTRAINT "BackgroundDeadLetterResolutionRepairItem_repairId_fkey"
  FOREIGN KEY ("repairId")
  REFERENCES "BackgroundDeadLetterResolutionRepair"("id")
  ON DELETE CASCADE
  ON UPDATE CASCADE;

COMMIT;
