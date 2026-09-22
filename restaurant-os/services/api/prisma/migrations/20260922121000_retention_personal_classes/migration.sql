-- The runtime policy gained personal/integration classes after the original
-- retention tables. Keeping the old CHECK silently broke their purge/hold runs.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '15min';

ALTER TABLE "DataRetentionRun" DROP CONSTRAINT "DataRetentionRun_dataClass_check";
ALTER TABLE "DataRetentionRun" ADD CONSTRAINT "DataRetentionRun_dataClass_check"
  CHECK ("dataClass" IS NULL OR "dataClass" IN (
    'AI_RAW', 'AI_DERIVED', 'AI_DECISION', 'AUDIT', 'DOMAIN_EVENT',
    'OPERATIONAL_SNAPSHOT', 'TECHNICAL_TRANSIENT', 'INTEGRATION_HISTORY',
    'COMMERCIAL_LEDGER', 'PERSONAL_INTAKE', 'PERSONAL_REGISTRY', 'PERSONAL_PROSPECT'
  )) NOT VALID;
ALTER TABLE "DataRetentionRun" VALIDATE CONSTRAINT "DataRetentionRun_dataClass_check";

ALTER TABLE "DataRetentionHold" DROP CONSTRAINT "DataRetentionHold_dataClass_check";
ALTER TABLE "DataRetentionHold" ADD CONSTRAINT "DataRetentionHold_dataClass_check"
  CHECK ("dataClass" IS NULL OR "dataClass" IN (
    'AI_RAW', 'AI_DERIVED', 'AI_DECISION', 'AUDIT', 'DOMAIN_EVENT',
    'OPERATIONAL_SNAPSHOT', 'TECHNICAL_TRANSIENT', 'INTEGRATION_HISTORY',
    'COMMERCIAL_LEDGER', 'PERSONAL_INTAKE', 'PERSONAL_REGISTRY', 'PERSONAL_PROSPECT'
  )) NOT VALID;
ALTER TABLE "DataRetentionHold" VALIDATE CONSTRAINT "DataRetentionHold_dataClass_check";
COMMIT;
