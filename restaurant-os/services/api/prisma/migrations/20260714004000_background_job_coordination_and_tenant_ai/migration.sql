-- Tenant-safe AI/operational ownership and durable background-job coordination.
--
-- No explicit BEGIN is intentional. FK validation scans and the concurrent
-- alert index must not keep an all-or-nothing transaction open for the whole
-- rollout. Tenant drift preflights run before the first persistent DDL
-- statement. The partial alert index has its own subsequent online migration.

SET lock_timeout = '5s';
SET statement_timeout = '15min';

-- Refuse to hide legacy cross-tenant drift behind a new constraint. Existing
-- branchId FKs locate the parent for AI rows; OperationalMetricSnapshot had no
-- FK before this wave, so an orphan is also treated as a mismatch.
DO $$
DECLARE
  violated_edge TEXT;
BEGIN
  SELECT edge
  INTO violated_edge
  FROM (
    SELECT 'AiInsight.branch' AS edge
    FROM "AiInsight" AS child
    LEFT JOIN "Branch" AS parent ON parent."id" = child."branchId"
    WHERE parent."id" IS NULL
       OR child."tenantId" IS DISTINCT FROM parent."tenantId"

    UNION ALL

    SELECT 'AiForecast.branch' AS edge
    FROM "AiForecast" AS child
    LEFT JOIN "Branch" AS parent ON parent."id" = child."branchId"
    WHERE parent."id" IS NULL
       OR child."tenantId" IS DISTINCT FROM parent."tenantId"

    UNION ALL

    SELECT 'OperationalMetricSnapshot.branch' AS edge
    FROM "OperationalMetricSnapshot" AS child
    LEFT JOIN "Branch" AS parent ON parent."id" = child."branchId"
    WHERE parent."id" IS NULL
       OR child."tenantId" IS DISTINCT FROM parent."tenantId"
  ) AS violations
  LIMIT 1;

  IF violated_edge IS NOT NULL THEN
    RAISE EXCEPTION
      'Tenant isolation preflight failed at %', violated_edge
      USING ERRCODE = '23514';
  END IF;
END $$;

-- A same-named constraint is not sufficient evidence of the tenant boundary.
-- On a partial rerun or after a manual hotfix, fail before removing the old
-- id-only FK unless the catalog definition matches every expected column,
-- target and referential action. convalidated may still be false here because
-- the next phase validates an expected NOT VALID constraint.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_constraint AS constraint_record
    WHERE constraint_record.conrelid = '"AiInsight"'::regclass
      AND constraint_record.conname = 'AiInsight_tenantId_branchId_fkey'
      AND NOT (
        constraint_record.contype = 'f'
        AND constraint_record.confrelid = '"Branch"'::regclass
        AND constraint_record.conkey = ARRAY[
          (
            SELECT attribute.attnum
            FROM pg_attribute AS attribute
            WHERE attribute.attrelid = '"AiInsight"'::regclass
              AND attribute.attname = 'tenantId'
              AND NOT attribute.attisdropped
          ),
          (
            SELECT attribute.attnum
            FROM pg_attribute AS attribute
            WHERE attribute.attrelid = '"AiInsight"'::regclass
              AND attribute.attname = 'branchId'
              AND NOT attribute.attisdropped
          )
        ]::smallint[]
        AND constraint_record.confkey = ARRAY[
          (
            SELECT attribute.attnum
            FROM pg_attribute AS attribute
            WHERE attribute.attrelid = '"Branch"'::regclass
              AND attribute.attname = 'tenantId'
              AND NOT attribute.attisdropped
          ),
          (
            SELECT attribute.attnum
            FROM pg_attribute AS attribute
            WHERE attribute.attrelid = '"Branch"'::regclass
              AND attribute.attname = 'id'
              AND NOT attribute.attisdropped
          )
        ]::smallint[]
        AND constraint_record.confmatchtype = 's'
        AND constraint_record.confupdtype = 'c'
        AND constraint_record.confdeltype = 'c'
        AND NOT constraint_record.condeferrable
      )
  ) THEN
    RAISE EXCEPTION
      'Tenant isolation constraint definition mismatch at AiInsight.branch'
      USING ERRCODE = '23514';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_constraint AS constraint_record
    WHERE constraint_record.conrelid = '"AiForecast"'::regclass
      AND constraint_record.conname = 'AiForecast_tenantId_branchId_fkey'
      AND NOT (
        constraint_record.contype = 'f'
        AND constraint_record.confrelid = '"Branch"'::regclass
        AND constraint_record.conkey = ARRAY[
          (
            SELECT attribute.attnum
            FROM pg_attribute AS attribute
            WHERE attribute.attrelid = '"AiForecast"'::regclass
              AND attribute.attname = 'tenantId'
              AND NOT attribute.attisdropped
          ),
          (
            SELECT attribute.attnum
            FROM pg_attribute AS attribute
            WHERE attribute.attrelid = '"AiForecast"'::regclass
              AND attribute.attname = 'branchId'
              AND NOT attribute.attisdropped
          )
        ]::smallint[]
        AND constraint_record.confkey = ARRAY[
          (
            SELECT attribute.attnum
            FROM pg_attribute AS attribute
            WHERE attribute.attrelid = '"Branch"'::regclass
              AND attribute.attname = 'tenantId'
              AND NOT attribute.attisdropped
          ),
          (
            SELECT attribute.attnum
            FROM pg_attribute AS attribute
            WHERE attribute.attrelid = '"Branch"'::regclass
              AND attribute.attname = 'id'
              AND NOT attribute.attisdropped
          )
        ]::smallint[]
        AND constraint_record.confmatchtype = 's'
        AND constraint_record.confupdtype = 'c'
        AND constraint_record.confdeltype = 'c'
        AND NOT constraint_record.condeferrable
      )
  ) THEN
    RAISE EXCEPTION
      'Tenant isolation constraint definition mismatch at AiForecast.branch'
      USING ERRCODE = '23514';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_constraint AS constraint_record
    WHERE constraint_record.conrelid = '"OperationalMetricSnapshot"'::regclass
      AND constraint_record.conname = 'OperationalMetricSnapshot_tenantId_branchId_fkey'
      AND NOT (
        constraint_record.contype = 'f'
        AND constraint_record.confrelid = '"Branch"'::regclass
        AND constraint_record.conkey = ARRAY[
          (
            SELECT attribute.attnum
            FROM pg_attribute AS attribute
            WHERE attribute.attrelid = '"OperationalMetricSnapshot"'::regclass
              AND attribute.attname = 'tenantId'
              AND NOT attribute.attisdropped
          ),
          (
            SELECT attribute.attnum
            FROM pg_attribute AS attribute
            WHERE attribute.attrelid = '"OperationalMetricSnapshot"'::regclass
              AND attribute.attname = 'branchId'
              AND NOT attribute.attisdropped
          )
        ]::smallint[]
        AND constraint_record.confkey = ARRAY[
          (
            SELECT attribute.attnum
            FROM pg_attribute AS attribute
            WHERE attribute.attrelid = '"Branch"'::regclass
              AND attribute.attname = 'tenantId'
              AND NOT attribute.attisdropped
          ),
          (
            SELECT attribute.attnum
            FROM pg_attribute AS attribute
            WHERE attribute.attrelid = '"Branch"'::regclass
              AND attribute.attname = 'id'
              AND NOT attribute.attisdropped
          )
        ]::smallint[]
        AND constraint_record.confmatchtype = 's'
        AND constraint_record.confupdtype = 'c'
        AND constraint_record.confdeltype = 'c'
        AND NOT constraint_record.condeferrable
      )
  ) THEN
    RAISE EXCEPTION
      'Tenant isolation constraint definition mismatch at OperationalMetricSnapshot.branch'
      USING ERRCODE = '23514';
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "BackgroundJobLease" (
  "name" TEXT NOT NULL,
  "ownerToken" TEXT NOT NULL,
  "fence" BIGINT NOT NULL DEFAULT 0,
  "heartbeatAt" TIMESTAMP(3) NOT NULL,
  "leaseExpiresAt" TIMESTAMP(3) NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "BackgroundJobLease_pkey" PRIMARY KEY ("name")
);

CREATE INDEX IF NOT EXISTS "BackgroundJobLease_leaseExpiresAt_idx"
  ON "BackgroundJobLease"("leaseExpiresAt");

CREATE TABLE IF NOT EXISTS "BackgroundJobWatermark" (
  "name" TEXT NOT NULL,
  "lastClaimedAt" TIMESTAMP(3) NOT NULL,
  "lastCompletedAt" TIMESTAMP(3),
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "BackgroundJobWatermark_pkey" PRIMARY KEY ("name")
);

CREATE INDEX IF NOT EXISTS "BackgroundJobWatermark_lastClaimedAt_idx"
  ON "BackgroundJobWatermark"("lastClaimedAt");

-- NOT VALID protects all new writes immediately. Validation then scans legacy
-- rows without taking the stronger lock of adding a fully validated FK.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = '"AiInsight"'::regclass
      AND conname = 'AiInsight_tenantId_branchId_fkey'
  ) THEN
    ALTER TABLE "AiInsight"
      ADD CONSTRAINT "AiInsight_tenantId_branchId_fkey"
      FOREIGN KEY ("tenantId", "branchId")
      REFERENCES "Branch"("tenantId", "id")
      ON DELETE CASCADE ON UPDATE CASCADE
      NOT VALID;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = '"AiForecast"'::regclass
      AND conname = 'AiForecast_tenantId_branchId_fkey'
  ) THEN
    ALTER TABLE "AiForecast"
      ADD CONSTRAINT "AiForecast_tenantId_branchId_fkey"
      FOREIGN KEY ("tenantId", "branchId")
      REFERENCES "Branch"("tenantId", "id")
      ON DELETE CASCADE ON UPDATE CASCADE
      NOT VALID;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = '"OperationalMetricSnapshot"'::regclass
      AND conname = 'OperationalMetricSnapshot_tenantId_branchId_fkey'
  ) THEN
    ALTER TABLE "OperationalMetricSnapshot"
      ADD CONSTRAINT "OperationalMetricSnapshot_tenantId_branchId_fkey"
      FOREIGN KEY ("tenantId", "branchId")
      REFERENCES "Branch"("tenantId", "id")
      ON DELETE CASCADE ON UPDATE CASCADE
      NOT VALID;
  END IF;
END $$;

ALTER TABLE "AiInsight"
  VALIDATE CONSTRAINT "AiInsight_tenantId_branchId_fkey";
ALTER TABLE "AiForecast"
  VALIDATE CONSTRAINT "AiForecast_tenantId_branchId_fkey";
ALTER TABLE "OperationalMetricSnapshot"
  VALIDATE CONSTRAINT "OperationalMetricSnapshot_tenantId_branchId_fkey";

-- Remove the old id-only constraints only after the composite boundary is
-- fully validated. OperationalMetricSnapshot did not have an earlier FK.
ALTER TABLE "AiInsight"
  DROP CONSTRAINT IF EXISTS "AiInsight_branchId_fkey";
ALTER TABLE "AiForecast"
  DROP CONSTRAINT IF EXISTS "AiForecast_branchId_fkey";
