-- IDEM-01: journal transacional versionado. Tudo e aditivo para que processos
-- da versao anterior continuem lendo/escrevendo durante um rolling deploy.
-- O estado FAILED permanece no enum conhecido pelo N-1. O kernel novo o
-- distingue do FAILED legado por fingerprintVersion/receiptVersion, evitando
-- inserir um valor de enum que o Prisma Client anterior nao consegue decodificar.
-- Qualquer banco que tenha aplicado um draft desta migration com o label
-- FAILED_RETRYABLE deve ser recusado pelo checksum do preflight e remediado
-- manualmente antes do boot. PostgreSQL nao oferece remocao segura/aditiva de
-- um label de enum; tentar "consertar" isso aqui esconderia drift historico.

ALTER TABLE "IdempotencyKey"
  ADD COLUMN "fingerprintVersion" INTEGER,
  ADD COLUMN "receiptVersion" INTEGER,
  ADD COLUMN "leaseOwner" TEXT,
  ADD COLUMN "attemptCount" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "completedAt" TIMESTAMP(3),
  ADD COLUMN "failedAt" TIMESTAMP(3),
  ADD COLUMN "lastFailureCode" TEXT;

ALTER TABLE "IdempotencyKey"
  ADD CONSTRAINT "IdempotencyKey_fingerprint_version_check"
    CHECK ("fingerprintVersion" IS NULL OR "fingerprintVersion" > 0) NOT VALID,
  ADD CONSTRAINT "IdempotencyKey_receipt_version_check"
    CHECK ("receiptVersion" IS NULL OR "receiptVersion" > 0) NOT VALID,
  ADD CONSTRAINT "IdempotencyKey_versioned_hash_check"
    CHECK (
      "fingerprintVersion" IS NULL
      OR (
        "requestHash" IS NOT NULL
        AND "requestHash" ~ '^[a-f0-9]{64}$'
      )
    ) NOT VALID,
  ADD CONSTRAINT "IdempotencyKey_attempt_count_check"
    CHECK ("attemptCount" >= 0) NOT VALID,
  ADD CONSTRAINT "IdempotencyKey_lease_owner_check"
    CHECK (
      "leaseOwner" IS NULL
      OR char_length("leaseOwner") BETWEEN 8 AND 200
    ) NOT VALID,
  ADD CONSTRAINT "IdempotencyKey_failure_code_check"
    CHECK (
      "lastFailureCode" IS NULL
      OR char_length("lastFailureCode") BETWEEN 2 AND 64
    ) NOT VALID,
  ADD CONSTRAINT "IdempotencyKey_versioned_partition_check"
    CHECK (
      "fingerprintVersion" IS NULL
      OR (
        "receiptVersion" IS NOT NULL
        AND "attemptCount" > 0
        AND (
          (
            "branchId" IS NULL
            AND "scope" LIKE 'tenant:%'
          )
          OR (
            "branchId" IS NOT NULL
            AND left(
              "scope",
              char_length('branch:' || "branchId" || ':')
            ) = ('branch:' || "branchId" || ':')
          )
        )
      )
    ) NOT VALID,
  ADD CONSTRAINT "IdempotencyKey_versioned_state_check"
    CHECK (
      "fingerprintVersion" IS NULL
      OR CASE "status"::text
        WHEN 'IN_PROGRESS' THEN
          "leaseOwner" IS NOT NULL
          AND "leaseExpiresAt" IS NOT NULL
          AND "leaseExpiresAt" > "lockedAt"
          AND "completedAt" IS NULL
          AND "failedAt" IS NULL
          AND "lastFailureCode" IS NULL
          AND "response" IS NULL
        WHEN 'COMPLETED' THEN
          "leaseOwner" IS NULL
          AND "leaseExpiresAt" IS NULL
          AND "completedAt" IS NOT NULL
          AND "failedAt" IS NULL
          AND "lastFailureCode" IS NULL
          AND "response" IS NOT NULL
        WHEN 'FAILED' THEN
          "leaseOwner" IS NULL
          AND "leaseExpiresAt" IS NULL
          AND "completedAt" IS NULL
          AND "failedAt" IS NOT NULL
          AND "lastFailureCode" IS NOT NULL
          AND "response" IS NULL
        ELSE FALSE
      END
    ) NOT VALID;

ALTER TABLE "IdempotencyKey"
  VALIDATE CONSTRAINT "IdempotencyKey_fingerprint_version_check";
ALTER TABLE "IdempotencyKey"
  VALIDATE CONSTRAINT "IdempotencyKey_receipt_version_check";
ALTER TABLE "IdempotencyKey"
  VALIDATE CONSTRAINT "IdempotencyKey_versioned_hash_check";
ALTER TABLE "IdempotencyKey"
  VALIDATE CONSTRAINT "IdempotencyKey_attempt_count_check";
ALTER TABLE "IdempotencyKey"
  VALIDATE CONSTRAINT "IdempotencyKey_lease_owner_check";
ALTER TABLE "IdempotencyKey"
  VALIDATE CONSTRAINT "IdempotencyKey_failure_code_check";
ALTER TABLE "IdempotencyKey"
  VALIDATE CONSTRAINT "IdempotencyKey_versioned_partition_check";
ALTER TABLE "IdempotencyKey"
  VALIDATE CONSTRAINT "IdempotencyKey_versioned_state_check";

CREATE INDEX "IdempotencyKey_tenant_status_lease_idx"
  ON "IdempotencyKey"("tenantId", "status", "leaseExpiresAt");
