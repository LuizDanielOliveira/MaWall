-- A duplicate represents ambiguous active state. Keep every historical alert
-- untouched and fail with an actionable message instead of silently choosing
-- a winner. This preflight is separate because a preceding DO block leaves a
-- transaction context in which PostgreSQL refuses CREATE INDEX CONCURRENTLY.

SET lock_timeout = '5s';
SET statement_timeout = '15min';

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "OperationalAlert"
    WHERE "status" IN (
      'OPEN'::"AlertStatus",
      'ACKNOWLEDGED'::"AlertStatus"
    )
      AND "entity" IS NOT NULL
      AND "entityId" IS NOT NULL
    GROUP BY "tenantId", "branchId", "type", "entity", "entityId"
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION
      'OperationalAlert preflight failed: duplicate active entity alerts exist'
      USING ERRCODE = '23505';
  END IF;
END $$;
