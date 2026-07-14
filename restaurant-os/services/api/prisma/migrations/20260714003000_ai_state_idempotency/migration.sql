-- Durable idempotency keys for CoreAI singleton states and occupancy slots.
--
-- This is deliberately an online migration: it does not open one transaction
-- around the whole rollout and backfills winners in bounded commits. The two
-- indexes live in immediately following one-purpose migrations because a CALL
-- that commits batches leaves the remainder of this migration in a transaction
-- context where PostgreSQL correctly refuses CREATE INDEX CONCURRENTLY.
-- Nullable keys preserve every historical row; only one deterministic winner
-- per legacy state/slot receives a key.

SET lock_timeout = '5s';
SET statement_timeout = '15min';

ALTER TABLE "AiInsight"
  ADD COLUMN IF NOT EXISTS "stateKey" TEXT;

-- Compute the immutable winner set once. A temporary table keeps later batches
-- deterministic even while the legacy application is still writing unkeyed
-- history. New code is deployed only after this migration completes.
DROP TABLE IF EXISTS "_AiInsightStateWinner";
CREATE TEMPORARY TABLE "_AiInsightStateWinner"
ON COMMIT PRESERVE ROWS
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

CREATE OR REPLACE PROCEDURE "_backfill_ai_insight_state_key"()
LANGUAGE plpgsql
AS $$
DECLARE
  updated_rows INTEGER;
BEGIN
  -- Retomada após falha parcial: se uma escrita legada mais nova mudou o
  -- vencedor entre tentativas, retire a chave do vencedor antigo em lotes.
  LOOP
    WITH batch AS (
      SELECT insight."id"
      FROM "AiInsight" AS insight
      WHERE insight."stateKey" IN ('branch-operating-profile', 'hypotheses')
        AND NOT EXISTS (
          SELECT 1
          FROM "_AiInsightStateWinner" AS winner
          WHERE winner."id" = insight."id"
        )
      ORDER BY insight."id"
      LIMIT 1000
    )
    UPDATE "AiInsight" AS insight
    SET "stateKey" = NULL
    FROM batch
    WHERE insight."id" = batch."id";

    GET DIAGNOSTICS updated_rows = ROW_COUNT;
    EXIT WHEN updated_rows = 0;
    COMMIT;
  END LOOP;

  LOOP
    WITH batch AS (
      SELECT winner."id", winner."stateKey"
      FROM "_AiInsightStateWinner" AS winner
      JOIN "AiInsight" AS insight ON insight."id" = winner."id"
      WHERE insight."stateKey" IS NULL
      ORDER BY winner."id"
      LIMIT 1000
    )
    UPDATE "AiInsight" AS insight
    SET "stateKey" = batch."stateKey"
    FROM batch
    WHERE insight."id" = batch."id";

    GET DIAGNOSTICS updated_rows = ROW_COUNT;
    EXIT WHEN updated_rows = 0;
    COMMIT;
  END LOOP;
END;
$$;

CALL "_backfill_ai_insight_state_key"();
DROP PROCEDURE IF EXISTS "_backfill_ai_insight_state_key"();
DROP TABLE "_AiInsightStateWinner";

ALTER TABLE "AiForecast"
  ADD COLUMN IF NOT EXISTS "slotStartsAt" TIMESTAMP(3);

DROP TABLE IF EXISTS "_AiForecastSlotWinner";
CREATE TEMPORARY TABLE "_AiForecastSlotWinner"
ON COMMIT PRESERVE ROWS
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
    slot_start,
    ROW_NUMBER() OVER (
      PARTITION BY "tenantId", "branchId", "targetType", slot_start
      ORDER BY "startsAt" DESC, "createdAt" DESC, "id" DESC
    ) AS rank
  FROM occupancy_candidates
)
SELECT "id", slot_start AS "slotStartsAt"
FROM ranked_occupancy
WHERE rank = 1;

CREATE UNIQUE INDEX "_AiForecastSlotWinner_id_key"
  ON "_AiForecastSlotWinner"("id");

CREATE OR REPLACE PROCEDURE "_backfill_ai_forecast_slot"()
LANGUAGE plpgsql
AS $$
DECLARE
  updated_rows INTEGER;
BEGIN
  -- Mesma regra de retomada para slots: somente o vencedor do snapshot atual
  -- conserva a chave; histórico e vencedores antigos voltam a NULL em lotes.
  LOOP
    WITH batch AS (
      SELECT forecast."id"
      FROM "AiForecast" AS forecast
      WHERE forecast."slotStartsAt" IS NOT NULL
        AND forecast."targetType" = 'occupancy'
        AND forecast."targetId" IS NULL
        AND NOT EXISTS (
          SELECT 1
          FROM "_AiForecastSlotWinner" AS winner
          WHERE winner."id" = forecast."id"
        )
      ORDER BY forecast."id"
      LIMIT 1000
    )
    UPDATE "AiForecast" AS forecast
    SET "slotStartsAt" = NULL
    FROM batch
    WHERE forecast."id" = batch."id";

    GET DIAGNOSTICS updated_rows = ROW_COUNT;
    EXIT WHEN updated_rows = 0;
    COMMIT;
  END LOOP;

  LOOP
    WITH batch AS (
      SELECT winner."id", winner."slotStartsAt"
      FROM "_AiForecastSlotWinner" AS winner
      JOIN "AiForecast" AS forecast ON forecast."id" = winner."id"
      WHERE forecast."slotStartsAt" IS NULL
      ORDER BY winner."id"
      LIMIT 1000
    )
    UPDATE "AiForecast" AS forecast
    SET "slotStartsAt" = batch."slotStartsAt"
    FROM batch
    WHERE forecast."id" = batch."id";

    GET DIAGNOSTICS updated_rows = ROW_COUNT;
    EXIT WHEN updated_rows = 0;
    COMMIT;
  END LOOP;
END;
$$;

CALL "_backfill_ai_forecast_slot"();
DROP PROCEDURE IF EXISTS "_backfill_ai_forecast_slot"();
DROP TABLE "_AiForecastSlotWinner";
