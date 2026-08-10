-- Manual rollback guard. A populated event ledger is operational evidence and
-- must never be silently destroyed. Once any event exists, roll forward with a
-- compatible migration instead of dropping this table.
DO $feature_flag_rollback$
DECLARE
  has_events BOOLEAN := FALSE;
BEGIN
  IF to_regclass('"TenantFeatureFlagEvent"') IS NOT NULL THEN
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM "TenantFeatureFlagEvent")'
      INTO has_events;
    IF has_events THEN
      RAISE EXCEPTION USING
        ERRCODE = '55000',
        MESSAGE = 'Refusing feature-flag rollback: append-only events exist';
    END IF;

    DROP TRIGGER IF EXISTS "TenantFeatureFlagEvent_append_only"
      ON "TenantFeatureFlagEvent";
  END IF;
END;
$feature_flag_rollback$;

DROP TABLE IF EXISTS "TenantFeatureFlagEvent";
DROP FUNCTION IF EXISTS "deny_tenant_feature_flag_event_mutation"();
DROP TYPE IF EXISTS "TenantFeatureFlagKey";
