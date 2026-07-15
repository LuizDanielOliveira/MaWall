-- P1 Kafka poison-pill: contador duravel, tenant-scoped e sem payload bruto.
-- A posicao Kafka e unica; fingerprints divergentes sao detectados pelo
-- servico sob advisory lock e nunca criam uma segunda linha.
BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '5min';

CREATE TYPE "KafkaInboxAttemptStatus" AS ENUM ('RETRYING', 'QUARANTINED');

CREATE TABLE "KafkaInboxAttempt" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT,
  "consumer" TEXT NOT NULL,
  "topic" TEXT NOT NULL,
  "partition" INTEGER NOT NULL,
  "offset" BIGINT NOT NULL,
  "deliveryFingerprint" TEXT NOT NULL,
  "lastErrorFingerprint" TEXT NOT NULL,
  "attemptCount" INTEGER NOT NULL DEFAULT 1,
  "status" "KafkaInboxAttemptStatus" NOT NULL DEFAULT 'RETRYING',
  "firstAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "quarantinedAt" TIMESTAMP(3),

  CONSTRAINT "KafkaInboxAttempt_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "KafkaInboxAttempt_source_key"
  ON "KafkaInboxAttempt"("consumer", "topic", "partition", "offset");
CREATE INDEX "KafkaInboxAttempt_status_quarantinedAt_idx"
  ON "KafkaInboxAttempt"("status", "quarantinedAt");
CREATE INDEX "KafkaInboxAttempt_tenant_branch_status_idx"
  ON "KafkaInboxAttempt"("tenantId", "branchId", "status", "quarantinedAt");

ALTER TABLE "KafkaInboxAttempt"
  ADD CONSTRAINT "KafkaInboxAttempt_tenantId_fkey"
  FOREIGN KEY ("tenantId")
  REFERENCES "Tenant"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE
  NOT VALID,
  ADD CONSTRAINT "KafkaInboxAttempt_tenantId_branchId_fkey"
  FOREIGN KEY ("tenantId", "branchId")
  REFERENCES "Branch"("tenantId", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE
  NOT VALID,
  ADD CONSTRAINT "KafkaInboxAttempt_delivery_shape_check"
  CHECK (
    "consumer" ~ '^[a-z][a-z0-9._-]{2,127}$'
    AND "topic" ~ '^[A-Za-z0-9._-]{1,249}$'
    AND "partition" >= 0
    AND "offset" >= 0
    AND "attemptCount" >= 1
  ) NOT VALID,
  ADD CONSTRAINT "KafkaInboxAttempt_fingerprints_sha256_check"
  CHECK (
    "deliveryFingerprint" ~ '^[a-f0-9]{64}$'
    AND "lastErrorFingerprint" ~ '^[a-f0-9]{64}$'
  ) NOT VALID,
  ADD CONSTRAINT "KafkaInboxAttempt_status_shape_check"
  CHECK (
    (
      "status" = 'RETRYING'::"KafkaInboxAttemptStatus"
      AND "quarantinedAt" IS NULL
    )
    OR
    (
      "status" = 'QUARANTINED'::"KafkaInboxAttemptStatus"
      AND "quarantinedAt" IS NOT NULL
    )
  ) NOT VALID,
  ADD CONSTRAINT "KafkaInboxAttempt_timestamps_check"
  CHECK (
    "lastAttemptAt" >= "firstAttemptAt"
    AND (
      "quarantinedAt" IS NULL
      OR "quarantinedAt" >= "firstAttemptAt"
    )
  ) NOT VALID;

ALTER TABLE "KafkaInboxAttempt"
  VALIDATE CONSTRAINT "KafkaInboxAttempt_tenantId_fkey";
ALTER TABLE "KafkaInboxAttempt"
  VALIDATE CONSTRAINT "KafkaInboxAttempt_tenantId_branchId_fkey";
ALTER TABLE "KafkaInboxAttempt"
  VALIDATE CONSTRAINT "KafkaInboxAttempt_delivery_shape_check";
ALTER TABLE "KafkaInboxAttempt"
  VALIDATE CONSTRAINT "KafkaInboxAttempt_fingerprints_sha256_check";
ALTER TABLE "KafkaInboxAttempt"
  VALIDATE CONSTRAINT "KafkaInboxAttempt_status_shape_check";
ALTER TABLE "KafkaInboxAttempt"
  VALIDATE CONSTRAINT "KafkaInboxAttempt_timestamps_check";

COMMIT;
