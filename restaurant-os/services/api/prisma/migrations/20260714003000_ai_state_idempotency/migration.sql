-- Durable idempotency keys for CoreAI singleton states and occupancy slots.
--
-- Prisma sends a PostgreSQL migration file as one database request. Keep
-- transaction control at the top level and never issue it from inside PL/pgSQL:
-- COMMIT inside a called procedure fails with SQLSTATE 2D000 when the tables
-- contain rows. The immediately following migrations build the two unique
-- indexes concurrently, outside this transaction.
--
-- Nullable keys preserve every historical row. Only one deterministic winner
-- per legacy state/slot receives a key. The short DDL transaction releases its
-- ACCESS EXCLUSIVE locks before the data backfill. A second transaction takes
-- SHARE ROW EXCLUSIVE locks: reads continue, writers wait, and both winner sets
-- remain deterministic. Every statement is retry-safe after a failed deploy or
-- a write performed by an older application version.

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '15min';

ALTER TABLE "AiInsight"
  ADD COLUMN IF NOT EXISTS "stateKey" TEXT;

ALTER TABLE "AiForecast"
  ADD COLUMN IF NOT EXISTS "slotStartsAt" TIMESTAMP(3);

-- A non-atomic/manual recovery of the previous migration may have left these
-- helpers behind. They are never needed by the corrected set-based backfill.
DROP PROCEDURE IF EXISTS "_backfill_ai_insight_state_key"();
DROP PROCEDURE IF EXISTS "_backfill_ai_forecast_slot"();

COMMIT;

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '15min';

LOCK TABLE "AiInsight", "AiForecast"
  IN SHARE ROW EXCLUSIVE MODE;

-- Freeze the winner set for the duration of this atomic migration. New code is
-- deployed only after this migration and the concurrent indexes have finished.
CREATE TEMPORARY TABLE "_AiInsightStateWinner"
ON COMMIT DROP
AS
SELECT "id", "title" AS "stateKey"
FROM (
  SELECT
    "id",
    "title",
    ROW_NUMBER() OVER (
      PARTITION BY "tenantId", "branchId", "title"
      ORDER BY "createdAt" DESC, "id" DESC
    ) AS rank
  FROM "AiInsight"
  WHERE "type" = 'GENERAL'::"AiInsightType"
    AND "title" IN ('branch-operating-profile', 'hypotheses')
) AS ranked
WHERE rank = 1;

CREATE UNIQUE INDEX "_AiInsightStateWinner_id_key"
  ON "_AiInsightStateWinner"("id");

-- Recovery from a partial/manual application: an old winner or a legacy row
-- that no longer qualifies must relinquish the singleton key.
UPDATE "AiInsight" AS insight
SET "stateKey" = NULL
WHERE insight."stateKey" IS NOT NULL
  AND (
    (
      insight."type" = 'GENERAL'::"AiInsightType"
      AND insight."title" IN ('branch-operating-profile', 'hypotheses')
      AND NOT EXISTS (
        SELECT 1
        FROM "_AiInsightStateWinner" AS winner
        WHERE winner."id" = insight."id"
      )
    )
    OR (
      insight."stateKey" IN ('branch-operating-profile', 'hypotheses')
      AND NOT EXISTS (
        SELECT 1
        FROM "_AiInsightStateWinner" AS winner
        WHERE winner."id" = insight."id"
          AND winner."stateKey" = insight."stateKey"
      )
    )
  );

UPDATE "AiInsight" AS insight
SET "stateKey" = winner."stateKey"
FROM "_AiInsightStateWinner" AS winner
WHERE insight."id" = winner."id"
  AND insight."stateKey" IS DISTINCT FROM winner."stateKey";

CREATE TEMPORARY TABLE "_AiForecastSlotWinner"
ON COMMIT DROP
AS
WITH occupancy_candidates AS (
  SELECT
    "id",
    "tenantId",
    "branchId",
    "targetType",
    date_trunc('hour', "startsAt")
      + FLOOR(EXTRACT(MINUTE FROM "startsAt") / 10)::int
        * INTERVAL '10 minutes' AS slot_start,
    "startsAt",
    "createdAt"
  FROM "AiForecast"
  WHERE "targetType" = 'occupancy'
    AND "targetId" IS NULL
),
ranked_occupancy AS (
  SELECT
    "id",
    "tenantId",
    "branchId",
    "targetType",
    slot_start,
    ROW_NUMBER() OVER (
      PARTITION BY "tenantId", "branchId", "targetType", slot_start
      ORDER BY "startsAt" DESC, "createdAt" DESC, "id" DESC
    ) AS rank
  FROM occupancy_candidates
)
SELECT
  "id",
  "tenantId",
  "branchId",
  "targetType",
  slot_start AS "slotStartsAt"
FROM ranked_occupancy
WHERE rank = 1;

CREATE UNIQUE INDEX "_AiForecastSlotWinner_id_key"
  ON "_AiForecastSlotWinner"("id");

-- Non-occupancy history is untouched. Directed occupancy forecasts keep their
-- slot unless it collides with the canonical undirected winner. Among
-- undirected candidates, only the current winner may retain the slot key.
UPDATE "AiForecast" AS forecast
SET "slotStartsAt" = NULL
WHERE forecast."slotStartsAt" IS NOT NULL
  AND (
    (
      forecast."targetType" = 'occupancy'
      AND forecast."targetId" IS NULL
      AND NOT EXISTS (
        SELECT 1
        FROM "_AiForecastSlotWinner" AS winner
        WHERE winner."id" = forecast."id"
      )
    )
    OR EXISTS (
      SELECT 1
      FROM "_AiForecastSlotWinner" AS winner
      WHERE winner."id" <> forecast."id"
        AND winner."tenantId" = forecast."tenantId"
        AND winner."branchId" = forecast."branchId"
        AND winner."targetType" = forecast."targetType"
        AND winner."slotStartsAt" = forecast."slotStartsAt"
    )
  );

UPDATE "AiForecast" AS forecast
SET "slotStartsAt" = winner."slotStartsAt"
FROM "_AiForecastSlotWinner" AS winner
WHERE forecast."id" = winner."id"
  AND forecast."slotStartsAt" IS DISTINCT FROM winner."slotStartsAt";

COMMIT;
