-- Separate SHARE UPDATE EXCLUSIVE validation permits normal reads/writes.
-- Retry this migration after a timeout; there is no data rewrite or backfill.
BEGIN;
SET LOCAL lock_timeout = '1s';
SET LOCAL statement_timeout = '5min';
ALTER TABLE "OutboxEvent" VALIDATE CONSTRAINT "OutboxEvent_state_invariants";
COMMIT;
