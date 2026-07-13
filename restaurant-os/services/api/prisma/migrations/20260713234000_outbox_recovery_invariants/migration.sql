-- Prisma nao garante uma transacao unica para migrations SQL. Backfill,
-- constraints, validacoes e troca de indices precisam confirmar juntos ou
-- voltar juntos para que um redeploy nunca encontre o contrato pela metade.
BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '15min';

-- Repara estados legados antes de tornar o contrato do relay estrutural.
UPDATE "OutboxEvent"
SET "attempts" = 0
WHERE "attempts" < 0;

UPDATE "OutboxEvent"
SET
  "status" = 'FAILED',
  "availableAt" = NOW(),
  "lockedAt" = NULL,
  "lockedBy" = NULL,
  "lastError" = COALESCE(
    "lastError",
    'class=RecoveredInvalidLease fingerprint=0000000000000000'
  )
WHERE "status" = 'PROCESSING'
  AND ("lockedAt" IS NULL OR "lockedBy" IS NULL);

UPDATE "OutboxEvent"
SET
  "publishedAt" = COALESCE("publishedAt", "updatedAt", "createdAt"),
  "lockedAt" = NULL,
  "lockedBy" = NULL,
  "lastError" = NULL
WHERE "status" = 'PUBLISHED';

UPDATE "OutboxEvent"
SET
  "publishedAt" = NULL,
  "lockedAt" = NULL,
  "lockedBy" = NULL
WHERE "status" IN ('PENDING', 'FAILED', 'DEAD_LETTER');

-- Versoes anteriores persistiam error.message cru. Ele pode conter token,
-- credencial, PII ou payload. Preserva apenas o descritor estrutural novo e
-- substitui todo legado antes que qualquer estado possa ser consultado,
-- auditado ou validado pelo CHECK abaixo.
UPDATE "OutboxEvent"
SET "lastError" = 'class=LegacyRedacted fingerprint=0000000000000000'
WHERE "lastError" IS NOT NULL
  AND "lastError" !~ '^class=[A-Za-z][A-Za-z0-9_.-]{0,63} fingerprint=[a-f0-9]{16}$';

ALTER TABLE "OutboxEvent"
  ADD CONSTRAINT "OutboxEvent_attempts_nonnegative"
  CHECK ("attempts" >= 0) NOT VALID,
  ADD CONSTRAINT "OutboxEvent_eventVersion_positive"
  CHECK ("eventVersion" > 0) NOT VALID,
  ADD CONSTRAINT "OutboxEvent_state_invariants"
  CHECK (
    (
      "status" = 'PROCESSING'
      AND "lockedAt" IS NOT NULL
      AND "lockedBy" IS NOT NULL
      AND "publishedAt" IS NULL
    )
    OR (
      "status" = 'PUBLISHED'
      AND "publishedAt" IS NOT NULL
      AND "lockedAt" IS NULL
      AND "lockedBy" IS NULL
    )
    OR (
      "status" IN ('PENDING', 'FAILED', 'DEAD_LETTER')
      AND "publishedAt" IS NULL
      AND "lockedAt" IS NULL
      AND "lockedBy" IS NULL
    )
  ) NOT VALID,
  ADD CONSTRAINT "OutboxEvent_lastError_descriptor"
  CHECK (
    "lastError" IS NULL
    OR "lastError" ~ '^class=[A-Za-z][A-Za-z0-9_.-]{0,63} fingerprint=[a-f0-9]{16}$'
  ) NOT VALID;

ALTER TABLE "OutboxEvent"
  VALIDATE CONSTRAINT "OutboxEvent_attempts_nonnegative";
ALTER TABLE "OutboxEvent"
  VALIDATE CONSTRAINT "OutboxEvent_eventVersion_positive";
ALTER TABLE "OutboxEvent"
  VALIDATE CONSTRAINT "OutboxEvent_state_invariants";
ALTER TABLE "OutboxEvent"
  VALIDATE CONSTRAINT "OutboxEvent_lastError_descriptor";

CREATE INDEX "OutboxEvent_processing_lockedAt_idx"
  ON "OutboxEvent"("lockedAt", "createdAt", "id")
  WHERE "status" = 'PROCESSING';

CREATE INDEX "OutboxEvent_publishable_availableAt_idx"
  ON "OutboxEvent"("availableAt", "createdAt", "id")
  WHERE "status" IN ('PENDING', 'FAILED');

CREATE INDEX "OutboxEvent_unpublished_partition_order_idx"
  ON "OutboxEvent"("tenantId", "partitionKey", "createdAt", "id")
  WHERE "status" <> 'PUBLISHED';

-- Fecha o isolamento estrutural tenant/filial sem apagar evidencia forense.
-- Qualquer referencia orfa/cross-tenant interrompe a migration e exige uma
-- remediacao auditada antes do novo deploy.
DO $$
DECLARE
  invalid_event_store BIGINT;
  invalid_outbox BIGINT;
  invalid_idempotency BIGINT;
BEGIN
  SELECT COUNT(*)
  INTO invalid_event_store
  FROM "EventStoreEntry" AS event
  WHERE event."branchId" IS NOT NULL
    AND NOT EXISTS (
      SELECT 1
      FROM "Branch" AS branch
      WHERE branch."id" = event."branchId"
        AND branch."tenantId" = event."tenantId"
    );

  SELECT COUNT(*)
  INTO invalid_outbox
  FROM "OutboxEvent" AS event
  WHERE event."branchId" IS NOT NULL
    AND NOT EXISTS (
      SELECT 1
      FROM "Branch" AS branch
      WHERE branch."id" = event."branchId"
        AND branch."tenantId" = event."tenantId"
    );

  SELECT COUNT(*)
  INTO invalid_idempotency
  FROM "IdempotencyKey" AS entry
  WHERE entry."branchId" IS NOT NULL
    AND NOT EXISTS (
      SELECT 1
      FROM "Branch" AS branch
      WHERE branch."id" = entry."branchId"
        AND branch."tenantId" = entry."tenantId"
    );

  IF invalid_event_store > 0 OR invalid_outbox > 0 OR invalid_idempotency > 0 THEN
    RAISE EXCEPTION
      'Tenant/branch invariant violation: event_store=%, outbox=%, idempotency=%; preserve and remediate the records before redeploying',
      invalid_event_store,
      invalid_outbox,
      invalid_idempotency
      USING ERRCODE = 'check_violation';
  END IF;
END $$;

-- A FK composta de filial usa MATCH SIMPLE para permitir eventos globais com
-- branchId nulo. A FK separada de tenant continua obrigatoria nesses casos.
ALTER TABLE "EventStoreEntry"
  ADD CONSTRAINT "EventStoreEntry_tenantId_fkey"
  FOREIGN KEY ("tenantId")
  REFERENCES "Tenant"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE
  NOT VALID;
ALTER TABLE "OutboxEvent"
  ADD CONSTRAINT "OutboxEvent_tenantId_fkey"
  FOREIGN KEY ("tenantId")
  REFERENCES "Tenant"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE
  NOT VALID;
ALTER TABLE "IdempotencyKey"
  ADD CONSTRAINT "IdempotencyKey_tenantId_fkey"
  FOREIGN KEY ("tenantId")
  REFERENCES "Tenant"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE
  NOT VALID;

ALTER TABLE "EventStoreEntry"
  VALIDATE CONSTRAINT "EventStoreEntry_tenantId_fkey";
ALTER TABLE "OutboxEvent"
  VALIDATE CONSTRAINT "OutboxEvent_tenantId_fkey";
ALTER TABLE "IdempotencyKey"
  VALIDATE CONSTRAINT "IdempotencyKey_tenantId_fkey";

ALTER TABLE "EventStoreEntry"
  ADD CONSTRAINT "EventStoreEntry_tenantId_branchId_fkey"
  FOREIGN KEY ("tenantId", "branchId")
  REFERENCES "Branch"("tenantId", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE
  NOT VALID;
ALTER TABLE "OutboxEvent"
  ADD CONSTRAINT "OutboxEvent_tenantId_branchId_fkey"
  FOREIGN KEY ("tenantId", "branchId")
  REFERENCES "Branch"("tenantId", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE
  NOT VALID;
ALTER TABLE "IdempotencyKey"
  ADD CONSTRAINT "IdempotencyKey_tenantId_branchId_fkey"
  FOREIGN KEY ("tenantId", "branchId")
  REFERENCES "Branch"("tenantId", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE
  NOT VALID;

ALTER TABLE "EventStoreEntry"
  VALIDATE CONSTRAINT "EventStoreEntry_tenantId_branchId_fkey";
ALTER TABLE "OutboxEvent"
  VALIDATE CONSTRAINT "OutboxEvent_tenantId_branchId_fkey";
ALTER TABLE "IdempotencyKey"
  VALIDATE CONSTRAINT "IdempotencyKey_tenantId_branchId_fkey";

ALTER TABLE "EventStoreEntry"
  DROP CONSTRAINT "EventStoreEntry_branchId_fkey";
ALTER TABLE "OutboxEvent"
  DROP CONSTRAINT "OutboxEvent_branchId_fkey";
ALTER TABLE "IdempotencyKey"
  DROP CONSTRAINT "IdempotencyKey_branchId_fkey";

CREATE UNIQUE INDEX "EventStoreEntry_tenantId_aggregateType_aggregateId_aggregateVersion_key"
  ON "EventStoreEntry"("tenantId", "aggregateType", "aggregateId", "aggregateVersion");
DROP INDEX "EventStoreEntry_aggregateType_aggregateId_aggregateVersion_key";

CREATE INDEX "EventStoreEntry_tenantId_aggregateType_aggregateId_idx"
  ON "EventStoreEntry"("tenantId", "aggregateType", "aggregateId");
DROP INDEX "EventStoreEntry_aggregateType_aggregateId_idx";

CREATE INDEX "OutboxEvent_tenantId_aggregateType_aggregateId_idx"
  ON "OutboxEvent"("tenantId", "aggregateType", "aggregateId");
DROP INDEX "OutboxEvent_aggregateType_aggregateId_idx";

CREATE INDEX "IdempotencyKey_tenantId_resourceType_resourceId_idx"
  ON "IdempotencyKey"("tenantId", "resourceType", "resourceId");
DROP INDEX "IdempotencyKey_resourceType_resourceId_idx";

COMMIT;
