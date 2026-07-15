BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

ALTER TABLE "WebhookEndpoint"
  ADD COLUMN "nextSecretRef" TEXT,
  ADD COLUMN "nextSigningKeyId" TEXT,
  ADD COLUMN "nextActivatesAt" TIMESTAMP(3),
  ADD CONSTRAINT "WebhookEndpoint_next_signing_key_shape_check"
    CHECK (
      (
        "nextSecretRef" IS NULL
        AND "nextSigningKeyId" IS NULL
        AND "nextActivatesAt" IS NULL
      )
      OR
      (
        "nextSecretRef" IS NOT NULL
        AND "nextSigningKeyId" IS NOT NULL
        AND "nextActivatesAt" IS NOT NULL
      )
    ) NOT VALID;

ALTER TABLE "WebhookEndpoint"
  VALIDATE CONSTRAINT "WebhookEndpoint_next_signing_key_shape_check";

COMMIT;
