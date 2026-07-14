-- Circuit breaker distribuido para timeout Kafka de resultado ambiguo.
BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '15min';

CREATE TABLE "OutboxPublisherQuarantine" (
  "workerId" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "quarantinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "heartbeatAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "OutboxPublisherQuarantine_pkey" PRIMARY KEY ("workerId")
);

CREATE INDEX "OutboxPublisherQuarantine_expiresAt_idx"
  ON "OutboxPublisherQuarantine"("expiresAt");

ALTER TABLE "OutboxPublisherQuarantine"
  ADD CONSTRAINT "OutboxPublisherQuarantine_worker_shape"
  CHECK (
    "workerId" ~ '^relay-[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
  ) NOT VALID,
  ADD CONSTRAINT "OutboxPublisherQuarantine_reason_descriptor"
  CHECK (
    "reason" ~ '^class=[A-Za-z][A-Za-z0-9_.-]{0,63} fingerprint=[a-f0-9]{16}$'
  ) NOT VALID,
  ADD CONSTRAINT "OutboxPublisherQuarantine_active_window"
  CHECK (
    "quarantinedAt" <= "heartbeatAt"
    AND "heartbeatAt" < "expiresAt"
  ) NOT VALID;

ALTER TABLE "OutboxPublisherQuarantine"
  VALIDATE CONSTRAINT "OutboxPublisherQuarantine_worker_shape";
ALTER TABLE "OutboxPublisherQuarantine"
  VALIDATE CONSTRAINT "OutboxPublisherQuarantine_reason_descriptor";
ALTER TABLE "OutboxPublisherQuarantine"
  VALIDATE CONSTRAINT "OutboxPublisherQuarantine_active_window";

COMMIT;
