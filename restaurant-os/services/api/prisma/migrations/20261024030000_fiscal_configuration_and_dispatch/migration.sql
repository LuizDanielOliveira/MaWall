-- Expand-only. Historical documents are NOT backfilled with reconstructed facts.
-- Rollback leaves the evidence tables intact; once used, do not roll back to a
-- writer that recalculates retries from today's catalog. No provider calls here.
BEGIN;
SET LOCAL lock_timeout = '1s';
SET LOCAL statement_timeout = '15s';

CREATE TABLE "FiscalConfigurationRevision" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "tenantId" TEXT NOT NULL, "branchId" TEXT NOT NULL,
  "kind" TEXT NOT NULL CHECK ("kind" IN ('PROFILE', 'CATEGORY', 'PRODUCT')),
  "entityId" TEXT NOT NULL CHECK (length("entityId") BETWEEN 1 AND 128),
  "schemaVersion" INTEGER NOT NULL DEFAULT 1 CHECK ("schemaVersion" > 0),
  "content" JSONB NOT NULL CHECK (jsonb_typeof("content") = 'object' AND octet_length("content"::text) <= 65536),
  "contentHash" CHAR(64) NOT NULL CHECK ("contentHash" ~ '^[a-f0-9]{64}$'),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE "FiscalConfigurationRevision" ADD CONSTRAINT "FiscalConfigurationRevision_tenantId_branchId_fkey" FOREIGN KEY ("tenantId", "branchId") REFERENCES "Branch"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
ALTER TABLE "FiscalConfigurationRevision" VALIDATE CONSTRAINT "FiscalConfigurationRevision_tenantId_branchId_fkey";
CREATE UNIQUE INDEX "FiscalConfigurationRevision_tenantId_branchId_id_key" ON "FiscalConfigurationRevision"("tenantId", "branchId", "id");
CREATE UNIQUE INDEX "FiscalConfigurationRevision_entity_key" ON "FiscalConfigurationRevision"("tenantId", "branchId", "id", "kind", "entityId");
CREATE UNIQUE INDEX "FiscalConfigurationRevision_content_key" ON "FiscalConfigurationRevision"("tenantId", "branchId", "kind", "entityId", "schemaVersion", "contentHash");

CREATE TABLE "FiscalConfigurationActivation" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "sequence" BIGSERIAL NOT NULL,
  "tenantId" TEXT NOT NULL, "branchId" TEXT NOT NULL,
  "revisionId" TEXT NOT NULL, "kind" TEXT NOT NULL, "entityId" TEXT NOT NULL,
  "operation" TEXT NOT NULL CHECK ("operation" = 'NFC_E_RETAIL'),
  "state" TEXT NOT NULL CHECK ("state" = '' OR "state" ~ '^[A-Z]{2}$'),
  "taxRegime" INTEGER NOT NULL CHECK ("taxRegime" IN (0, 1, 2, 3, 4)),
  "effectiveFromDay" VARCHAR(10) NOT NULL CHECK ("effectiveFromDay" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' AND to_char("effectiveFromDay"::date, 'YYYY-MM-DD') = "effectiveFromDay"),
  "activatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "actorId" VARCHAR(64), "reason" VARCHAR(120) NOT NULL CHECK (length(btrim("reason")) > 0),
  "previousActivationId" TEXT
);
ALTER TABLE "FiscalConfigurationActivation" ADD CONSTRAINT "FiscalConfigurationActivation_revision_scope_fkey" FOREIGN KEY ("tenantId", "branchId", "revisionId", "kind", "entityId") REFERENCES "FiscalConfigurationRevision"("tenantId", "branchId", "id", "kind", "entityId") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
ALTER TABLE "FiscalConfigurationActivation" VALIDATE CONSTRAINT "FiscalConfigurationActivation_revision_scope_fkey";
CREATE UNIQUE INDEX "FiscalConfigurationActivation_entity_key" ON "FiscalConfigurationActivation"("tenantId", "branchId", "id", "kind", "entityId");
CREATE UNIQUE INDEX "FiscalConfigurationActivation_successor_key" ON "FiscalConfigurationActivation"("tenantId", "branchId", "previousActivationId");
ALTER TABLE "FiscalConfigurationActivation" ADD CONSTRAINT "FiscalConfigurationActivation_previous_scope_fkey" FOREIGN KEY ("tenantId", "branchId", "previousActivationId", "kind", "entityId") REFERENCES "FiscalConfigurationActivation"("tenantId", "branchId", "id", "kind", "entityId") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
ALTER TABLE "FiscalConfigurationActivation" VALIDATE CONSTRAINT "FiscalConfigurationActivation_previous_scope_fkey";
CREATE INDEX "FiscalConfigurationActivation_context_idx" ON "FiscalConfigurationActivation"("tenantId", "branchId", "operation", "state", "taxRegime", "kind", "entityId", "effectiveFromDay" DESC, "activatedAt" DESC, "sequence" DESC);

CREATE TABLE "FiscalCalculationRevision" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "tenantId" TEXT NOT NULL, "branchId" TEXT NOT NULL, "documentId" TEXT NOT NULL,
  "sequence" INTEGER NOT NULL CHECK ("sequence" > 0),
  "profileRevisionId" TEXT NOT NULL,
  "content" JSONB NOT NULL,
  "contentHash" CHAR(64) NOT NULL CHECK ("contentHash" ~ '^[a-f0-9]{64}$'),
  "actorId" VARCHAR(64), "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE "FiscalCalculationRevision" ADD CONSTRAINT "FiscalCalculationRevision_document_scope_fkey" FOREIGN KEY ("tenantId", "branchId", "documentId") REFERENCES "FiscalDocument"("tenantId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
ALTER TABLE "FiscalCalculationRevision" VALIDATE CONSTRAINT "FiscalCalculationRevision_document_scope_fkey";
ALTER TABLE "FiscalCalculationRevision" ADD CONSTRAINT "FiscalCalculationRevision_profile_scope_fkey" FOREIGN KEY ("tenantId", "branchId", "profileRevisionId") REFERENCES "FiscalConfigurationRevision"("tenantId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
ALTER TABLE "FiscalCalculationRevision" VALIDATE CONSTRAINT "FiscalCalculationRevision_profile_scope_fkey";
ALTER TABLE "FiscalCalculationRevision" ADD CONSTRAINT "FiscalCalculationRevision_content_check" CHECK (
    jsonb_typeof("content") = 'object' AND octet_length("content"::text) <= 2097152
    AND "content" ?& ARRAY['schemaVersion', 'rulesVersion', 'periodId', 'emissionDay', 'issuer', 'configuration', 'factsHash', 'sale', 'body', 'totalCents', 'presenceIndicator', 'recipientTaxId', 'adjustments']
    AND jsonb_typeof("content"->'schemaVersion') = 'number' AND "content"->>'schemaVersion' = '1'
    AND jsonb_typeof("content"->'body') = 'object' AND NOT ("content"->'body' ? 'data_emissao')
    AND jsonb_typeof("content"->'issuer') = 'object' AND jsonb_typeof("content"->'configuration') = 'object'
    AND jsonb_typeof("content"->'sale') = 'object' AND jsonb_typeof("content"->'adjustments') = 'array'
    AND jsonb_typeof("content"->'totalCents') = 'number' AND ("content"->>'totalCents')::numeric > 0
    AND coalesce("content"->>'factsHash' ~ '^[a-f0-9]{64}$', false)
    AND coalesce("content"->>'rulesVersion' <> '', false)
    AND coalesce("content"->>'periodId' <> '', false)
    AND coalesce("content"->>'emissionDay' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$', false)
  ) NOT VALID;
ALTER TABLE "FiscalCalculationRevision" VALIDATE CONSTRAINT "FiscalCalculationRevision_content_check";
CREATE UNIQUE INDEX "FiscalCalculationRevision_document_key" ON "FiscalCalculationRevision"("tenantId", "branchId", "id", "documentId");
CREATE UNIQUE INDEX "FiscalCalculationRevision_sequence_key" ON "FiscalCalculationRevision"("tenantId", "branchId", "documentId", "sequence");

CREATE TABLE "FiscalEmissionDispatch" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "tenantId" TEXT NOT NULL, "branchId" TEXT NOT NULL, "documentId" TEXT NOT NULL,
  "attemptId" TEXT NOT NULL, "revisionId" TEXT NOT NULL,
  "requestedAt" TIMESTAMP(3) NOT NULL,
  "requestBody" TEXT NOT NULL CHECK (octet_length("requestBody") <= 2097152 AND jsonb_typeof("requestBody"::jsonb) = 'object' AND "requestBody"::jsonb ? 'data_emissao'),
  "payloadHash" CHAR(64) NOT NULL CONSTRAINT "FiscalEmissionDispatch_payloadHash_check" CHECK ("payloadHash" ~ '^[a-f0-9]{64}$' AND "payloadHash" = encode(sha256(convert_to("requestBody", 'UTF8')), 'hex'))
);
ALTER TABLE "FiscalEmissionDispatch" ADD CONSTRAINT "FiscalEmissionDispatch_document_scope_fkey" FOREIGN KEY ("tenantId", "branchId", "documentId") REFERENCES "FiscalDocument"("tenantId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
ALTER TABLE "FiscalEmissionDispatch" VALIDATE CONSTRAINT "FiscalEmissionDispatch_document_scope_fkey";
ALTER TABLE "FiscalEmissionDispatch" ADD CONSTRAINT "FiscalEmissionDispatch_attempt_scope_fkey" FOREIGN KEY ("tenantId", "branchId", "attemptId", "documentId") REFERENCES "FiscalDocumentAttempt"("tenantId", "branchId", "id", "documentId") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
ALTER TABLE "FiscalEmissionDispatch" VALIDATE CONSTRAINT "FiscalEmissionDispatch_attempt_scope_fkey";
ALTER TABLE "FiscalEmissionDispatch" ADD CONSTRAINT "FiscalEmissionDispatch_revision_scope_fkey" FOREIGN KEY ("tenantId", "branchId", "revisionId", "documentId") REFERENCES "FiscalCalculationRevision"("tenantId", "branchId", "id", "documentId") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
ALTER TABLE "FiscalEmissionDispatch" VALIDATE CONSTRAINT "FiscalEmissionDispatch_revision_scope_fkey";
CREATE INDEX "FiscalEmissionDispatch_document_idx" ON "FiscalEmissionDispatch"("tenantId", "branchId", "documentId", "requestedAt");
CREATE INDEX "FiscalEmissionDispatch_attempt_idx" ON "FiscalEmissionDispatch"("tenantId", "branchId", "attemptId");

CREATE FUNCTION "guard_fiscal_calculation_binding"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "FiscalConfigurationRevision" r
    WHERE r."id" = NEW."profileRevisionId" AND r."tenantId" = NEW."tenantId"
      AND r."branchId" = NEW."branchId" AND r."kind" = 'PROFILE'
      AND r."entityId" = NEW."branchId")
    OR NEW."content"#>>'{configuration,profileRevisionId}' IS DISTINCT FROM NEW."profileRevisionId"
    OR jsonb_typeof(NEW."content"->'body') IS DISTINCT FROM 'object'
  THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Fiscal calculation requires its scoped profile revision';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "FiscalCalculationRevision_binding" BEFORE INSERT ON "FiscalCalculationRevision" FOR EACH ROW EXECUTE FUNCTION "guard_fiscal_calculation_binding"();

CREATE FUNCTION "guard_fiscal_dispatch_binding"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE frozen JSONB;
BEGIN
  SELECT r."content"->'body' INTO frozen FROM "FiscalCalculationRevision" r
    WHERE r."id" = NEW."revisionId" AND r."tenantId" = NEW."tenantId"
      AND r."branchId" = NEW."branchId" AND r."documentId" = NEW."documentId";
  IF frozen IS NULL OR (NEW."requestBody"::jsonb - 'data_emissao') IS DISTINCT FROM frozen
    OR date_trunc('second', NEW."requestedAt" AT TIME ZONE 'UTC')
      IS DISTINCT FROM (NEW."requestBody"::jsonb->>'data_emissao')::timestamptz
    OR NOT EXISTS (SELECT 1 FROM "FiscalDocumentAttempt" a
      WHERE a."id" = NEW."attemptId" AND a."tenantId" = NEW."tenantId"
        AND a."branchId" = NEW."branchId" AND a."documentId" = NEW."documentId"
        AND a."kind" = 'ISSUE' AND a."status" = 'SENDING' AND a."startedAt" = NEW."requestedAt")
  THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Fiscal dispatch must match its frozen calculation and claimed attempt';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "FiscalEmissionDispatch_binding" BEFORE INSERT ON "FiscalEmissionDispatch" FOR EACH ROW EXECUTE FUNCTION "guard_fiscal_dispatch_binding"();

CREATE FUNCTION "guard_fiscal_immutable_evidence"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'Fiscal configuration and dispatch evidence is append-only';
END;
$$;
CREATE TRIGGER "FiscalConfigurationRevision_append_only" BEFORE UPDATE OR DELETE OR TRUNCATE ON "FiscalConfigurationRevision" FOR EACH STATEMENT EXECUTE FUNCTION "guard_fiscal_immutable_evidence"();
CREATE TRIGGER "FiscalConfigurationActivation_append_only" BEFORE UPDATE OR DELETE OR TRUNCATE ON "FiscalConfigurationActivation" FOR EACH STATEMENT EXECUTE FUNCTION "guard_fiscal_immutable_evidence"();
CREATE TRIGGER "FiscalCalculationRevision_append_only" BEFORE UPDATE OR DELETE OR TRUNCATE ON "FiscalCalculationRevision" FOR EACH STATEMENT EXECUTE FUNCTION "guard_fiscal_immutable_evidence"();
CREATE TRIGGER "FiscalEmissionDispatch_append_only" BEFORE UPDATE OR DELETE OR TRUNCATE ON "FiscalEmissionDispatch" FOR EACH STATEMENT EXECUTE FUNCTION "guard_fiscal_immutable_evidence"();
COMMIT;
